# Local speech components

This notice covers the local speech feature of this build. It is not a complete inventory of the application, and it does not replace the root Apache-2.0 license or the notices of the packages beside `engine/node_modules`.

The local inference runtime uses Transformers.js and ONNX Runtime (Apache-2.0 and MIT), the Kokoro model and voices (Apache-2.0), Whisper model weights (MIT), and vozz Portuguese phonemization (Apache-2.0). Model revisions and checksums are declared in `src/providers/local-speech/models.ts`. The models are downloaded only when local speech is enabled.

The French `ff_siwis` voice is identified by the Kokoro voice card as derived from the SIWIS French Speech Synthesis Database, 2016. Attribution: Junichi Yamagishi, Pierre-Edouard Honnet, Philip Garner, and Alexandros Lazaridis (2017), University of Edinburgh, Centre for Speech Technology Research, https://doi.org/10.7488/ds/1705. The dataset is licensed under Creative Commons Attribution 4.0 International: https://creativecommons.org/licenses/by/4.0/. It is provided without warranties. The voice is a derived model representation; this build downloads the upstream voice weights unchanged and does not distribute the original recordings. Upstream voice card: https://huggingface.co/hexgrad/Kokoro-82M/blob/main/VOICES.md.

## Removed in this fork

The upstream project shipped a separate phoneme processor built on Spellophone 0.2.1 and eSpeak NG 1.52.0 under GPL-3.0-or-later, with its corresponding source archives. This fork removed that processor, its source file, its packaging script, and the engine notices it produced. Nothing in this build is distributed under GPL-3.0-or-later, and no Spellophone or eSpeak NG source archive is downloaded or bundled.

A local voice still needs a `piper` binary that the user installs separately. This build does not ship that binary.

## The Arabic voice that ships as the default

The default voice is tiny-voca-arabic, a Modern Standard Arabic text to speech model from `oddadmix/tiny-voca-arabic` on Hugging Face, at commit a0123ed20dacf837d3fbfe686523bf563f4c5d84. Model weights and the reference front end are Apache-2.0. It is based on tiny-voca by Muhammed Nazeem (@n4ze3m), https://github.com/n4ze3m/tiny-voca, Apache-2.0: same architecture and training code, trained from scratch on Arabic speech, with no tiny-voca weights reused. The training data is `oddadmix/msa-duplex-assistant-tts`, synthetic single-speaker Modern Standard Arabic. The voice is synthetic; audio made with it should be described to listeners as generated.

The diacritizer is the model from `ichkil/ichkil` on Hugging Face, at commit 1edfe053344e3829724602420368de57ea07942c, MIT licence, https://github.com/Ichkil/ichkil-js. This build runs that model on its own ONNX Runtime and reproduces the label table and normalization from the ichkil-js source, which is MIT licensed; that table and normalization are the only parts of ichkil-js used here.

Both models are downloaded on first use, from the commits named above, and each file is checked against a SHA-256 recorded in `src/providers/local-tts/models.ts` before it is used. Inference runs on ONNX Runtime (MIT) through `onnxruntime-node`. No paid service is required to speak a reply, and no key is stored.

The Arabic front end in `src/providers/local-tts/arabic.ts`, `numbers.ts` and `text.ts` is a port of the model's reference implementation (`code/arabic_frontend.py`, `code/numbers.py`, `code/text.py`, Apache-2.0), with its rules unchanged.
