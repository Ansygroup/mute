#!/usr/bin/env bash
D=$(cd "$(dirname "$0")/.." && pwd)
F=$(mktemp); trap 'rm -f "$F"' EXIT
out=$(node "$D/scripts/skill-learn.mjs" --file "$F" save --task "كتابة عنوان" --prompt "اكتب عنوانا قصيرا" --score 4)
echo "$out" | grep -q "اتسجلت المحاولة" || { echo FAIL save: "$out"; exit 1; }
node "$D/scripts/skill-learn.mjs" --file "$F" save --task "كتابة عنوان" --prompt "عنوان أطول بالتفاصيل" --score 5 >/dev/null
out=$(node "$D/scripts/skill-learn.mjs" --file "$F" best --task "كتابة عنوان")
echo "$out" | grep -q "أفضل محاولة (5/5" || { echo FAIL best: "$out"; exit 1; }
node "$D/scripts/skill-learn.mjs" --file "$F" list --json | grep -q '"score": 4' || { echo FAIL list; exit 1; }
node "$D/scripts/skill-learn.mjs" --file "$F" save --task x --prompt y --score 9 2>&1 | grep -q "usage" || { echo FAIL validate; exit 1; }
node "$D/scripts/skill-learn.mjs" --file "$F" best --task "مهمة-أخرى" | grep -q "مفيش محاولات" || { echo FAIL nomatch; exit 1; }
echo "skill-learn tests: OK"
