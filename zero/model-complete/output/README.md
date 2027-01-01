# Zero output stage (media-gen skill, studio expert)

Original local sidecar: `zero_output.py`, same pattern as
`voice/zero_voice.py`. The Rust registry entry `media-gen` in
`source/src/engine/skills.rs` now points here with `cost:"local"`.
Nothing is uploaded; no account, key, or payment.

Run:

```
python3 output/zero_output.py status
python3 output/zero_output.py all --out <dir>
```

Outputs + honest method:

| Kind | How | Honesty |
|---|---|---|
| text (.txt) | llama.cpp + local GGUF (qwen2.5-0.5b-instruct) | real local generation, small-model quality; labelled template fallback if model missing |
| voice ar/en (.mp3) | piper via `voice/zero_voice.py` -> ffmpeg | real local TTS, not a human recording |
| image (.png) | PIL geometry + typography (black room, warm light, dashed route) | code-drawn poster — NOT diffusion/AI image generation, no people |
| video (.mp4) | PIL frames -> ffmpeg libx264 + TTS audio muxed | frame composition/animation — NOT AI video generation |
| docx / xlsx | python-docx / openpyxl | real editable files (xlsx has live SUM formulas) |
| pptx | hand-written OOXML zip | real presentation; simple text slides (python-pptx not installed) |
| pdf | hand-written minimal PDF | real one-page PDF, Latin text only (reportlab not installed) |

Every run writes `manifest.json` with per-output seconds, bytes and
sha256, measured in-process. First full run: 2026-12-28, delivered to
`~/workspace/your_files/zero-output/`.

Limits: no local diffusion or AI-video model exists on this machine,
so image/video are programmatic. The Rust change is registry/routing
strings only and was not compiled here (no cargo on this machine);
the sidecar itself is fully run and verified.
