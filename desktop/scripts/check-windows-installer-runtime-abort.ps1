# The installer must refuse to install when its runtime is not beside it.
#
# Until windows-installer.nsi gained runtime_pack_missing, neither-the-pack-nor-its-parts fell
# through to the copy with the register pointing at a file that was never there, skipped the copy,
# and finished with exit 0 and no runtime on the machine. A person then had an install that looked
# successful and an app that fetched two gigabytes at its first task.
#
# This drives that path twice against a copy of the installer with nothing beside it: silently, to
# assert the exit code and that no install key was written, and interactively, to read the sentence
# the person is shown. A MessageBox nobody exercises is a claim, so the second case is the point.
#
# Before the abort existed this script fails on the first case with "exited 0". That is the red.
$ErrorActionPreference = 'Stop'
# A failing step's log needs a signed-in reader, and the annotation GitHub records for a thrown
# PowerShell error is only the exit code. Every failure here is written as an annotation of its own,
# so the sentence and the window inventory reach whoever picks up the red, including a reader of the
# API who cannot open the log.
$script:annotated = $false
trap {
  if (-not $script:annotated) { Write-Host "::error::the installer check failed: $($_.Exception.Message)" }
  exit 1
}
if ($env:GITHUB_ACTIONS -ne 'true' -or $env:RUNNER_OS -ne 'Windows') {
  throw 'Use a disposable GitHub Windows runner.'
}
Add-Type -AssemblyName System.Drawing
Add-Type @'
using System;
using System.Text;
using System.Runtime.InteropServices;
public static class InstallerWindow {
  [StructLayout(LayoutKind.Sequential)]
  public struct Rectangle { public int Left, Top, Right, Bottom; }
  [DllImport("user32.dll")]
  public static extern bool PostMessage(IntPtr window, uint message, IntPtr command, IntPtr value);
  [DllImport("user32.dll")]
  public static extern IntPtr GetLastActivePopup(IntPtr window);
  [DllImport("user32.dll")]
  public static extern bool IsWindowVisible(IntPtr window);
  [DllImport("user32.dll")]
  public static extern bool IsWindowEnabled(IntPtr window);
  [DllImport("user32.dll", CharSet = CharSet.Unicode)]
  public static extern IntPtr FindWindowEx(IntPtr parent, IntPtr after, string name, string title);
  [DllImport("user32.dll")]
  public static extern IntPtr GetDlgItem(IntPtr window, int id);
  [DllImport("user32.dll", CharSet = CharSet.Unicode)]
  public static extern IntPtr SendMessage(IntPtr window, uint message, IntPtr command, string value);
  [DllImport("user32.dll", CharSet = CharSet.Unicode)]
  public static extern int GetWindowText(IntPtr window, StringBuilder text, int count);
  [DllImport("user32.dll")]
  public static extern bool GetWindowRect(IntPtr window, out Rectangle rectangle);
  [DllImport("user32.dll")]
  public static extern bool PrintWindow(IntPtr window, IntPtr target, uint flags);
  public delegate bool EnumProc(IntPtr window, IntPtr value);
  [DllImport("user32.dll")]
  public static extern bool EnumWindows(EnumProc callback, IntPtr value);
  [DllImport("user32.dll")]
  public static extern uint GetWindowThreadProcessId(IntPtr window, out uint owner);
  [DllImport("user32.dll", CharSet = CharSet.Unicode)]
  public static extern int GetClassName(IntPtr window, StringBuilder text, int count);
}
'@
# The deadline is a parameter because the two waits are not the same length of work. A page appears
# in seconds; the message comes after the installer has written 346 MB, which on a runner took longer
# than two minutes - the run of 29 December sat on "Please wait while Mute is being installed." when
# the wait gave up, and the message had simply not been reached yet.
function Wait-For($state, $read, $seconds = 120) {
  $deadline = [DateTime]::UtcNow.AddSeconds($seconds)
  do {
    $process.Refresh()
    if ($process.HasExited) { throw "The installer closed before $state, with exit code $($process.ExitCode)." }
    $value = & $read
    if ($value) { return $value }
    Start-Sleep -Milliseconds 100
  } while ([DateTime]::UtcNow -lt $deadline)
  throw "The installer did not reach this state: $state."
}
# FindWindowEx takes two strings, and PowerShell binds $null to a string parameter as an empty
# string, not as NULL. An empty class name matches nothing, so every call written with $null here
# enumerated no children at all: the popup's text came back empty and the window inventory said
# "children=[]" for windows that plainly have buttons. [NullString]::Value is the one that arrives
# as NULL.
function Find-Child($parent, $after, $className) {
  [InstallerWindow]::FindWindowEx($parent, $after, $className, [NullString]::Value)
}
function Get-FolderPage {
  Wait-For 'folder field shown' {
    $handle = $process.MainWindowHandle
    if ($handle -eq [IntPtr]::Zero) { return }
    $page = Find-Child $handle ([IntPtr]::Zero) '#32770'
    $field = [InstallerWindow]::GetDlgItem($page, 1019)
    if ($field -ne [IntPtr]::Zero) { @{ Window = $handle; Field = $field } }
  }
}
function Get-PopupText($handle) {
  $text = New-Object System.Text.StringBuilder 2048
  $child = [IntPtr]::Zero
  do {
    $child = Find-Child $handle $child ([NullString]::Value)
    if ($child -eq [IntPtr]::Zero) { break }
    $buffer = New-Object System.Text.StringBuilder 2048
    if ([InstallerWindow]::GetWindowText($child, $buffer, 2048) -gt 0) {
      [void]$text.AppendLine($buffer.ToString())
    }
  } while ($true)
  $text.ToString().Trim()
}
function Save-Window($handle, $path) {
  $bounds = New-Object InstallerWindow+Rectangle
  if (-not [InstallerWindow]::GetWindowRect($handle, [ref]$bounds)) { return }
  $bitmap = New-Object System.Drawing.Bitmap(($bounds.Right - $bounds.Left), ($bounds.Bottom - $bounds.Top), [System.Drawing.Imaging.PixelFormat]::Format32bppRgb)
  try {
    $graphics = [System.Drawing.Graphics]::FromImage($bitmap)
    $target = $graphics.GetHdc()
    try { [void][InstallerWindow]::PrintWindow($handle, $target, 2) } finally { $graphics.ReleaseHdc($target); $graphics.Dispose() }
    $bitmap.Save($path, [System.Drawing.Imaging.ImageFormat]::Png)
  } finally { $bitmap.Dispose() }
}

