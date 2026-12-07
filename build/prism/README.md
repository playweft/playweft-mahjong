# Prism v760 browser integration

The pinned four-player model is Epsilon Prism v760, upstream commit
`6a3698f779072b7ee945fc19b1e21531db5517df`. This directory contains the browser
encoder adaptations, FP32 inference conversion and reference comparison harness.
See [third-party notices](../../THIRD_PARTY.md) for component licenses.

The independent [Bayesian skill experiment](../../docs/prism-skill.md) evaluates
observed choices from Prism values without a calibration position bank or
reference-player policy. Its per-match posterior means also supply the placement
result screen's content score; existing single-action quality stays separate.

## Browser verification

```sh
npm run verify:prism
npm run verify:prism -- --compare-lua
npm run verify:prism -- --mixed
npm run build && npm run verify:career
```

These commands use an installed WebGPU-capable Chrome/Chromium. Set
`PRISM_BROWSER_PATH` if it is not in a standard location. The first verifies all
reference action kinds, measures warmed inference and completes a worker-driven
hanchan including checkpoint restoration. The second also compares complete
Lua and Prism decision time on the same positions, alternating measurement
order and separating ordinary turns, forced moves and simultaneous claims.
Presentation delays and cold model initialization are reported separately.
`--mixed` plays a complete mixed-policy game including restoration and checks
that an empty Prism roster makes progress without requesting neural assets.
`verify:career` uses the production site to check cancellation before download,
verified Cache Storage reuse after clearing the HTTP cache, and a complete
mixed-policy hanchan with real FP32 placement reviews while all neural asset
network endpoints are disabled. `--base=/mahjong-test/` checks a subpath build.

## Rebuild the encoder

With JDK 21 and Maven available:

```sh
python3 build/prism/build_encoder.py
```

The script verifies the author's released jar, replaces only browser-incompatible
helpers, runs TeaVM 0.17.1 and writes the generated ES module and compressed hand
shape table. `--maven /path/to/Epsilon/mvnw` can use the upstream Maven wrapper.
Normal frontend builds use the committed generated files and need no Java tools.
After encoder/adaptation changes, rebuild the deployed corresponding-source
archive with a clean checkout of the pinned upstream commit:

```sh
python3 build/prism/bundle_source.py --upstream /path/to/Epsilon
```

## Convert and validate weights

`arena/ValidationExport.java` exports all original parameters and encoded samples
from the author's Java/DJL implementation. Given those `weights.json/.bin` files
and `sample-*.json/.bin` reference samples, with PyTorch and ONNX installed:

```sh
python3 build/prism/export_model.py \
  --weights /path/to/reference/weights \
  --corpus /path/to/reference --export-webgpu
```

The command checks every candidate score and argmax before writing
`public/ai/prism-v760/weights.bin` and `weights.json`. `--export` also writes an
ONNX reference model to `.cache/reference-model.onnx` for independent checks.
The model uses dynamic event, candidate and transition axes.
Shape/category encoding comes from the original Java encoder.
`prism-inputs.js` builds only relation codes and action aggregation indices.
Tests include original reference inputs covering discard, chi/pon/pass, riichi,
ron, tsumo, kan and a natural nine-terminals start. Reference fixture numbers use
FP32 exported from DJL.

## Runtime

The single-player rules worker selects Prism when WebGPU is available. GPU/model
startup or inference failures switch that worker to the existing Lua AI. Assets
and inference are lazy, and all URLs honor `BASE_PATH`. Prism's model and code
are served by the game itself. The existing claim recognition delay still applies.
Inference uses a dedicated FP32 WebGPU implementation of the published network:
tiled matrix multiplication, RMS normalization, relational/candidate attention,
and value/gate composition. No generic ONNX library, graph parser, optimizer or
unrelated operator kernels are deployed. Model weights are preserved without
quantization. The worker imports the encoder and GPU code only when needed.
Forced moves return the sole legal action without loading or running the model.

Current scope is authoritative single-player games started with this version.
Ranked career games select opponents from the E1→A1 linear 0→3 count schedule
in `src/game/career/opponents.js`; each saved match retains its selected player
identities. Practice and placement keep the default three Prism opponents.
Old checkpoints without public event history use Lua through that hand, then
Prism from the next hand. Online rooms still use Lua because their AI projection
does not provide the chronological observation history required by Prism. Career
decision evaluation uses the same FP32 candidate values in an independent review
worker, with Lua fallback on unavailable devices/history. It reconstructs each
pre-action public observation and own private furiten independently, so the
recommended action never enters subsequent observations. Tests and
experiments can force `aiPolicy: "lua"` in local worker creation options.

Every selected action comes from the Lua rules' legal menu. Opponents' concealed
hands, future draws, ura indicators and wall order never enter Prism. Checkpoints
retain the observation history so restores can rebuild the encoder without
guessing prior events. Worker resets invalidate old pending inference results.

Career entry explicitly downloads approximately 7.9 MB of inference resources
after confirmation. `prism-package.js` emits exact sizes, hashes and transitive
module URLs; model/source notices and `encoder-source.zip` are not inference
downloads. Verified responses are kept in the dedicated
`playweft-ai:mahjong:prism-v760` Cache Storage. This is independent of full-game
offline settings and app build versions. The service worker serves cached JS
modules; both AI workers read cached model/table data. Partial downloads retain
verified files, and future entry prompts only for missing or changed resources.

## Reference match experiment

`arena/` is the harness used on `wl-develop4` in
`/mnt/workspace/longsiyu/experiments/prism-v760-validation`. It calls the pinned
game engine's `ai_action` verbatim for Lua seats and the author's FP32 Java policy
for Prism seats. Games use the Playweft engine, not a separate rules engine.

The fixed protocol is 512 seeds × 4 seat assignments × 2 directions = 4,096
hanchan. Directions are one Prism versus three Lua, and one Lua versus three
Prism. Each seed block shares the initial shuffled walls; later hands follow
the same seeded shuffle stream, with match/renchan progression determined by
play. Point results are `(final points - 25000) / 1000` plus placement bonuses
`+30/+10/-10/-30`. This is the game's scoring convention, not M.League oka.

The driver saves every game, pinned hashes and the analysis protocol. Bootstrap
resampling uses complete seed blocks, not independent games. The primary report
uses the fixed complete sample, without stopping early on strength. Any illegal
action, substituted Lua call, or disagreement in own hand / wall count / meld
count stops the run. Opponents' hands and draw identities are masked before the
Java bridge receives events.

The Linux reference uses the author's matching DJL 0.40.4 JNI source
(`44249bdaf5b4b223508abe49035fb1b92e9f3b4b`) compiled against host PyTorch 2.9.1
CPU ATen. The released jar otherwise ships a Windows JNI library. This is an
FP32 reference run; WebGPU numerical/action parity is checked separately.
