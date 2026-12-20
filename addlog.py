p = '.github/workflows/release-verify.yml'
s = open(p).read()

anchor = """      - name: Send a first message and read the reply"""
add = """      - name: Show what the app wrote while it started
        shell: pwsh
        run: |
          $root = Join-Path $env:APPDATA 'Mute'
          if (-not (Test-Path $root)) { throw 'The app wrote nothing under %APPDATA%\\Mute.' }
          Write-Host 'Everything the app wrote, with sizes:'
          Get-ChildItem -Path $root -Recurse -File -ErrorAction SilentlyContinue |
            Sort-Object FullName |
            ForEach-Object { Write-Host ("  {0,12} {1}" -f $_.Length, $_.FullName) }
          $startup = Join-Path $root 'logs/startup.log'
          if (Test-Path $startup) {
            Write-Host 'startup.log, last 120 lines:'
            Get-Content $startup -Tail 120 | Write-Host
          } else {
            Write-Host 'There is no logs\\startup.log, so the main process never wrote its first line.'
          }

      - name: Send a first message and read the reply"""
assert anchor in s
s = s.replace(anchor, add, 1)
open(p, 'w').write(s)
print('log step added')
