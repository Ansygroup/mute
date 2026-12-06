#!/usr/bin/env bash
D=$(cd "$(dirname "$0")/.." && pwd)
good=$(mktemp); bad=$(mktemp)
trap 'rm -f "$good" "$bad"' EXIT
printf 'أخبار التقنية\nملخص قصير عن أهم الأخبار مع تفاصيل كافية للقارئ تغطي الخبر بشكل واضح ومفيد للجميع اليوم.\nالمصدر: https://example.com/1\n' > "$good"
printf 'كلام كثير جدًا جدًا بدون فايدة\n' > "$bad"
node "$D/scripts/reflect.mjs" check --file "$good" --min-words 10 | grep -q "passed all checks" || { echo FAIL good; exit 1; }
node "$D/scripts/reflect.mjs" check --file "$bad" | grep -q "Needs edits" || { echo FAIL bad; exit 1; }
node "$D/scripts/reflect.mjs" rubric --json | grep -q '"no-filler"' || { echo FAIL rubric; exit 1; }
echo "reflect tests: OK"
