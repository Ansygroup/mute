# Media skill (yt-dlp idea, original)

Ansy order 2027-01-01: include it and upload. A media skill inside the
harness, not a sense and not a brain. Blood decides the cheapest
sufficient route; Rust guard owns permissions, default deny.

Route order: metadata -> subtitles -> licensed audio -> licensed
video only. Summarize/translate/questions use metadata+subtitles
(kilobytes, no download). Transcription audio only for Ansy's own or
licensed/CC content. Protected, DRM, paid or private content is never
downloaded; tool licence never licences content. Cookies/accounts only
with explicit Ansy confirmation and narrow scope. Large downloads need
Ansy confirmation. Auto-subtitles are unverified for names/numbers.

Engine candidates (ideas only, nothing installed or copied):
yt-dlp-rs / rdlp / telluride-rs (Rust) as isolated laptop/Big Zero
tool on demand, not resident on iPhone 11; Blood has no native
extractor, it routes and orders. Extractors break and need updates;
ffmpeg/JS runtime add size.

Files: media_skill.py (plan+guard contract), guard.rs (Rust guard),
measure.py + results.json (contract tests; no download run).
