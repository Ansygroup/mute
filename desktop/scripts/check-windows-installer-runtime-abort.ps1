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
}
'@
function Wait-For($state, $read) {
  $deadline = [DateTime]::UtcNow.AddSeconds(120)
  do {
    $process.Refresh()
    if ($process.HasExited) { throw "The installer closed before $state." }
    $value = & $read
    if ($value) { return $value }
    Start-Sleep -Milliseconds 100
  } while ([DateTime]::UtcNow -lt $deadline)
  throw "The installer did not reach this state: $state."
}
function Get-FolderPage {
  Wait-For 'folder field shown' {
    $handle = $process.MainWindowHandle
    if ($handle -eq [IntPtr]::Zero) { return }
    $page = [InstallerWindow]::FindWindowEx($handle, [IntPtr]::Zero, '#32770', $null)
    $field = [InstallerWindow]::GetDlgItem($page, 1019)
    if ($field -ne [IntPtr]::Zero) { @{ Window = $handle; Field = $field } }
  }
}
function Get-PopupText($handle) {
  $text = New-Object System.Text.StringBuilder 2048
  $child = [IntPtr]::Zero
  do {
    $child = [InstallerWindow]::FindWindowEx($handle, $child, $null, $null)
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
Remove-Item -Path 'HKCU:\Software\Mute' -ErrorAction SilentlyContinue
$silent = Start-Process -FilePath $installer -ArgumentList '/S' -Wait -PassThru
Write-Host "silent install exit code: $($silent.ExitCode)"
if ($silent.ExitCode -eq 0) {
  throw 'The installer exited 0 with no runtime beside it: it installed without its runtime and reported success.'
}
if (Test-Path 'HKCU:\Software\Mute') {
  throw 'The installer refused, and wrote its install key anyway.'
}
Write-Host 'silent: refused with a non-zero exit and wrote no install key'

# Case two: the sentence. A person who double-clicks the installer alone must be told what is missing.
$process = Start-Process -FilePath $installer -PassThru
$observed = ''
try {
  $page = Get-FolderPage
  $handle = $page.Window
  if ([InstallerWindow]::SendMessage($page.Field, 0xC, [IntPtr]::Zero, (Join-Path $env:LOCALAPPDATA 'Programs/Mute')) -eq [IntPtr]::Zero) {
    throw 'The installer did not accept the folder input.'
  }
  [void][InstallerWindow]::PostMessage($handle, 0x111, [IntPtr]1, [IntPtr]::Zero)
  $popup = Wait-For 'the missing-runtime message' {
    $active = [InstallerWindow]::GetLastActivePopup($handle)
    if ($active -ne $handle -and $active -ne [IntPtr]::Zero -and [InstallerWindow]::IsWindowVisible($active)) { $active }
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
  if (-not $process.WaitForExit(120000)) { throw 'The installer did not finish after the message.' }
  Write-Host "interactive exit code: $($process.ExitCode)"
  if ($process.ExitCode -eq 0) { throw 'The installer exited 0 after refusing for a missing runtime.' }
} catch {
  $failure = $_
  try {
    $process.Refresh()
    if (-not $process.HasExited) { Save-Window $process.MainWindowHandle (Join-Path $env:RUNNER_TEMP 'installer-missing-runtime-failure.png') }
  } catch { [Console]::Error.WriteLine("capture failed: $($_.Exception.Message)") }
  throw $failure
} finally {
  if (-not $process.HasExited) { Stop-Process -Id $process.Id -Force -ErrorAction SilentlyContinue }
  Remove-Item -Path $alone -Recurse -Force -ErrorAction SilentlyContinue
}
Write-Host 'the installer refuses to install without its runtime, in both modes'
