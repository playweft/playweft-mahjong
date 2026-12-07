# Prism v760 validation — 2026-12-07

Prism v760 is substantially stronger than the game's current Lua AI under the
Playweft rules. The complete predeclared sample contains 4,096 hanchan and
1,365,969 Prism decisions. This comparison establishes strength
against this Lua baseline; it does not rank Prism against other neural agents.

## Fixed comparison

The experiment ran on `wl-develop4` in
`/mnt/workspace/longsiyu/experiments/prism-v760-validation`. There are 512 seed
blocks, four assignments of the solo agent to the opening seats, and two
reciprocal lineups. Each block therefore contains eight games. The engine,
shuffle stream, legal actions and settlement are shared. The Lua baseline calls
`ai_action` verbatim. Prism uses the released v760 weights in the author's Java
FP32 network, with an observation adaptation for Playweft's immediate open-kan
dora. See the [harness notes](../build/prism/README.md) for runtime versions.

| Lineup, measured solo agent | Games | First | Fourth | Mean rank | Mean pt |
| --- | ---: | ---: | ---: | ---: | ---: |
| 1 Prism vs 3 Lua | 2,048 | 35.25% | 11.82% | 2.113 | +11.84 |
| 1 Lua vs 3 Prism | 2,048 | 18.31% | 40.23% | 2.862 | -11.57 |

The 95% seed-block bootstrap intervals for mean pt are
**+10.49 to +13.19** for solo Prism and **−13.06 to −10.07** for solo Lua.
The reciprocal contrast `(Prism solo pt − Lua solo pt) / 2` is
**+11.70 pt**, 95% interval **+10.58 to +12.80**. It combines two different
lineups and is not a single-lineup score. First-place intervals are 33.30–37.16%
and 16.70–19.92%, respectively. Resampling uses whole eight-game seed blocks
with 10,000 replicates, keeping correlated walls/seats together. No games were
dropped or substituted, and the run did not stop early on strength.

Points use `(final score − 25000) / 1000 + [30, 10, −10, −30][rank−1]`.
The same initial walls and subsequent seeded shuffle stream are used in each
seed block; renchan, calls, hand count and match termination follow actual play.
Every Prism observation checks its own tile counts, remaining wall and meld
count against the Lua authority. Opponent starting hands and draws are masked
before reaching the network; future wall order and ura indicators are excluded.

Pinned baseline commit: `4fccc71216c06a74233c69b24ab6bf79f08ed562`.
Lua source SHA-256: `2029f8dce3314faa47953e945132a4cafb99084b8fde625d28f95ee0f250b471`.
Released model file SHA-256: `0b8a5af40a0b0bc3e546f6303293023d82f8258df0b4cf11670e2edfd54f2310`.

The [manifest](benchmarks/prism-2026-12-07/manifest.json),
[complete game journal](benchmarks/prism-2026-12-07/games.jsonl.gz) and
[analysis](benchmarks/prism-2026-12-07/analysis.json) are retained. To reproduce
analysis, decompress the journal beside the manifest and run
`python build/prism/arena/analyze.py /path/to/results`.

## Dedicated WebGPU inference

The deployed inference component now contains only the published Prism network:
FP32 tiled matrix products, RMS normalization, relational and candidate
attention, and the value/gate heads. It does not deploy ONNX Runtime. Weights
are preserved without quantization; training-only auxiliary heads are omitted.
The generated Java observation encoder and hand shape table are retained.

| Asset | Size |
| --- | ---: |
| Previous general inference WASM | 28,747,738 bytes |
| Previous WASM compressed | 7,101,248 bytes |
| Dedicated GPU module | 19,895 bytes |
| Dedicated GPU module compressed | 6,048 bytes |
| Observation encoder, separate lazy import | 433,144 bytes |
| FP32 inference weights, separate download | 7,066,440 bytes |

The encoder/model assets are separate from the approximately 20 KB GPU module.
The worker imports neural code only when needed. Forced moves return their sole
legal action without model startup or inference. Unsupported/lost GPU devices
fall back to the existing Lua policy. Model fetches respect the game's offline
resource settings. Production subpath loading and checkpoint restoration were
tested through the built module worker.

Numerical checks include 673 original reference decisions, with maximum score
error 5.4e-07 and no argmax differences. A complete
live game was also audited against the remote original Java network at every
neural decision: 726 checks, maximum score error
1.6e-07, no action differences. The committed twelve
reference fixtures additionally cover all six gate kinds, including a natural
nine-terminals opening. A complete worker hanchan with a checkpoint restore
finishes without a fallback.

## Decision timing

Measured on Apple M4, Chrome 158, WebGPU Metal. Both complete policies were
called on the same positions, alternating order, before applying Prism's move.
Presentation delays and cold model initialization are excluded from warm timing.
This is one fixed match trajectory; timings are device dependent.

| Decision | Positions | Lua median / p95 | Prism median / p95 |
| --- | ---: | ---: | ---: |
| Ordinary turn | 531 | 28.0 / 141.9 ms | 6.9 / 11.5 ms |
| Simultaneous claim window | 155 | 7.6 / 27.6 ms | 6.4 / 12.9 ms |
| Forced turn | 28 | <0.1 / 0.1 ms | 0.8 / 1.1 ms |

Forced turns skip the neural network; the remaining time constructs the legal
request. Fixed-input warmed inference measured approximately 3–5 ms across
runs. The earlier general-runtime `session.run` measurement was 8.8 ms median,
including output readback. The dedicated measurement additionally prepares its
host indices/embeddings, so the complete-policy comparison above is the primary
end-to-end timing evidence. [Browser receipts](benchmarks/prism-2026-12-07/browser-verification.json)
and [numerical/size receipts](benchmarks/prism-2026-12-07/numerical-and-size-verification.json)
are retained. Run `npm run verify:prism`, optionally with `--compare-lua`.

## Career opponent mix

Ranked career games use a linearly interpolated expected Prism opponent count:

| Tier | Expected Prism opponents |
| --- | ---: |
| E1 | 0 |
| D3 | 0.3 |
| D2 | 0.6 |
| D1 | 0.9 |
| C3 | 1.2 |
| C2 | 1.5 |
| C1 | 1.8 |
| B2 | 2.1 |
| B1 | 2.4 |
| A2 | 2.7 |
| A1 | 3 |

`floor(x)` opponents are guaranteed; an independent roll adds one with
probability `x − floor(x)`. Thus 1.75 means one guaranteed Prism, with a 75%
chance of a second. Selected player identities are shuffled using a separate
seeded stream and stored in `prismPlayerIds` with the match. They stay fixed
across hands, reloads and checkpoint restores. Mixed Lua/Prism claim decisions
share one authoritative snapshot and normal ron/call priorities. E1 does not
load neural assets. Practice and placement retain their existing default
three-Prism policy. Online rooms still use Lua. Placement decision evaluation
now uses Prism action-value loss in an independent worker, with Lua fallback.

The mixed-policy worker verification completes a hanchan with two fixed Prism
identities and Lua on the remaining seats, including checkpoint restoration.
An empty Prism roster advances 48 decisions without requesting encoder/model
assets. [Mixed-browser receipts](benchmarks/prism-2026-12-07/mixed-browser-verification.json)
are retained. The complete automated suite passes 516 tests, including roster
probabilities, save retention, and ron priority in both policy directions.
