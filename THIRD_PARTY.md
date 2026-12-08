# Third-party components

The game's existing code remains under the root MIT license. The optional Prism
policy includes separately licensed components:

| Component | Source | License |
| --- | --- | --- |
| Prism v760 model weights | [Epsilon release](https://github.com/KoutaChan/Epsilon/releases/tag/epsilon-prism-v760) | MIT, see `public/ai/prism-v760/MODEL-LICENSE` |
| Epsilon public observation encoder, hand shape table and Prism inference adaptation | [Epsilon commit 6a3698f779072b7ee945fc19b1e21531db5517df](https://github.com/KoutaChan/Epsilon/tree/6a3698f779072b7ee945fc19b1e21531db5517df) | GPL-3.0-only, see `build/prism/LICENSE` |
| TeaVM compiler/runtime | [TeaVM 0.17.1](https://github.com/konsoletyper/teavm) | Apache-2.0 |
| Gson JSON tree classes | [Gson](https://github.com/google/gson) | Apache-2.0 |
| SLF4J API | [SLF4J](https://www.slf4j.org/) | MIT |

GPL components are marked with SPDX headers. `src/runtime/prism/encoder.generated.js`
is generated from Epsilon's Java encoder and the adaptations in `build/prism/encoder`.
It does not contain a Java inference runtime. Neural network operations run in
the dedicated FP32 WebGPU kernels in `src/runtime/prism/`. ONNX Runtime was used
as an independent conversion and performance reference and is not bundled.
Corresponding encoder and inference source, build files and dependency
notices are distributed as `public/ai/prism-v760/encoder-source.zip` and copied
to the same path in the deployed site. Preserve those files and license notices
when redistributing the Prism component. The complete license also accompanies
the assets as `ENCODER-LICENSE`.

Browser adaptations replace JVM logging with a no-op, replace a VarHandle byte
check with an equivalent loop, load the hand table explicitly, and avoid Gson's
unused reflective adapters. One observation rule is extended to represent
Playweft's immediately visible open-kan dora. The released model weights are
unchanged. The deployed weights omit training-only auxiliary heads.

## Interface interaction helpers

The shared focus surface uses [focus-visible 5.2.1](https://github.com/WICG/focus-visible)
under the [W3C license](https://github.com/WICG/focus-visible/blob/main/LICENSE.md).
It provides the keyboard-focus marker without a React runtime dependency.
