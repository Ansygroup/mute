# Quiet-evolution changelog — every proposal, verdict and rollback
Corpus: 2684 real files, 10256337 bytes, 1919647 tokens, fingerprint e2e49f5d48b5c76e
Traces: 500 train tasks executed (500 success), cost 5128168500 bytes scanned, context 5128168500 bytes, 298781us total. Learning: counting is repeated full scans -> propose an index shortcut.
- ACCEPT `index-shortcut` (Shortcut): answer count queries from a resident index + 96B card instead of full scans — accepted: quality kept 550/550, cost -99.8%, time 312540us -> 2066us
- REJECT `wrong-learned-rule` (Rule): learned rule that miscounts terms starting with 'a' — rejected: quality would drop 550/550 (100.0%) -> 544/550 (98.9%)
- REJECT `stale-cache` (Cache): serve cached answers without fingerprint revalidation — rejected: quality would drop 550/550 (100.0%) -> 549/550 (99.8%)
- REJECT `speed-chaser` (Shortcut): round counts to nearest 10 to answer instantly — rejected: quality would drop 550/550 (100.0%) -> 73/550 (13.3%)
- REJECT `bloated-index` (Shortcut): keep every raw document resident forever — rejected: size 41025348B exceeds cap 1048576B (bloat)
- CACHE: ttl_hit=Some(42) expired_at_boundary=None stale_served=None bytes_after_flood=9600 (cap 10000) hot_survived=true oversized_refused=true
- ROLLBACK `index-shortcut`: state restored, hash cbf29ce484222325
- ACCEPT `index-shortcut` (Shortcut): answer count queries from a resident index + 96B card instead of full scans — accepted: quality kept 550/550, cost -99.8%, time 312540us -> 2066us
- ROLLBACK-CHECK ok=true reaccepted_same_hash=true
