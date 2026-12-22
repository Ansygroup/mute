import { spawn } from 'node:child_process';
import { readdir, rm } from 'node:fs/promises';
import { join, win32 } from 'node:path';

export async function clearInstalledWindowsUpdates(directory, version) {
  const names = await readdir(directory).catch((error) => {
    if (error.code !== 'ENOENT') throw error;
    return [];
  });
  for (const name of names)
    if (/^\d+\.\d+\.\d+$/.test(name) && name.localeCompare(version, 'en', { numeric: true }) <= 0)
      await rm(join(directory, name), { recursive: true, force: true });
}

export function windowsInstallCommand({
  directory,
  appPath,
  pid,
  systemRoot = 'C:\\Windows',
  relaunch = true,
}) {
  const script = [
    "$ErrorActionPreference = 'Stop'",
    'Wait-Process -Id ([int]$env:MUTE_UPDATE_PID) -Timeout 300 -ErrorAction SilentlyContinue',
    `$installer = Start-Process -FilePath (Join-Path $env:MUTE_UPDATE_DIRECTORY 'mute-Setup-x64.exe') -ArgumentList ('/S /D=' + $env:MUTE_UPDATE_TARGET) -Wait -PassThru`,
    'if ($installer.ExitCode -ne 0) { exit $installer.ExitCode }',
    "if ($env:MUTE_UPDATE_RELAUNCH -eq '1') { Start-Process -FilePath (Join-Path $env:MUTE_UPDATE_TARGET 'nod.exe') }",
  ].join('\n');
  return {
    command: win32.join(systemRoot, 'System32', 'WindowsPowerShell', 'v1.0', 'powershell.exe'),
    args: [
      '-NoProfile',
      '-NonInteractive',
      '-WindowStyle',
      'Hidden',
      '-EncodedCommand',
      Buffer.from(script, 'utf16le').toString('base64'),
    ],
    env: {
      MUTE_UPDATE_PID: String(pid),
      MUTE_UPDATE_DIRECTORY: directory,
      MUTE_UPDATE_TARGET: win32.dirname(appPath),
      MUTE_UPDATE_RELAUNCH: relaunch ? '1' : '0',
    },
  };
}

export function startWindowsInstall(options) {
  const { command, args, env } = windowsInstallCommand(options);
  return new Promise((resolve, reject) => {
    const launcher = spawn(
      command,
      [
        '-NoProfile',
        '-NonInteractive',
        '-Command',
        "$ErrorActionPreference = 'Stop'; Start-Process -FilePath $env:MUTE_UPDATE_POWERSHELL -WindowStyle Hidden -ArgumentList $env:MUTE_UPDATE_ARGUMENTS",
      ],
      {
        stdio: 'ignore',
        windowsHide: true,
        env: {
          ...process.env,
          ...env,
          MUTE_UPDATE_POWERSHELL: command,
          MUTE_UPDATE_ARGUMENTS: args.join(' '),
        },
      },
    );
    launcher.once('error', reject);
    launcher.once('exit', (code) =>
      code === 0
        ? resolve()
        : reject(new Error(`Mute could not start the Windows installer (${code}).`)),
    );
  });
}
