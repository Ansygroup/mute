# book-to-skill + knowledge-compiler — ideas verdict for Zero (2026-12-30)

Ansy screenshots 06:46 Cairo. Read-only public research, no code/skill copied,
nothing installed or run from either repo. Original measured trial below.

## What they are (public sources, checked 2026-12-30)
- virgiliojr94/book-to-skill — MIT. Converts books/docs (PDF/EPUB/DOCX/HTML/
  MD/RTF/MOBI) into structured on-demand Agent Skills: named frameworks,
  decision rules, anti-patterns. Converter licence does NOT license source
  books; skills built from copyrighted books must stay private/not redistributed.
- GoogleCloudPlatform/knowledge-compiler — Apache-2.0, created 2026-11-04,
  v1.4.7, "not an officially supported Google product". Compiles decks/PDFs/
  docs/chats into a local-first OKF v0.3 Markdown wiki + 3D graph; agent reads
  a ~500-token root index and follows 1-2 hop links; BM25, no vector DB,
  no cloud/API key for local workflow; 10 portable skills; optional MCP.

## Verdict: take both ideas, original, inside Zero — install neither
Public skills are never installed/copied (standing rule), even MIT/Apache.
The ideas map directly onto Zero's five pillars:
- Context: compile once into index + linked notes; load index + top notes
  instead of re-uploading/re-scanning sources every session.
- Evolution: notes carry provenance (source, sha, licence, verified date,
  supersedes chain) so Zero can update facts without losing history, and
  extract decision rules/anti-patterns as internal Blood skills.
- Lightness/speed: plain Markdown + BM25, no vector DB, no cloud.
- Rights gate (from book-to-skill's own warning, our rule): unknown licence
  = refuse compile/redistribute; copyrighted source = private local only,
  never shipped; only own/licensed material becomes a distributable skill.

## Original measured trial (our code, our real reports, 2026-12-30)
zero_knowledge.py compiled 5 real reports (18,700 bytes) into 23 linked notes
+ 2,379-byte root index, extracted 34 candidate rules, refused 1 unknown-
licence source, build 10.87ms. On 10 real questions: correct source in top-2
9/10 (top-1 9/10); median context loaded 4,711 bytes = 4.0x smaller than raw
corpus. Small corpus, keyword BM25, rule extraction is crude regex needing
review — direction proven, not a finished memory system.

## Next (Instinct develops, Muse reviews in PCP)
1. Persistent vault on device: index + notes + supersedes/deprecation,
   invalidation when source sha changes.
2. Rule extraction reviewed by evidence gate before becoming a Blood skill.
3. Held-out questions + paraphrase/Arabic queries; measure vs context-pack.
4. Rights metadata mandatory per source; private-by-default, no publish.
No push/merge/publish without Ansy word + exact card.
