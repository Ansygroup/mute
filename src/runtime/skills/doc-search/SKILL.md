---
name: doc-search
description: Ranked keyword search over local .md/.txt files with TF-IDF scoring. Idea adapted from lunr.js (MIT, https://github.com/olivernn/lunr.js, 9k+ stars); the indexer is a small dependency-free implementation, not copied code.
---

# doc-search

Ranked keyword search over local .md/.txt files with TF-IDF scoring. Idea adapted from lunr.js (MIT, https://github.com/olivernn/lunr.js, 9k+ stars); the indexer is a small dependency-free implementation, not copied code.

## Usage

- `node /opt/mute/scripts/doc-search.mjs --dir docs/ "coffee" [--json]`
- Arabic-aware: strips common Arabic prefixes when tokenizing. Pairs with rag-chunker for long documents.
