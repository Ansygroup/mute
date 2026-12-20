p = '.github/workflows/release-verify.yml'
s = open(p).read()

s = s.replace(
    "      - name: Install, start, and wait for the first-run download",
    "      - name: Install it",
    1,
)

start = s.index("      - name: Show what the app wrote while it started")
end = s.index("      - name: Drive the app's own window and read its first reply")
block = s[start:end]
s = s[:start] + s[end:]

anchor = "      - name: Check the runtime that the first run fetched"
s = s.replace(anchor, block + anchor, 1)
open(p, 'w').write(s)
print('reordered')
