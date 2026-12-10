---
name: rag-chunker
description: Split long text or markdown into overlapping chunks, ready for retrieval (RAG) or long-document work. Idea adapted from LangChain's text splitters (MIT, https://github.com/langchain-ai/langchain, 150k+ stars); the splitter is a small dependency-free implementation, not copied code.
---

# rag-chunker

Split long text or markdown into overlapping chunks, ready for retrieval (RAG) or long-document work. Idea adapted from LangChain's text splitters (MIT, https://github.com/langchain-ai/langchain, 150k+ stars); the splitter is a small dependency-free implementation, not copied code.

## Usage

- `node /opt/mute/scripts/chunk-text.mjs --file doc.md [--size 800] [--overlap 100] [--json]`
- Splits on paragraph boundaries; chunks stay under --size with --overlap characters carried over for context.
- Feed chunks to memory-note or an embedding step; cite the chunk number when quoting.
