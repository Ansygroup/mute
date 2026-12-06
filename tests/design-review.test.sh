#!/usr/bin/env bash
D=$(cd "$(dirname "$0")/.." && pwd)
T=$(mktemp -d); trap 'rm -rf "$T"' EXIT
cat > "$T/index.html" <<'HTML'
<html><head></head><body>
<h1>عنوان</h1><h2>فرعي</h2>
<img src="x.webp" width="800" height="450" alt="صورة">
</body></html>
HTML
cat > "$T/style.css" <<'CSS'
h1 { font-size: 40px; margin: 16px; }
a:focus { outline: 2px solid #000; }
CSS
node "$D/scripts/design-review.mjs" check --dir "$T" | grep -q "passed all checks" || { echo FAIL good; exit 1; }
cat > "$T/index.html" <<'HTML'
<html><body><h1>أ</h1><h1>ب</h1><h3>قفزة</h3><img src="x.png"></body></html>
HTML
node "$D/scripts/design-review.mjs" check --dir "$T" | grep -q "Review notes" || { echo FAIL bad; exit 1; }
node "$D/scripts/design-review.mjs" check --dir "$T" --json | grep -q '"single-h1"' || { echo FAIL json; exit 1; }
node "$D/scripts/design-review.mjs" check --dir "$T" --json | grep -q '"ok": false' || { echo FAIL jsonok; exit 1; }
echo "design-review tests: OK"