# What the installer was actually showing when a wait gave up. A timeout cannot tell "it never showed
# the message" from "it showed it and this check looked in the wrong place", and those are different
# bugs with different fixes, so the windows are recorded rather than guessed at.
function Get-WindowInventory {
  $owner = $process.Id
  $found = New-Object System.Collections.ArrayList
  $collect = [InstallerWindow+EnumProc] {
    param($window, $value)
    $belongs = 0
    [void][InstallerWindow]::GetWindowThreadProcessId($window, [ref]$belongs)
    if ($belongs -ne $owner) { return $true }
    $class = New-Object System.Text.StringBuilder 256
    [void][InstallerWindow]::GetClassName($window, $class, 256)
    $title = New-Object System.Text.StringBuilder 512
    [void][InstallerWindow]::GetWindowText($window, $title, 512)
    $visible = [InstallerWindow]::IsWindowVisible($window)
    $children = @()
    $child = [IntPtr]::Zero
    do {
      $child = Find-Child $window $child ([NullString]::Value)
      if ($child -eq [IntPtr]::Zero) { break }
      $childClass = New-Object System.Text.StringBuilder 256
      [void][InstallerWindow]::GetClassName($child, $childClass, 256)
      $childTitle = New-Object System.Text.StringBuilder 512
      [void][InstallerWindow]::GetWindowText($child, $childTitle, 512)
      $children += "$($childClass.ToString())='$($childTitle.ToString())'"
    } while ($true)
    [void]$found.Add("$($class.ToString()) '$($title.ToString())' visible=$visible children=[$($children -join '; ')]")
    return $true
  }
  [void][InstallerWindow]::EnumWindows($collect, [IntPtr]::Zero)
  # Plain, not comma-wrapped: a comma here returns the array as one item, and the caller's @() then
  # holds a single object whose join reads "System.Object[]" instead of the windows.
  $found.ToArray()
}

# Both runs install into a scratch folder, never into the one a person uses. The walk that follows
# this check installs to %LOCALAPPDATA%\Programs\Mute and refuses to start if that folder already
# exists, so an aborted install left there makes the next step refuse for the wrong reason - which is
# exactly what happened on the run of 29 December, in one second.
$silentInstall = Join-Path $env:RUNNER_TEMP 'mute-check-silent'
$interactiveInstall = Join-Path $env:RUNNER_TEMP 'mute-check-interactive'
foreach ($leftover in @($silentInstall, $interactiveInstall)) {
  Remove-Item -Path $leftover -Recurse -Force -ErrorAction SilentlyContinue
}

$source = $env:MUTE_INSTALLER_PATH
if (-not $source -or -not (Test-Path $source)) { throw "No installer at '$source'." }
$alone = Join-Path $env:RUNNER_TEMP ("mute-alone-" + [guid]::NewGuid().ToString('N'))
New-Item -ItemType Directory -Path $alone | Out-Null
$installer = Join-Path $alone 'mute-Setup-x64.exe'
Copy-Item -Path $source -Destination $installer
Get-ChildItem -Path $alone | ForEach-Object { Write-Host "beside the installer: $($_.Name) $($_.Length) bytes" }
if (Get-ChildItem -Path $alone -Filter 'mute-Runtime-win32-x64*') {
  throw 'The runtime is beside the copy, so this check would prove nothing about a person who has only the installer.'
}

