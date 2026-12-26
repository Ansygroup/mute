# Third-party notices

Mute includes code derived from Nod, copyright n8n GmbH, under the Apache License 2.0.
The licence text is in [LICENSES/Apache-2.0.txt](LICENSES/Apache-2.0.txt).

The attribution below is reproduced verbatim from the NOTICE file this project carried at its
root, together with the upstream copyright lines. Nothing in it has been shortened, reworded or
summarised. It is fenced so that formatting tools cannot reflow it.

## Upstream copyright

```text
Nod
Copyright 2026 n8n GmbH
```

## NOTICE, verbatim

```text
Nod
Copyright 2026 n8n GmbH

This product includes software developed at n8n GmbH (https://n8n.io/).

Agent Plugins 1.0.0 JSON Schemas
Source: https://github.com/agentplugins/agent-plugins-spec
Schemas in src/server/agent-plugins/ are distributed under Apache-2.0.

unslop design skill, by Damir Sokolovsky (@heydamir)
Source: https://github.com/heydamir/unslop
src/runtime/skills/unslop/SKILL.md is a condensed adaptation, distributed under CC BY 4.0.


MODIFIED VERSION: modified fork of n8n-io/nod (Apache-2.0, Copyright n8n GmbH). The GPL-3.0 local-speech folder was removed. Changes by Ansygroup.

Reach app: src/apps/reach installs api-anything (https://github.com/goodnight000/api-anything),
MIT License, Copyright (c) 2026 Tianjun Zheng. See src/apps/reach/THIRD_PARTY.md.
```

## Agent skills derived from Superpowers

The agent skills under `.agents/skills/` that carry the line "Adapted from obra/superpowers"
are adapted from [obra/superpowers](https://github.com/obra/superpowers) by Jesse Vincent, under
the MIT License. The same set is the source of `src/runtime/skills/verification-before-completion`
and `src/runtime/skills/test-driven-development`. The licence text is in
[LICENSES/Superpowers-MIT.txt](LICENSES/Superpowers-MIT.txt).

## Offline speech recognition

[Sherpa-ONNX](https://github.com/k2-fsa/sherpa-onnx) 2.0.4 and its Node bindings are distributed under [Apache-2.0](LICENSES/Apache-2.0.txt). Its platform package includes Microsoft ONNX Runtime under the [MIT License](LICENSES/ONNXRuntime-MIT.txt).

The optional first-use download is [OpenAI Whisper Base](https://github.com/openai/whisper), [converted and quantized to ONNX for Sherpa-ONNX](https://huggingface.co/csukuangfj/sherpa-onnx-whisper-base). The original model and tokenizer are under the [MIT License](LICENSES/Whisper-MIT.txt). Mute pins the files and verifies them before use.

## The English voice

[VITS](https://github.com/jaywalnut310/vits) (MIT) trained on [LJSpeech](https://keithito.com/LJ-Speech-Dataset/) (public domain), packaged for Sherpa-ONNX as `vits-ljs` and published under [Apache-2.0](LICENSES/Apache-2.0.txt). The licence claim is the packager's ([csukuangfj/vits-ljs](https://huggingface.co/csukuangfj/vits-ljs)); the training corpus is public domain and the model code is MIT. The optional first-use download is 41 MB, pinned by revision, size and checksum, and verified before use.

Its pronunciation lexicon is a conversion of the [CMU Pronouncing Dictionary](http://www.speech.cs.cmu.edu/cgi-bin/cmudict). That dictionary's licence follows in full, and it applies to the lexicon this build downloads: its own terms say the contents of the dictionary are source code, so the notice travels with the data rather than with a program that reads it.

```text
Copyright (C) 1993-2015 Carnegie Mellon University. All rights reserved.

Redistribution and use in source and binary forms, with or without
modification, are permitted provided that the following conditions
are met:

1. Redistributions of source code must retain the above copyright
   notice, this list of conditions and the following disclaimer.
   The contents of this file are deemed to be source code.

2. Redistributions in binary form must reproduce the above copyright
   notice, this list of conditions and the following disclaimer in
   the documentation and/or other materials provided with the
   distribution.

This work was supported in part by funding from the Defense Advanced
Research Projects Agency, the Office of Naval Research and the National
Science Foundation of the United States of America, and by member
companies of the Carnegie Mellon Sphinx Speech Consortium. We acknowledge
the contributions of many volunteers to the expansion and improvement of
this dictionary.

THIS SOFTWARE IS PROVIDED BY CARNEGIE MELLON UNIVERSITY ``AS IS'' AND
ANY EXPRESSED OR IMPLIED WARRANTIES, INCLUDING, BUT NOT LIMITED TO,
THE IMPLIED WARRANTIES OF MERCHANTABILITY AND FITNESS FOR A PARTICULAR
PURPOSE ARE DISCLAIMED.  IN NO EVENT SHALL CARNEGIE MELLON UNIVERSITY
NOR ITS EMPLOYEES BE LIABLE FOR ANY DIRECT, INDIRECT, INCIDENTAL,
SPECIAL, EXEMPLARY, OR CONSEQUENTIAL DAMAGES (INCLUDING, BUT NOT
LIMITED TO, PROCUREMENT OF SUBSTITUTE GOODS OR SERVICES; LOSS OF USE,
DATA, OR PROFITS; OR BUSINESS INTERRUPTION) HOWEVER CAUSED AND ON ANY
THEORY OF LIABILITY, WHETHER IN CONTRACT, STRICT LIABILITY, OR TORT
(INCLUDING NEGLIGENCE OR OTHERWISE) ARISING IN ANY WAY OUT OF THE USE
OF THIS SOFTWARE, EVEN IF ADVISED OF THE POSSIBILITY OF SUCH DAMAGE.
```
