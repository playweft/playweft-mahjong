# Prism v760 reference inputs

`reference.json.gz` contains twelve synthetic-game public observations and the
author's encoded inputs, relation codes and FP32 action scores. They were
captured with the released v760 weights and original Java/DJL scorer, using the
Playweft rules engine. Opponent starting hands and draw identities are masked.
The seed block starts at `1071000001`; the natural nine-terminals opening is
seed `1356`. There are no human game records in this fixture.

The sample covers ordinary discard, chi/pon/pass, riichi, ron, tsumo, kan and
kyushu — all six learned gate kinds. Input scalar values retain the original
BF16 rounding. Expected scores are FP32, rather than rounded displayed values.

The observation encoder has one documented adaptation: immediately exposed
open-kan dora can be encoded before its author's next action, matching the
post-kan decision in Playweft. It keeps Epsilon's original canonical placement
once that next action exists. Epsilon's default rules expose open-kan dora
later. See `build/prism/encoder` for source
and `build/prism/README.md` for provenance and rebuild instructions.

`npm test` checks encoding and relation parity. `npm run verify:prism` checks GPU
scores and chosen actions, benchmarks warmed inference, and plays a complete
hanchan through the real rules worker including a checkpoint restore.
