p = '.github/workflows/release-verify.yml'
s = open(p).read()

# 1. The install step stops at the installed exe: the driver launches the app itself, with the port.
old_launch = """          $application = Join-Path $install 'mute.exe'
          if (-not (Test-Path $application)) { throw "The installer wrote no $application." }
          $log = Join-Path $env:RUNNER_TEMP 'mute.log'
          $running = Start-Process -FilePath $application -PassThru -RedirectStandardOutput $log -RedirectStandardError "$log.err"
          $window = $false
          $deadline = (Get-Date).AddMinutes(5)
          while ((Get-Date) -lt $deadline) {
            Start-Sleep -Seconds 5
            if ($running.HasExited) { break }
            $running.Refresh()
            if ($running.MainWindowHandle -ne 0) { $window = $true; break }
          }
          Write-Host "window=$window after $([int]((Get-Date) - $started).TotalSeconds)s"
          if (-not $window) { throw 'The app never showed a window.' }
          "APP_LOG=$log" | Out-File -FilePath $env:GITHUB_ENV -Append -Encoding utf8"""
new_launch = """          $application = Join-Path $install 'mute.exe'
          if (-not (Test-Path $application)) { throw "The installer wrote no $application." }
          "MUTE_APPLICATION=$application" | Out-File -FilePath $env:GITHUB_ENV -Append -Encoding utf8
          Write-Host "installed $application after $([int]((Get-Date) - $started).TotalSeconds)s; the driver starts it""""
assert old_launch in s, 'launch block missing'
s = s.replace(old_launch, new_launch, 1)

# 2. Replace the token-based message step with the window driver.
start = s.index('      - name: Send a first message and read the reply')
end = s.index('      - name: Check the runtime that the first run fetched')
replacement = """      - name: Drive the app's own window and read its first reply
        shell: pwsh
        env:
          FIRST_RUN_OUT: ${{ runner.temp }}/first-run-chat
          MUTE_DEBUG_PORT: '9222'
        run: node scripts/first-run-chat-windows.mjs

"""
s = s[:start] + replacement + s[end:]
open(p, 'w').write(s)
print('workflow wired to the window driver')
