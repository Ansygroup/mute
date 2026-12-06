#!/usr/bin/env bash
D=$(cd "$(dirname "$0")/.." && pwd)
T=$(mktemp); trap 'rm -f "$T"' EXIT
cat > "$T" <<'LOG'
أنسي: قررنا نطلق النسخة الجديدة الأسبوع الجاي
مريم: هجهز صفحة الهبوط بكرة
أنسي: تمام، راجع التصميم مع الفريق
مريم: التصميم مهم والتصميم لازم يبقى بسيط
LOG
out=$(node "$D/scripts/meeting-notes.mjs" --file "$T")
echo "$out" | grep -q "## Decisions" || { echo FAIL decisions: "$out"; exit 1; }
echo "$out" | grep -q "قررنا نطلق" || { echo FAIL decision-line: "$out"; exit 1; }
echo "$out" | grep -q "## Action items" || { echo FAIL actions: "$out"; exit 1; }
echo "$out" | grep -q "هجهز صفحة الهبوط" || { echo FAIL action-line: "$out"; exit 1; }
echo "$out" | grep -q "Participants: أنسي, مريم" || { echo FAIL speakers: "$out"; exit 1; }
echo "$out" | grep -q "التصميم" || { echo FAIL topics: "$out"; exit 1; }
node "$D/scripts/meeting-notes.mjs" --file "$T" --json | grep -q "هجهز صفحة الهبوط بكرة" || { echo FAIL json; exit 1; }
echo "meeting-notes tests: OK"
