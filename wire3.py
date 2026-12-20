p = '.github/workflows/release-verify.yml'
s = open(p).read()

s = s.replace(
    """      - name: Show what the app wrote while it started
        shell: pwsh""",
    """      - name: Show what the app wrote while it started
        if: always()
        shell: pwsh""",
    1,
)

s = s.replace(
    """      - name: Drive the app's own window and read its first reply
        shell: pwsh""",
    """      - uses: actions/setup-node@v4
        with:
          node-version: '24.22.3'
      - name: Drive the app's own window and read its first reply
        shell: pwsh""",
    1,
)
open(p, 'w').write(s)
print('always + node added')