# Case one: silently, which is how the release is installed and how the hole was found.
Write-Host 'stage: silent run, with nothing beside the installer'
Remove-Item -Path 'HKCU:\Software\Mute' -ErrorAction SilentlyContinue
$silent = Start-Process -FilePath $installer -ArgumentList '/S', "/D=$silentInstall" -Wait -PassThru
Write-Host "silent install exit code: $($silent.ExitCode)"
if ($silent.ExitCode -eq 0) {
  throw 'The installer exited 0 with no runtime beside it: it installed without its runtime and reported success.'
}
if (Test-Path 'HKCU:\Software\Mute') {
  throw 'The installer refused, and wrote its install key anyway.'
}
Write-Host 'silent: refused with a non-zero exit and wrote no install key'

# Case two: the sentence. A person who double-clicks the installer alone must be told what is missing.
Write-Host 'stage: interactive run, clicking through the folder page'
$process = Start-Process -FilePath $installer -PassThru
$observed = ''
try {
  $page = Get-FolderPage
  $handle = $page.Window
  if ([InstallerWindow]::SendMessage($page.Field, 0xC, [IntPtr]::Zero, $interactiveInstall) -eq [IntPtr]::Zero) {
    throw 'The installer did not accept the folder input.'
  }
  [void][InstallerWindow]::PostMessage($handle, 0x111, [IntPtr]1, [IntPtr]::Zero)
  # The installer owns two dialogs at this point: the window around the pages and the page itself.
  # Both are visible, so "visible and not the main window" would accept the page the person has just
  # left and read its text as if it were the message.
  $popup = Wait-For 'the missing-runtime message' -seconds 900 {
    $active = [InstallerWindow]::GetLastActivePopup($handle)
    if ($active -eq [IntPtr]::Zero -or $active -eq $handle -or $active -eq $page.Page) { return }
    if (-not [InstallerWindow]::IsWindowVisible($active)) { return }
    if (-not (Find-Child $active ([IntPtr]::Zero) ([NullString]::Value))) { return }
    $active
  }
  Start-Sleep -Milliseconds 250
  $observed = Get-PopupText $popup
  Save-Window $popup (Join-Path $env:RUNNER_TEMP 'installer-missing-runtime.png')
  Write-Host "the installer said: $observed"
  if ($observed -notmatch 'could not find its runtime') {
    throw "The installer showed a message that does not name the missing runtime: '$observed'"
  }
  if ($observed -notmatch 'part1' -or $observed -notmatch 'part2') {
    throw "The message does not name both files: '$observed'"
  }
  [void][InstallerWindow]::PostMessage($popup, 0x10, [IntPtr]::Zero, [IntPtr]::Zero)
  if (-not $process.WaitForExit(30000)) {
    # Dismissing the message is not the same as closing the installer. An aborted interactive install
    # ends on its own page - "Installation Aborted" and "Setup was not completed successfully." - and
    # waits there for a person to press Close. The run of 29 December sat on that page until the wait
    # expired, which is the check not pressing the last button a person presses.
    $process.Refresh()
    $window = $process.MainWindowHandle
    Write-Host "the installer stayed open on its own page (window $window); closing it"
    if ($window -ne [IntPtr]::Zero) {
      [void][InstallerWindow]::PostMessage($window, 0x10, [IntPtr]::Zero, [IntPtr]::Zero)
    }
    if (-not $process.WaitForExit(60000)) { throw 'The installer did not finish after the message, even after its window was closed.' }
  }
  Write-Host "interactive exit code: $($process.ExitCode)"
  if ($process.ExitCode -eq 0) { throw 'The installer exited 0 after refusing for a missing runtime.' }
} catch {
  $failure = $_
  $alive = -not $process.HasExited
  $inventory = @()
  try {
    $process.Refresh()
    $inventory = @(Get-WindowInventory)
  } catch { $inventory = @("the inventory itself failed: $($_.Exception.Message)") }
  Write-Host "the installer was still running: $alive"
  Write-Host "windows the installer owned when the wait gave up ($($inventory.Count)):"
  $inventory | ForEach-Object { Write-Host "  $_" }
  $script:annotated = $true
  Write-Host "::error::the installer check failed: $($failure.Exception.Message) | still running: $alive | windows: $($inventory -join ' / ')"
  try {
    $process.Refresh()
    if (-not $process.HasExited) { Save-Window $process.MainWindowHandle (Join-Path $env:RUNNER_TEMP 'installer-missing-runtime-failure.png') }
  } catch { [Console]::Error.WriteLine("capture failed: $($_.Exception.Message)") }
  throw $failure
} finally {
  if (-not $process.HasExited) { Stop-Process -Id $process.Id -Force -ErrorAction SilentlyContinue }
  Remove-Item -Path $alone -Recurse -Force -ErrorAction SilentlyContinue
  foreach ($scratch in @($silentInstall, $interactiveInstall)) {
    Remove-Item -Path $scratch -Recurse -Force -ErrorAction SilentlyContinue
  }
}
Write-Host 'the installer refuses to install without its runtime, in both modes'

# probe: this comment exists so a pull request touches only this file, and the installer job
# that runs this check is watched starting on it. It is removed before merge.
