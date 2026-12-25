# Bayesian skill estimation from Prism choices

Practice and career use the [course score](../src/game/career/course-score.js).
The score version is `prism-course-v2`. Single-action recommendations retain
their own uniform precision prior in `decision-quality.js`.

## Match scoring

Each match has a latent skill s with prior Beta(4, 1). Per-decision precision r
has the maximum entropy density on (0,1) with conditional mean s. We solve for
the exponential tilt by bisection.

```
h(r | s) ∝ exp(t(s) r), E[r | s] = s
d(a) = max V - V(a)
q(a | r) = softmax(-2 atanh(r) d(a) / 0.005)
P(a | s) = integral q(a | r) h(r | s) dr
posterior(s | A) ∝ s³ product_i P_i(A_i | s)
score = 100 E[s | A] / E[s | A*]
```

A* selects a maximum-value action from each of the same recorded menus.
The continuous ratio gives perfect play 100 without a special case. At a binary
gap of 0.005, the better option has probability (1+s)/2. The prior mean of
0.8 defines a reference level, not a measured human average. A Worker computes
both integrals with endpoint-weighted Gauss–Legendre quadrature (48 skill
and 96 precision nodes). Forced choices and all-tied menus provide no evidence.

Opening an older scored replay queues a background upgrade. Retained placement
observations can be scored directly. Otherwise the Worker uses a private replay
engine and cached Prism assets to reconstruct the viewer's choices. Old logs
lack a manual/automatic flag, so reconstruction includes recorded non-forced
responses. Successful writes update both the replay and its list entry. A
missing module or failed review preserves the old score for a later retry.
Already settled career grades remain unchanged.

The evaluator accepts only Prism candidate values and the action actually chosen.
Lua is the **target being evaluated**. No Lua candidate score, policy agreement,
reference-player strength, predefined board, or calibration position collection
is used in the prior, likelihood or score definition. The retained observations
are measurements of actual games for evaluation and reproducibility; the
estimator never loads them automatically.

## Career content score

Placement play retains the player's actual Prism candidate losses and selections
in `analysis.skill.observations`, including correct pass/win choices independently
of legacy review eligibility. At the end of **each match**, a dedicated CPU
worker estimates that match's posterior using the default prior. Scoring never
delays action feedback or match-ending animations. Only converged estimates are
saved; interrupted calculations can resume from the persisted evidence.
Cached estimates include the scoring configuration. Opening the career save
menu also queues recalculation of completed matches with stale estimates, using
their retained observations. Old saves remain readable; old and new scoring
scales cannot be mixed in the displayed mean.

The placement result screen displays **内容分 x**, where
`x = (match1.score + match2.score + match3.score) / 3`.
Each match starts with its own prior and has equal weight, regardless of its
length. This is different from pooling three matches into one posterior, as in
the original three-game benchmark below. Old records without the required
candidate evidence display a dash rather than a fabricated score. League result
screens do not show this placement-only field.

Placement now uses this exact arithmetic mean for the existing hidden pt
correction. The +90 pt C2 route requires content score strictly above 85 and
at least 30 effective reviews; there is no major-mistake-rate requirement.
The +120 pt route remains independent of quality. Existing correction caps,
sample-size attenuation and grade boundaries are retained. Missing Bayesian
evidence contributes no quality correction; it does not fall back to old
single-action quality. Completed historical grades are preserved.

After the third match, a pending placement is saved with no provisional grade
until all available observations have current estimates. Returning to the lobby
is allowed while scoring; starting a league is disabled until finalization.
The final grade records its placement-rule version, scoring configuration and
content score in `placementScoring`.

## Archived v1 precision mixture

The rest of this document describes the original offline experiment.
The [sampler](../build/prism/precision-mixture.mjs) and
[runner](../build/prism/estimate_skill.mjs) reproduce the v1 benchmark.

For decision `i`, merge semantically identical actions before evaluating:

```
d_i(a) = max_b V_i(b) - V_i(a)
q_i(a | beta) = exp(-beta * d_i(a)) / sum_b exp(-beta * d_i(b))
r(beta) = tanh(beta * delta / 2), delta = 0.005
p_i(a | pi) = sum_k pi_k * q_i(a | beta_k)

pi ~ Dirichlet(kappa * H)
p(pi | choices) ∝ p(pi) * product_i p_i(chosen_i | pi)
skill = 100 * E[sum_k pi_k * r(beta_k) | choices]
```

The mixture allows different decision precision on different occasions. A single
precision plus uniform deviations forces many systematic disagreements into one
noise parameter; the mixture relaxes that restriction. It is a descriptive model
of choices, not a claim that Lua internally makes random decisions.

`r` measures value discrimination on a bounded scale. For two alternatives whose
values differ by `delta`, the model's better-choice probability is `(1+r)/2`.
Thus a skill of 90 corresponds to 95% on that mathematical comparison. This
identity defines a unit; **no such mahjong position is constructed or used for
calibration**. The v1 default `delta=0.005` is an engineering scale,
separate from the single-action significant-loss threshold. It is not an empirically established human rank or expected
match pt. Rescaling model values without rescaling `delta` changes its meaning.

The prior has two substantive settings:

| Setting | Default | Meaning |
| --- | ---: | --- |
| `centerScore` | 90 | Prior expected skill, before any choices |
| `priorStrength` (`kappa`) | 12 | Dirichlet concentration; **not** twelve effective decisions |

The continuous base density `H(r) ∝ exp(t*r)` on `[0,1]` maximizes entropy
subject to the requested mean. Its tilt is solved without game data. Numerical
cell integration preserves that mean on the finite grid. Cosine nodes and extra
near-one nodes resolve high precision; `resolution` controls approximation,
not a difficulty parameter fitted to Lua. Uniform behavior (`beta=0`) and
greedy behavior (`beta=infinity`, tied maxima equiprobable) are included.

## How difficulty contributes

There is no extra multiplier on a hand's quality score:

- Equal-valued alternatives give the same likelihood at every precision, so
  they do not update skill. Forced moves are also uninformative.
- An obvious correct choice already has high probability over most of the
  plausible precision distribution, so it supplies little positive evidence.
- An obvious mistake favors lower precision and supplies negative evidence.
- Close alternatives can distinguish very high precision without treating their
  tiny value difference as a large practical loss. Near-zero gaps eventually
  become uninformative at finite precision.

All non-forced action kinds, including pass, win and calls, are eligible.
Selection-dependent filtering of correct pass/win choices is deliberately absent.
Physical copies are merged; red tiles and hand-discard/tsumogiri differences
remain distinct when the supplied semantic keys distinguish them. Invalid
values or selections fail explicitly rather than turning into low skill.

## Inference and uncertainty

The posterior sampler alternates categorical latent precision assignments and
Dirichlet weight draws. Collapsed Metropolis label swaps move whole allocation
clusters between nearby/global precision nodes. These preserve the collapsed
posterior and avoid trapping high-precision modes at their initialization when
individual prior cell masses are very small. Analytically integrable one- and
two-choice examples verify posterior means.

Run inference off the UI thread. Keep multiple chains and check split R-hat
and effective sample size; `diagnostics.converged=false` is a failed numerical
check, not a valid narrow interval. These diagnostics concern the skill
functional; they do not establish identification of every mixture weight.

Conditional posterior intervals assume the specified choice model. Whole-game
jackknife intervals separately measure variation between independent shuffled
games, keeping four seats of a game together. They do not quantify error in
Prism values or missing human calibration. The deterministic EM fit is used
for numerical sensitivity and jackknife calculations; it is labeled as such
and is never presented as a posterior interval.

## Reproduce

The retained evaluation contains 12 actual Lua-versus-Lua hanchan, all four
seats, and 8,001 non-forced decisions. These are reused observations from the
earlier evaluation, **not twelve new games**. No old quality labels enter this
model. Source/model hashes, the compact observation archive and the final
reports are in [the benchmark directory](benchmarks/prism-skill-2026-12-07/).

### Results on the retained observations

