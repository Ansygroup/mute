# Local speech components

This notice covers the local speech feature of this build. It is not a complete inventory of the application, and it does not replace the root Apache-2.0 license or the notices of the packages beside `engine/node_modules`.

The local inference runtime uses Transformers.js and ONNX Runtime (Apache-2.0 and MIT), the Kokoro model and voices (Apache-2.0), Whisper model weights (MIT), and vozz Portuguese phonemization (Apache-2.0). Model revisions and checksums are declared in `src/providers/local-speech/models.ts`. The models are downloaded only when local speech is enabled.

The French `ff_siwis` voice is identified by the Kokoro voice card as derived from the SIWIS French Speech Synthesis Database, 2016. Attribution: Junichi Yamagishi, Pierre-Edouard Honnet, Philip Garner, and Alexandros Lazaridis (2017), University of Edinburgh, Centre for Speech Technology Research, https://doi.org/10.7488/ds/1705. The dataset is licensed under Creative Commons Attribution 4.0 International: https://creativecommons.org/licenses/by/4.0/. It is provided without warranties. The voice is a derived model representation; this build downloads the upstream voice weights unchanged and does not distribute the original recordings. Upstream voice card: https://huggingface.co/hexgrad/Kokoro-82M/blob/main/VOICES.md.

## Removed in this fork

The upstream project shipped a separate phoneme processor built on Spellophone 0.2.1 and eSpeak NG 1.52.0 under GPL-3.0-or-later, with its corresponding source archives. This fork removed that processor, its source file, its packaging script, and the engine notices it produced. Nothing in this build is distributed under GPL-3.0-or-later, and no Spellophone or eSpeak NG source archive is downloaded or bundled.

A local voice still needs a `piper` binary that the user installs separately. This build does not ship that binary.
