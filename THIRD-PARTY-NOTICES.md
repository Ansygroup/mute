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
