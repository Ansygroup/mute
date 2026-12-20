p = '.github/workflows/release-verify.yml'
s = open(p).read()

old = """          $log = $env:APP_LOG
          $access = $null
          $deadline = (Get-Date).AddMinutes(3)
          while (-not $access -and (Get-Date) -lt $deadline) {
            Start-Sleep -Seconds 3
            if (Test-Path $log) {
              $match = Select-String -Path $log -Pattern '#access=([A-Za-z0-9._-]+)' -AllMatches | Select-Object -First 1
              if ($match) { $access = $match.Matches[0].Groups[1].Value }
            }
          }
          if (-not $access) { throw 'The boot log held no access value.' }"""

new = """          # A packaged app writes nothing to a redirected stdout, so the value is looked for in
          # Whatever the app itself wrote under its own data folder, not only in mute.log.
          $access = $null
          $deadline = (Get-Date).AddMinutes(5)
          while (-not $access -and (Get-Date) -lt $deadline) {
            Start-Sleep -Seconds 5
            $roots = @((Join-Path $env:APPDATA 'Mute'), (Join-Path $env:LOCALAPPDATA 'Mute')) | Where-Object { Test-Path $_ }
            foreach ($root in $roots) {
              if ($access) { break }
              $files = Get-ChildItem -Path $root -Recurse -File -Include *.log, *.txt, *.json -ErrorAction SilentlyContinue
              foreach ($file in $files) {
                if ($file.Length -gt 20MB) { continue }
                $match = Select-String -Path $file.FullName -Pattern '#access=([A-Za-z0-9._-]{8,})' -AllMatches -ErrorAction SilentlyContinue | Select-Object -First 1
                if ($match) { $access = $match.Matches[0].Groups[1].Value; break }
              }
            }
          }
          if (-not $access) {
            Write-Host 'What the app wrote under its data folders:'
            foreach ($root in @((Join-Path $env:APPDATA 'Mute'), (Join-Path $env:LOCALAPPDATA 'Mute'))) {
              if (Test-Path $root) { Get-ChildItem -Path $root -Recurse -File -ErrorAction SilentlyContinue | Select-Object -First 20 FullName, Length | Format-Table -AutoSize | Out-String | Write-Host }
            }
            throw 'No access value was found in what the app wrote, so the first message cannot be sent.'
          }"""
assert old in s, 'access block not found'
s = s.replace(old, new, 1)
open(p, 'w').write(s)
print('access lookup widened')
