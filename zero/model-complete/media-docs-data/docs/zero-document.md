# zero-document.pdf

ZERO - local output stage

Zero is a small AI that runs on the user’s own computer, designed to create text, voice,
images, video, and documents locally, with no external data sources. It operates entirely
on the user’s system, without the need for user input or external uploads. This approach
allows for a more efficient and direct workflow, as the AI can generate content in
real-time or from scratch, without the burden of data management. Zero’s capabilities can
range from simple text generation to complex video and audio creation, catering to
various needs and applications.


What was made, and how (honestly)
- text: zero-text.txt 1006 bytes 76.56s
  local LLM generation: llama.cpp + qwen2.5-0.5b-instruct-q4_k_m.gguf (CPU, on-device)
- audio-ar: zero-voice-ar.mp3 90153 bytes 24.32s
  local TTS: piper (ar_JO-clartts-medium.onnx) -> ffmpeg MP3
- audio-en: zero-voice-en.mp3 61864 bytes 15.60s
  local TTS: piper (en_US-joe-medium.onnx) -> ffmpeg MP3
- image: zero-image.png 190330 bytes 10.67s
  programmatic drawing with PIL (geometry + typography)
- video: zero-video.mp4 351613 bytes 89.39s
  PIL frames (192 @ 24fps, 1280x720) -> ffmpeg libx264 + TTS audio muxed (aac)
- docx: zero-document.docx 37937 bytes 1.10s
  python-docx (local library)
- xlsx: zero-table.xlsx 6109 bytes 2.90s
  openpyxl (local library), with live SUM formulas
- pptx: zero-slides.pptx 3877 bytes 0.00s
  hand-written OOXML zip (python-pptx not installed)



Image = code-drawn, not diffusion. Video = frame composition,
not AI video generation. Nothing was uploaded.

