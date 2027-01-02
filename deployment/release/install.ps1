& {
  $ErrorActionPreference = 'Stop'
  $ProgressPreference = 'SilentlyContinue'
  # This installer serves this repository and nothing else. The lookup below fails closed with a
  # plain message instead of reaching for an upstream build.
  #
  # Published builds are unsigned: `signing.mode` is `unsigned`, and the only proof this script can
  # Offer is the SHA-256 hash of each file against the release manifest it fetched over HTTPS. So an
  # Unsigned release installs, after saying plainly that Windows will warn, and the certificate
  # Checks below run only for a release that names `artifact-signing`. A mode this script does not
  # Know is refused. The package-name check still carries the app's current id and moves with it.
  $releases = 'https://github.com/Ansygroup/mute/releases'
  $files = [ordered]@{ installer = 'mute-Setup-x64.exe'; runtime = 'mute-Runtime-win32-x64.tar.gz' }

  $windows = Get-ItemProperty -Path 'HKLM:\SOFTWARE\Microsoft\Windows NT\CurrentVersion' -ErrorAction SilentlyContinue
  $processor = Get-CimInstance -ClassName Win32_Processor -Property Architecture | Select-Object -First 1
  if (-not [Environment]::Is64BitOperatingSystem -or $processor.Architecture -ne 9) {
    throw 'Sorry, Mute requires Windows 11 on an Intel or AMD x64 computer. Windows on Arm is not supported.'
  }
  if ([int]$windows.CurrentBuildNumber -lt 22000) {
    throw 'Sorry, Mute requires Windows 11 or later.'
  }
  if ([Security.Principal.WindowsPrincipal]::new([Security.Principal.WindowsIdentity]::GetCurrent()).IsInRole([Security.Principal.WindowsBuiltInRole]::Administrator)) {
    throw 'Run this installer in a normal PowerShell window, not as administrator.'
  }
  if (Get-Process -Name nod -ErrorAction SilentlyContinue) {
    throw 'Quit Mute, then run this command again.'
  }

  try {
    $redirect = Invoke-WebRequest -Uri "$releases/latest/download/release-win32-x64.json" -MaximumRedirection 0 -UseBasicParsing -ErrorAction SilentlyContinue
  } catch {
    $redirect = $_.Exception.Response
  }
  if (-not $redirect) { throw 'The latest Mute release is unavailable.' }
  $location = if ($PSVersionTable.PSEdition -eq 'Core' -and $redirect -is [System.Net.Http.HttpResponseMessage]) { $redirect.Headers.Location } else { $redirect.Headers['Location'] }
  $locations = @($location)
  if ($locations.Count -ne 1 -or -not $locations[0]) { throw 'The Mute release metadata is invalid.' }
  $targetUrl = [Uri]$locations[0]
  $match = [regex]::Match($targetUrl.AbsolutePath, '^/Ansygroup/mute/releases/download/(mute-v(0|[1-9]\d*)\.(0|[1-9]\d*)\.(0|[1-9]\d*))/release-win32-x64\.json$')
  if ([int]$redirect.StatusCode -ne 302 -or $targetUrl.Scheme -ne 'https' -or $targetUrl.Host -ne 'github.com' -or $targetUrl.Port -ne 443 -or $targetUrl.UserInfo -or $targetUrl.Query -or $targetUrl.Fragment -or -not $match.Success -or $match.Groups[1].Value.Length -gt 70) {
    throw 'The Mute release metadata is invalid.'
  }
  $tag = $match.Groups[1].Value
  $version = $tag.Substring(6)
  $response = Invoke-WebRequest -Uri "$releases/download/$tag/release-win32-x64.json" -UseBasicParsing
  if ($response.RawContentStream.Length -gt 2097152) { throw 'The Mute release metadata is too large.' }
  $manifest = [Text.Encoding]::UTF8.GetString($response.RawContentStream.ToArray()) | ConvertFrom-Json
  $signingMode = "$($manifest.signing.mode)"
  if ($manifest.version -ne $version -or $manifest.platform -ne 'win32-x64' -or "$($manifest.source)" -cnotmatch '^[a-f0-9]{40}$' -or @('artifact-signing', 'unsigned') -cnotcontains $signingMode -or ($null -ne $manifest.updateSourceUrl)) {
    throw 'The Mute release files do not match their metadata.'
  }
  foreach ($key in $files.Keys) {
    $entry = $manifest.$key
    if ($entry.file -ne $files[$key] -or "$($entry.sha256)" -cnotmatch '^[a-f0-9]{64}$' -or [long]$entry.bytes -lt 1 -or [long]$entry.bytes -gt 4294967296) {
      throw 'The Mute release files do not match their metadata.'
    }
  }
  $assets = "$releases/download/$tag/"
  $arguments = '/S'
  $existing = (Get-ItemProperty -Path 'HKCU:\Software\nod' -ErrorAction SilentlyContinue).InstallDir
  $target = Join-Path $env:LOCALAPPDATA 'Programs\nod'
  if ($existing) {
    $target = $existing
    $arguments = "/S /D=$existing"
  }
  $installedPackage = Join-Path $target 'resources\app\package.json'
  if (Test-Path -LiteralPath $installedPackage -PathType Leaf) {
    $installedVersion = (Get-Content -LiteralPath $installedPackage -Raw | ConvertFrom-Json).version
    if ("$installedVersion" -cnotmatch '^(0|[1-9]\d*)\.(0|[1-9]\d*)\.(0|[1-9]\d*)$') {
      throw 'The installed Mute version is invalid.'
    }
    if ([version]$installedVersion -gt [version]$version) {
      throw 'A newer Mute version is already installed. Your app was kept.'
    }
  }

  $directory = Join-Path ([IO.Path]::GetTempPath()) ('nod-install-' + [Guid]::NewGuid())
  New-Item -ItemType Directory -Path $directory | Out-Null
  try {
    foreach ($key in $files.Keys) {
      $entry = $manifest.$key
      $path = Join-Path $directory $files[$key]
      Write-Host "Downloading $($files[$key])..."
      try {
        Invoke-WebRequest -Uri "$assets$($files[$key])" -OutFile $path -UseBasicParsing
      } catch {
        if ($key -ne 'runtime') { throw }
        # A release asset has a size cap, and the runtime pack is published in parts for that
        # reason: part1 first, until one is missing. Join them in order. The pack is 2.04 GB, not
        # the "about 3 GB" this used to say: 0.10.30's is 2,039,286,860 bytes, part1 1,600,000,000
        # and part2 439,286,860, which the release's manifest records as the pack's own size.
        $joined = [IO.File]::Create($path)
        $buffer = New-Object byte[] (1048576)
        try {
          for ($index = 1; ; $index += 1) {
            $part = Join-Path $directory "$($files[$key]).part$index"
            try {
              Invoke-WebRequest -Uri "$assets$($files[$key]).part$index" -OutFile $part -UseBasicParsing
            } catch {
              Remove-Item -LiteralPath $part -Force -ErrorAction SilentlyContinue
              break
            }
            $source = [IO.File]::OpenRead($part)
            try {
              while (($read = $source.Read($buffer, 0, $buffer.Length)) -gt 0) { $joined.Write($buffer, 0, $read) }
            } finally {
              $source.Close()
              Remove-Item -LiteralPath $part -Force
            }
          }
        } finally {
          $joined.Close()
        }
        if ((Get-Item -LiteralPath $path).Length -lt 1) { throw "$($files[$key]) failed its integrity check. Run this command again." }
      }
      if ((Get-Item -LiteralPath $path).Length -ne [long]$entry.bytes -or (Get-FileHash -LiteralPath $path -Algorithm SHA256).Hash.ToLowerInvariant() -ne $entry.sha256) {
        throw "$($files[$key]) failed its integrity check. Run this command again."
      }
    }
    if ($signingMode -eq 'artifact-signing') {
      $signature = Get-AuthenticodeSignature -LiteralPath (Join-Path $directory $files.installer)
      $certificate = $signature.SignerCertificate
      $expectedSigner = "$($manifest.signing.certificateSha256)".ToLowerInvariant()
      if (-not $certificate -or $signature.Status -ne 'Valid' -or -not $signature.TimeStamperCertificate -or $expectedSigner -cnotmatch '^[a-f0-9]{64}$') {
        throw 'The Mute installer signature is invalid.'
      }
      $signerHash = -join ([Security.Cryptography.SHA256]::Create().ComputeHash($certificate.RawData) | ForEach-Object { $_.ToString('x2') })
      if ($signerHash -ne $expectedSigner) {
        throw 'The Mute installer signature is invalid.'
      }
    } else {
      # The build is published unsigned, so Windows will warn the first time it runs. Say so before
      # Launching it, with the one thing that was checked instead.
      Write-Host 'This Mute build is unsigned. Both files matched the SHA-256 hashes in the release manifest.'
      Write-Host 'Windows may show "Windows protected your PC" when the installer starts: choose More info, then Run anyway.'
    }
    Write-Host "Installing Mute $version..."
    $process = Start-Process -FilePath (Join-Path $directory $files.installer) -ArgumentList $arguments -Wait -PassThru
    if ($process.ExitCode -ne 0) { throw 'The Mute installer did not finish.' }
    $installed = (Get-ItemProperty -Path 'HKCU:\Software\nod' -ErrorAction SilentlyContinue).InstallDir
    if (-not $installed -or [IO.Path]::GetFullPath($installed) -ne [IO.Path]::GetFullPath($target)) {
      throw 'The Mute installation destination could not be verified.'
    }
    $application = Join-Path $installed 'nod.exe'
    $package = Get-Content -LiteralPath (Join-Path $installed 'resources\app\package.json') -Raw | ConvertFrom-Json
    if (-not (Test-Path -LiteralPath $application -PathType Leaf) -or $package.name -ne 'nod-desktop' -or $package.version -ne $version -or $package.muteBuild.source -ne $manifest.source -or $package.muteBuild.updateSourceUrl -ne $manifest.updateSourceUrl) {
      throw 'The installed app does not match the Mute release.'
    }
  } finally {
    Remove-Item -LiteralPath $directory -Recurse -Force -ErrorAction SilentlyContinue
  }
  Write-Host "Mute $version is installed. Opening Mute..."
  try {
    Start-Process -FilePath $application -WorkingDirectory $installed
  } catch {
    throw 'Mute is installed, but could not open. Open Mute from the Start menu.'
  }
}
