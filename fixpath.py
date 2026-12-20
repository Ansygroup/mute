p = '.github/workflows/release-verify.yml'
s = open(p).read()

old = """          $installer = Join-Path $env:RUNNER_TEMP 'mute-Setup-x64.exe'
          $install = 'C:\\Program Files\\Mute'
          $started = Get-Date"""
new = """          $installer = Join-Path $env:RUNNER_TEMP 'mute-Setup-x64.exe'
          # The installer is per user: the same path the release smoke reads its uninstall entry
          # From. `C:\\Program Files\\Mute` is not where it writes.
          $install = Join-Path $env:LOCALAPPDATA 'Programs/Mute'
          if (Test-Path $install) { throw "Mute is already installed at $install on this runner." }
          $started = Get-Date"""
assert old in s
s = s.replace(old, new, 1)

old_clean = """          $appData = Join-Path $env:APPDATA 'Mute'
          $local = Join-Path $env:LOCALAPPDATA 'Mute'"""
new_clean = """          $appData = Join-Path $env:APPDATA 'Mute'
          $local = Join-Path $env:LOCALAPPDATA 'Mute'
          $programs = Join-Path $env:LOCALAPPDATA 'Programs/Mute'
          if (Test-Path $programs) { Remove-Item -Path $programs -Recurse -Force }"""
assert old_clean in s
s = s.replace(old_clean, new_clean, 1)
open(p, 'w').write(s)
print('install path fixed')
