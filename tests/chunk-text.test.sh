#!/usr/bin/env bash
D=$(cd "$(dirname "$0")/.." && pwd)
T=$(mktemp); trap 'rm -f "$T"' EXIT
python3 -c "print('\n\n'.join('فقرة رقم %d بالعربية للاختبار' % i for i in range(30)))" > "$T"
out=$(node "$D/scripts/chunk-text.mjs" --file "$T" --size 200 --overlap 50)
echo "$out" | grep -q "chunks (size 200" || { echo FAIL header: "$out"; exit 1; }
node "$D/scripts/chunk-text.mjs" --file "$T" --size 200 --overlap 50 --json | grep -q '"chunk": 3' || { echo FAIL json; exit 1; }
node "$D/scripts/chunk-text.mjs" --file "$T" --size 10 --overlap 50 2>&1 | grep -q "overlap < size" || { echo FAIL validate; exit 1; }
T2=$(mktemp); printf '' > "$T2"
node "$D/scripts/chunk-text.mjs" --file "$T2" | grep -q "0 chunks" || { echo FAIL empty; exit 1; }
rm -f "$T2"
echo "chunk-text tests: OK"