The original benchmark in this subsection used **`valueUnit=0.01`**. Its
historical results below retain that setting. The final v1 game default was
**`0.005`**: on the same 12 games and 8,001 decisions, independently estimating
each player-match and then averaging three match scores gives Lua **79.6**,
compared with **87.7** at `0.01` and **72.2** at `0.003`. These are display-scale
comparisons against the target Lua policy, not human-rank calibration.

| Estimate | Result |
| --- | ---: |
| Pooled Lua skill posterior mean | 85.46 |
| Conditional 95% posterior interval | 84.25–86.62 |
| Whole-game jackknife 95% sampling interval (EM point fit) | 83.69–87.32 |
| Mean of 16 separate three-game estimates | 87.21 |
| Range of three-game posterior means | 83.64–90.97 |
| Mean width of three-game 95% posterior intervals | 7.29 |

Each three-game group restarts the prior centered at 90. Their average is
therefore pulled toward 90 more strongly than the pooled estimate; it is not
an alternative estimate using all the evidence once. All reported posterior
runs pass the stated score convergence checks. The pooled run uses four chains,
4,000 warmup iterations and 16,000 retained draws per chain (thinning by two),
with split R-hat 1.0067 and effective sample size approximately 1,753.

| Four-fold held-out prediction | Single precision + uniform deviations | Precision mixture |
| --- | ---: | ---: |
| Mean negative log likelihood, lower is better | 1.24439 | 1.22134 |
| Multiclass Brier score, lower is better | 0.56289 | 0.55984 |
| Best-choice ECE, 10 bins | 6.77 percentage points | 6.12 percentage points |

All four folds improve on log likelihood. The mean per-game paired change is
−0.02293, with an approximate 95% Student interval of −0.02842 to −0.01744
using the twelve whole games. Residual ECE is still appreciable; this comparison
does not establish fully calibrated probabilities or a human skill scale.

The prior remains consequential. Keeping concentration 12 and moving its center
from 90 to 50 changes the pooled posterior mean from **85.46 to 84.66**.
The deterministic sensitivity fits also vary concentration and grid size; grid
refinement 17→33→65 changes the default point by about 0.01, much less than
sampling and prior uncertainty. These parameters were not chosen to force Lua
to a desired score. An additional fresh game (561 decisions) verifies the
measurement harness; it is not included in the twelve-game estimate.

The [report](benchmarks/prism-skill-2026-12-07/report.json) includes provenance,
the numerical sensitivity results, per-group intervals and the fresh-run
receipt. [Raw posterior samples](benchmarks/prism-skill-2026-12-07/posterior-samples.json.gz)
are retained for audit.

```sh
# Optional: measure fresh actual games, requiring WebGPU-capable Chrome.
node build/prism/measure_skill.mjs --games 12 --workers 2 \
  --output /tmp/lua-skill-observations.json

node build/prism/estimate_skill.mjs \
  --input docs/benchmarks/prism-skill-2026-12-07/lua-observations.json.gz \
  --output /tmp/prism-skill-posterior.json --mode posterior \
  --value-unit 0.01 \
  --warmup 4000 --draws 16000

node build/prism/estimate_skill.mjs \
  --input docs/benchmarks/prism-skill-2026-12-07/lua-observations.json.gz \
  --output /tmp/prism-skill-validation.json --mode validate \
  --value-unit 0.01 \
  --posterior-prediction true --warmup 4000 --draws 12000
```

`groups` estimates each three-game/one-seat group. `sensitivity` compares prior
centers 50/90, concentrations 3/12/48 and grid resolutions 17/33/65 using EM
points. `jackknife` removes one complete game at a time. Validation uses four
blocks of three complete games; all seats stay in the same block. Its comparator
is the old single-precision-plus-uniform likelihood, fitted to the same training
choices. Both models use only Prism values and observed actions.

The formulation is motivated by Boltzmann action likelihoods, for example
[Brown et al. (2020)](https://proceedings.mlr.press/v119/brown20a/brown20a.pdf).
The particular mixture, prior and score scale here are our engineering design,
not a published human-rank calibration.

Do not translate the resulting number directly into career tiers or human
dan ranks. Better held-out action prediction supports this choice model relative
to the tested comparator; it does not prove that Prism judges every action
correctly, nor that a three-game estimate is a player's long-term strength.
