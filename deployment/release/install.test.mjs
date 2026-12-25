import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { chmod, mkdir, mkdtemp, readFile, readdir, rm, symlink, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { basename, dirname, join } from 'node:path';
import test from 'node:test';
// The fixture's own update address. It used to be imported from desktop-releases.mjs, which no
// Longer carries n8n's webhook address.
const base = 'https://releases.example.test/mute/desktop';
import { installer, installNodes, installWorkflowCode } from './install-workflow.mjs';

const sha256 = (value) => createHash('sha256').update(value).digest('hex');
const certificate = Buffer.from('synthetic installer certificate');
const pin = sha256(certificate);
const source = 'a'.repeat(40);
// The address upstream's installers wrote into a bundle. install.sh:16 still pins it until
// Mute publishes its own signed build, so this is a fixed historical value, not the release base.
const anyUpdateSource = 'https://updates.example.invalid/nod/desktop';
const githubReleases = 'https://github.com/Ansygroup/mute/releases';

async function fixture(options = {}) {
  const arch = options.intel ? 'x64' : 'arm64';
  const manifestName = options.intel ? 'release-darwin-x64.json' : 'release.json';
  const destination = "applications='/Applications'";
  assert.equal(
    installer.split(destination).length,
    2,
    'The installer destination must be isolated before running fixtures.',
  );
  const directory = await mkdtemp(join(tmpdir(), 'mute-install-fixture-'));
  const home = join(directory, 'home');
  const target = join(directory, 'Applications', options.legacyInstall ? 'mute.app' : 'Mute.app');
  const bin = join(directory, 'bin');
  await mkdir(bin);
  await mkdir(dirname(target), { recursive: true });
  const write = async (path, value) => {
    await mkdir(dirname(path), { recursive: true });
    await writeFile(
      path,
      typeof value === 'string' || Buffer.isBuffer(value) ? value : JSON.stringify(value),
    );
  };
  const app = join(directory, 'fixture.app');
  const version = options.releaseVersion || '0.2.0';
  await write(join(app, 'Contents/Info.plist'), {
    CFBundleIdentifier: 'dev.mute.desktop',
    CFBundleShortVersionString: version,
    LSMinimumSystemVersion: '14.0',
  });
  await write(join(app, 'Contents/Resources/app/package.json'), {
    version,
    muteBuild: {
      source: options.wrongSource ? 'b'.repeat(40) : source,
      modified: false,
      ...(options.legacyUpdateSource || options.badUpdateSource
        ? {
            updateSourceUrl: options.badUpdateSource ? 'https://attacker.invalid' : anyUpdateSource,
          }
        : {}),
    },
  });
  await write(join(app, 'Contents/MacOS/nod'), 'synthetic executable');
  await write(join(target, 'Contents/Info.plist'), {
    CFBundleIdentifier: options.wrongTarget ? 'unrelated.app' : 'dev.mute.desktop',
    CFBundleShortVersionString: options.currentVersion || '0.1.0',
  });
  await write(join(target, 'previous'), 'previous app');
  const namedTarget = join(dirname(target), 'Mute.app');
  const installTarget = await readFile(join(namedTarget, 'previous')).then(
    () => namedTarget,
    () => target,
  );
  const launches = join(directory, 'launches.json');
  await write(launches, []);
  const profile = join(home, 'Library/Application Support/nod/synthetic-profile');
  await write(profile, 'keep synthetic keys and conversations');
  const updateJob = join(directory, 'shipit-job');
  const updateCache = join(home, 'Library/Caches/dev.mute.desktop.ShipIt');
  if (options.staleUpdater) {
    await write(updateJob, 'loaded');
    await write(join(updateCache, 'ShipItState.plist'), 'stale update');
  }
  const disk = Buffer.from('synthetic disk image');
  await write(
    join(directory, 'disk'),
    options.corruptDisk ? Buffer.from('synthetic disk imagf') : disk,
  );
  await write(join(directory, 'certificate'), certificate);
  await write(join(directory, 'earlier-certificate'), 'synthetic earlier certificate');
  await write(join(directory, 'release.json'), {
    version,
    platform: `darwin-${arch}`,
    source,
    ...(options.legacyUpdateSource || options.badUpdateSource
      ? {
          updateSourceUrl: options.badUpdateSource ? 'https://attacker.invalid' : anyUpdateSource,
        }
      : {}),
    minimumSystemVersion: '14.0',
    signing: {
      mode: options.selfSigned ? 'self-signed' : 'developer-id',
      identity: options.selfSigned
        ? 'Synthetic Nod Signing'
        : 'Developer ID Application: n8n GmbH (GRHFXT3RL9)',
      certificateSha256: options.wrongPin ? 'b'.repeat(64) : pin,
      ...(!options.selfSigned ? { teamId: 'GRHFXT3RL9' } : {}),
    },
    disk: { file: `mute-${arch}.dmg`, bytes: disk.length, sha256: sha256(disk) },
  });
  const driver = `#!${process.execPath}
import{readFileSync,writeFileSync,copyFileSync,cpSync,statSync,mkdirSync,renameSync,existsSync,unlinkSync}from'node:fs';
import{basename,join}from'node:path';
const command=basename(process.argv[1]),args=process.argv.slice(2),root=process.env.FIXTURE_ROOT,options=JSON.parse(process.env.FIXTURE_OPTIONS);
const stop=()=>process.exit(1),print=value=>process.stdout.write(String(value)+'\\n');
if(command==='uname')print(args[0]==='-s'?'Darwin':options.intel?'x86_64':'arm64');
else if(command==='sw_vers')print('14.7.1');
else if(command==='id')print(options.elevated?'0':'1000');
else if(command==='stat'){const info=statSync(args[2]);print(args[1]==='%d:%i'?info.dev+':'+info.ino:info.size)}
else if(command==='pgrep')process.exit(options.running?0:1);
else if(command==='launchctl'){if(args[1]!=='gui/1000/dev.mute.desktop.ShipIt')stop();const job=join(root,'shipit-job');if(args[0]==='print')process.exit(existsSync(job)?0:113);if(args[0]!=='bootout'||options.updaterStopFailure)stop();unlinkSync(job)}
else if(command==='file')print('Mach-O 64-bit executable '+(options.intel&&!options.wrongArchitecture?'x86_64':'arm64'));
else if(command==='plutil'){let value=JSON.parse(readFileSync(args.at(-1),'utf8'));for(const key of args[1].split('.'))value=value?.[key];const type=args[args.indexOf('-expect')+1];if(value===undefined||value===null||(type==='string'&&typeof value!=='string')||(type==='bool'&&typeof value!=='boolean')||(type==='integer'&&!Number.isInteger(value)))stop();print(value)}
else if(command==='curl'){const url=args.at(-1),tag='mute-v'+(options.releaseVersion||'0.2.0'),manifest=${JSON.stringify(`${githubReleases}/download/`)}+tag+'/'+${JSON.stringify(manifestName)},disk=${JSON.stringify(`${githubReleases}/download/`)}+tag+'/mute-'+(options.intel?'x64':'arm64')+'.dmg',alias=${JSON.stringify(`${githubReleases}/latest/download/${manifestName}`)};if(url===alias){if(options.noRelease){process.stdout.write('404');process.exit(0)}const location=options.offRepoRedirect?'https://attacker.invalid/download/mute-v0.2.0/${manifestName}':options.badTag?${JSON.stringify(`${githubReleases}/download/other-v0.2.0/${manifestName}`)}:manifest;writeFileSync(args[args.indexOf('--dump-header')+1],'HTTP/2 302\\r\\nlocation: '+location+'\\r\\n\\r\\n');process.stdout.write('302')}else{const input=url===manifest?'release.json':url===disk?'disk':null;if(!input)stop();copyFileSync(join(root,input),args[args.indexOf('--output')+1]);if(options.targetChanged&&input==='disk'){const path=join(${JSON.stringify(target)},'Contents/Info.plist');const info=JSON.parse(readFileSync(path,'utf8'));info.CFBundleShortVersionString='0.1.1';writeFileSync(path,JSON.stringify(info))}}}
else if(command==='codesign'){if(options.badSignature&&args.at(-1).includes('mount/'))stop();if(options.missingCertificate&&args.some(value=>value.startsWith('--extract-certificates=')))stop();const extract=args.find(value=>value.startsWith('--extract-certificates='));if(extract)copyFileSync(join(root,options.earlierCertificate&&args.at(-1).endsWith('/Applications/mute.app')?'earlier-certificate':'certificate'),extract.split('=')[1]+'0')}
else if(command==='hdiutil'){if(args[0]==='attach')cpSync(join(root,'fixture.app'),join(args[args.indexOf('-mountpoint')+1],'Mute.app'),{recursive:true})}
else if(command==='ditto'){if(options.copyFailure){mkdirSync(args[1],{recursive:true});writeFileSync(join(args[1],'partial'),'partial copy');stop()}cpSync(args[0],args[1],{recursive:true})}
else if(command==='open'){if(existsSync(join(root,'shipit-job'))||existsSync(join(process.env.HOME,'Library/Caches/dev.mute.desktop.ShipIt')))stop();const installed=JSON.parse(readFileSync(join(args[0],'Contents/Resources/app/package.json'),'utf8'));const log=join(root,'launches.json');writeFileSync(log,JSON.stringify([...JSON.parse(readFileSync(log,'utf8')),{args,source:installed.muteBuild.source}]));if(options.launchFailure)stop()}
else if(command==='mv'){if(existsSync(join(root,'shipit-job')))stop();if(options.swapFailure&&args[0].endsWith('/nod.app')&&args[0].includes('/.nod-install.'))stop();renameSync(args[0],args[1])}
else stop();
`;
  for (const command of [
    'uname',
    'sw_vers',
    'id',
    'stat',
    'pgrep',
    'launchctl',
    'file',
    'plutil',
    'curl',
    'codesign',
    'hdiutil',
    'ditto',
    'mv',
    'open',
  ]) {
    await write(join(bin, command), driver);
    await chmod(join(bin, command), 0o755);
  }
  const script = join(directory, 'install.sh');
  await write(
    script,
    installer
      .replace('PATH=/usr/bin:/bin:/usr/sbin:/sbin', `PATH='${bin}':/usr/bin:/bin:/usr/sbin:/sbin`)
      .replace(destination, `applications='${dirname(target)}'`),
  );
  /*
   * The expected signing identity lives beside the script, so the harness writes it here instead of
   * rewriting the script. Leaving it out is the case where Mute has no identity yet.
   */
  if (!options.noSigning) await write(join(directory, 'signing.txt'), pin);
  if (options.fresh) await rm(target, { recursive: true });
  if (options.symlink) {
    await rm(target, { recursive: true });
    await symlink(app, target);
  }
  return {
    target: installTarget,
    profile,
    updateJob,
    updateCache,
    app,
    launches: async () => JSON.parse(await readFile(launches, 'utf8')),
    run: () =>
      spawnSync('/bin/sh', [script], {
        encoding: 'utf8',
        timeout: 30_000,
        env: {
          ...process.env,
          HOME: home,
          FIXTURE_ROOT: directory,
          FIXTURE_OPTIONS: JSON.stringify(options),
        },
      }),
    close: () => rm(directory, { recursive: true, force: true }),
  };
}

test('CLI-INSTALL: GitHub script installs verified bytes and preserves the existing profile', async () => {
  const embedded = new Function(installNodes()[1].parameters.jsCode)()[0].json.body;
  assert.equal(embedded, installer);
  for (const options of [{}, { fresh: true }, { legacyInstall: true }, { selfSigned: true }]) {
    const state = await fixture(options);
    try {
      const result = state.run();
      // Name the option: a bare "1 !== 0" left the reader guessing which of the four runs failed.
      assert.equal(result.status, 0, `${JSON.stringify(options)}: ${result.stderr}`);
      assert.equal(
        JSON.parse(
          await readFile(join(state.target, 'Contents/Resources/app/package.json'), 'utf8'),
        ).muteBuild.source,
        source,
      );
      assert.equal(await readFile(state.profile, 'utf8'), 'keep synthetic keys and conversations');
      assert.deepEqual(await state.launches(), [{ args: [state.target], source }]);
      assert.deepEqual(await readdir(dirname(state.target)), [basename(state.target)]);
    } finally {
      await state.close();
    }
  }
});

test('CLI-INSTALL: with no Mute release published, the installer says so and installs nothing', async () => {
  const state = await fixture({ noRelease: true, fresh: true });
  try {
    const result = state.run();
    assert.notEqual(result.status, 0, 'the installer must not report success');
    assert.match(
      result.stderr,
      /Mute has no published macOS build yet, so there is nothing to install/,
      'the message names the reason instead of blaming the network',
    );
    assert.equal(
      await readFile(state.target, 'utf8').then(
        () => true,
        () => false,
      ),
      false,
      'nothing was written to the install path',
    );
  } finally {
    await state.close();
  }
});

test('CLI-INSTALL: with no signing identity yet, the installer refuses instead of trusting any signature', async () => {
  const state = await fixture({ noSigning: true, fresh: true });
  try {
    const result = state.run();
    assert.equal(result.status, 1, result.stdout);
    assert.match(result.stderr, /has no signing identity yet, so a download cannot be verified/);
    assert.equal(await readFile(state.target, 'utf8').catch(() => undefined), undefined);
  } finally {
    await state.close();
  }
});

test('CLI-INSTALL: a Mute app signed with an earlier certificate is replaced by the verified release', async () => {
  const state = await fixture({ earlierCertificate: true });
  try {
    const result = state.run();
    assert.equal(result.status, 0, result.stderr);
    assert.equal(
      JSON.parse(await readFile(join(state.target, 'Contents/Resources/app/package.json'), 'utf8'))
        .muteBuild.source,
      source,
    );
    assert.equal(await readFile(state.profile, 'utf8'), 'keep synthetic keys and conversations');
  } finally {
    await state.close();
  }
});

test('CLI-INSTALL: a stale update job is stopped before replacement and a missing app can be installed again', async () => {
  for (const fresh of [false, true]) {
    const state = await fixture({ staleUpdater: true, fresh });
    try {
      const result = state.run();
      assert.equal(result.status, 0, result.stderr);
      await assert.rejects(readFile(state.updateJob), { code: 'ENOENT' });
      await assert.rejects(readdir(state.updateCache), { code: 'ENOENT' });
      assert.equal(await readFile(state.profile, 'utf8'), 'keep synthetic keys and conversations');
      assert.deepEqual(await state.launches(), [{ args: [state.target], source }]);
      assert.deepEqual(await readdir(dirname(state.target)), [basename(state.target)]);
    } finally {
      await state.close();
    }
  }
});

test('CLI-INSTALL: rejected metadata, downloads, signatures and interrupted staging retain the old app and profile', async (t) => {
  for (const options of [
    { running: true },
    { staleUpdater: true, updaterStopFailure: true },
    { elevated: true },
    { wrongTarget: true },
    { badTag: true },
    { offRepoRedirect: true },
    { badUpdateSource: true },
    { legacyUpdateSource: true },
    { wrongPin: true },
    { corruptDisk: true },
    { badSignature: true },
    { missingCertificate: true },
    { wrongSource: true },
    { copyFailure: true },
    { swapFailure: true },
    { targetChanged: true },
    { currentVersion: '0.10.0' },
    { currentVersion: '0.2.0', releaseVersion: '0.2.0-beta.2' },
    { currentVersion: '0.2.0-beta.10', releaseVersion: '0.2.0-beta.2' },
  ])
    await t.test(JSON.stringify(options), async () => {
      const state = await fixture(options);
      try {
        const result = state.run();
        assert.equal(result.status, 1, result.stdout);
        if (options.badTag) assert.match(result.stderr, /release tag is invalid/);
        if (options.badUpdateSource || options.legacyUpdateSource)
          assert.match(result.stderr, /names an update service Mute does not have/);
        // The signature check is the reason this installer may install anything at all. These two
        // Assertions keep it from degrading into "no check" while the pin still belongs to upstream.
        if (options.badSignature) assert.match(result.stderr, /signature is invalid/);
        if (options.missingCertificate)
          assert.match(result.stderr, /signing certificate is missing/);
        if (options.wrongPin) assert.match(result.stderr, /signing identity does not match/);
        assert.equal(await readFile(join(state.target, 'previous'), 'utf8'), 'previous app');
        assert.equal(
          await readFile(state.profile, 'utf8'),
          'keep synthetic keys and conversations',
        );
        assert.deepEqual(await state.launches(), []);
        assert.deepEqual(await readdir(dirname(state.target)), [basename(state.target)]);
      } finally {
        await state.close();
      }
    });
});

test('CLI-INSTALL: launch failure keeps the previous Mac app, verified new app and profile', async () => {
  const state = await fixture({ launchFailure: true });
  try {
    const result = state.run();
    assert.equal(result.status, 1);
    assert.match(result.stderr, /installed.*could not open/);
    assert.deepEqual(await state.launches(), [{ args: [state.target], source }]);
    assert.equal(await readFile(state.profile, 'utf8'), 'keep synthetic keys and conversations');
    const backup = (await readdir(dirname(state.target))).find((name) =>
      name.startsWith('.nod-install.'),
    );
    assert.ok(backup);
    assert.equal(
      await readFile(join(dirname(state.target), backup, 'Previous.app/previous'), 'utf8'),
      'previous app',
    );
    assert.match(result.stderr, /previous Mute app is preserved/);
  } finally {
    await state.close();
  }
});

test('CLI-INSTALL: a symbolic-link destination is rejected without touching its target', async () => {
  const state = await fixture({ symlink: true });
  try {
    const result = state.run();
    assert.equal(result.status, 1);
    assert.match(result.stderr, /destination must not be a symbolic link/);
    assert.deepEqual(await state.launches(), []);
    assert.equal(
      await readFile(join(state.app, 'Contents/MacOS/nod'), 'utf8'),
      'synthetic executable',
    );
    assert.equal(await readFile(state.profile, 'utf8'), 'keep synthetic keys and conversations');
  } finally {
    await state.close();
  }
});

test('CLI-INSTALL: Intel metadata, installer and executable use the same architecture', async () => {
  const f = await fixture({ intel: true });
  try {
    const result = f.run();
    assert.equal(result.status, 0, result.stderr);
    assert.equal(await readFile(f.profile, 'utf8'), 'keep synthetic keys and conversations');
    assert.deepEqual(await f.launches(), [{ args: [f.target], source }]);
    assert.equal(
      JSON.parse(await readFile(join(f.target, 'Contents/Info.plist'))).CFBundleShortVersionString,
      '0.2.0',
    );
  } finally {
    await f.close();
  }
  const rejected = await fixture({ intel: true, wrongArchitecture: true });
  try {
    const result = rejected.run();
    assert.notEqual(result.status, 0);
    assert.match(result.stderr, /architecture does not match/);
    assert.equal(await readFile(join(rejected.target, 'previous'), 'utf8'), 'previous app');
    assert.equal(await readFile(rejected.profile, 'utf8'), 'keep synthetic keys and conversations');
  } finally {
    await rejected.close();
  }
});

const powershellCommands = process.platform === 'win32' ? ['pwsh', 'powershell.exe'] : ['pwsh'];
const powershell = powershellCommands.every(
  (command) => spawnSync(command, ['-NoProfile', '-Command', 'exit 0']).status === 0,
);
if (process.platform === 'win32' && !powershell) {
  throw new Error(
    'Windows PowerShell 5.1 and PowerShell 7 are required to test the Windows installer.',
  );
}

async function windowsInstall(options = {}) {
  const directory = await mkdtemp(join(tmpdir(), 'mute-windows-install-'));
  const temporary = join(directory, 'tmp');
  const localAppData = join(directory, 'Local App Data');
  const target = join(localAppData, options.existing ? 'Custom Nod' : 'Programs/nod');
  await mkdir(temporary);
  if (options.currentVersion) {
    const packagePath = join(target, 'resources/app/package.json');
    await mkdir(dirname(packagePath), { recursive: true });
    await writeFile(
      packagePath,
      JSON.stringify({ name: 'nod-desktop', version: options.currentVersion }),
    );
  }
  const bytes = {
    installer: Buffer.from('synthetic Windows installer'),
    runtime: Buffer.from('synthetic Windows runtime pack'),
  };
  const tag = 'mute-v0.2.0';
  const url = (name) => `${githubReleases}/download/${tag}/${name}`;
  const entry = (name, value) => ({
    file: name,
    bytes: value.length,
    sha256: sha256(value),
  });
  const alias = `${githubReleases}/latest/download/release-win32-x64.json`;
  const redirect = options.offRepoRedirect
    ? 'https://attacker.invalid/releases/download/mute-v0.2.0/release-win32-x64.json'
    : options.badTag
      ? `${githubReleases}/download/other-v0.2.0/release-win32-x64.json`
      : url('release-win32-x64.json');
  const signerBytes = [...Buffer.from('synthetic publisher certificate')];
  const signerSha256 = sha256(Buffer.from('synthetic publisher certificate'));
  const manifest = {
    version: options.wrongManifestVersion ? '0.3.0' : '0.2.0',
    platform: 'win32-x64',
    source,
    // Every published release is unsigned, so the default fixture is one.
    // The signed path is asked for explicitly, and its pin is the hash of the mock certificate bytes.
    signing:
      options.badSignature || options.signed
        ? { mode: 'artifact-signing', certificateSha256: signerSha256 }
        : { mode: 'unsigned' },
    ...(options.legacyUpdateSource || options.badUpdateSource
      ? {
          updateSourceUrl: options.badUpdateSource ? 'https://attacker.invalid' : anyUpdateSource,
        }
      : {}),
    installer: entry('mute-Setup-x64.exe', bytes.installer),
    runtime: entry('mute-Runtime-win32-x64.tar.gz', bytes.runtime),
    ...options.manifest,
  };
  const served = { installer: options.installer || bytes.installer, runtime: bytes.runtime };
  const log = join(directory, 'log');
  const fixture = join(directory, 'fixture.json');
  await writeFile(log, '');
  await writeFile(
    fixture,
    JSON.stringify({
      build: options.build || '26100',
      architecture: options.architecture ?? 9,
      running: Boolean(options.running),
      elevated: Boolean(options.elevated),
      existing: Boolean(options.existing),
      missingApp: Boolean(options.missingApp),
      wrongVersion: Boolean(options.wrongVersion),
      wrongTarget: Boolean(options.wrongTarget),
      launchFailure: Boolean(options.launchFailure),
      badSignature: Boolean(options.badSignature),
      signerBytes,
      lookupFailure: Boolean(options.lookupFailure),
      ps7Redirect: Boolean(options.ps7Redirect && options.powershell !== 'powershell.exe'),
      arrayRedirect: Boolean(options.arrayRedirect),
      legacyUpdateSource: options.legacyUpdateSource ? anyUpdateSource : null,
      source,
      target,
      exitCode: options.exitCode || 0,
      redirects: { [alias]: redirect },
      files: {
        [url('mute-Setup-x64.exe')]: served.installer.toString('base64'),
        [url('mute-Runtime-win32-x64.tar.gz')]: served.runtime.toString('base64'),
        [url('release-win32-x64.json')]: Buffer.from(JSON.stringify(manifest)).toString('base64'),
      },
    }),
  );
  const mocks = String.raw`
$ErrorActionPreference = 'Stop'
$PSDefaultParameterValues['Add-Content:Encoding'] = 'utf8'
$fixture = Get-Content -Encoding utf8 -Raw $env:MUTE_FIXTURE | ConvertFrom-Json
function Get-CimInstance { param($ClassName, $Property)
  if ($ClassName -eq 'Win32_Processor' -and $Property -eq 'Architecture') { [pscustomobject]@{ Architecture = $fixture.architecture } } }
function Get-ItemProperty { param($Path, $ErrorAction)
  if ($Path -like 'HKLM:*') { [pscustomobject]@{ CurrentBuildNumber = $fixture.build } }
  elseif ($fixture.existing -or $script:installed) { [pscustomobject]@{ InstallDir = $(if ($script:installed -and $fixture.wrongTarget) { Join-Path $fixture.target 'other' } else { $fixture.target }) } } }
function Get-Process { param($Name, $ErrorAction) if ($fixture.running) { [pscustomobject]@{ Name = $Name } } }
function Invoke-WebRequest { [CmdletBinding()] param($Uri, $OutFile, [switch]$UseBasicParsing, $MaximumRedirection)
  Add-Content $env:MUTE_LOG "download $Uri"
  if ($MaximumRedirection -eq 0) {
    if ($fixture.lookupFailure) {
      $PSCmdlet.WriteError([System.Management.Automation.ErrorRecord]::new([System.Net.WebException]::new('Synthetic connection failure.'), 'WebCmdletWebResponseException', [System.Management.Automation.ErrorCategory]::InvalidOperation, $null))
      return
    }
    if ($fixture.ps7Redirect) {
      $response = [System.Net.Http.HttpResponseMessage]::new([System.Net.HttpStatusCode]::Found)
      $response.Headers.Location = [Uri]$fixture.redirects.$Uri
      throw [Microsoft.PowerShell.Commands.HttpResponseException]::new('Synthetic redirect', $response)
    }
    if ($fixture.arrayRedirect) { [pscustomobject]@{ StatusCode = 302; Headers = @{ Location = [string[]]@($fixture.redirects.$Uri) } } }
    else { [pscustomobject]@{ StatusCode = 302; Headers = @{ Location = $fixture.redirects.$Uri } } }
    $PSCmdlet.WriteError([System.Management.Automation.ErrorRecord]::new([System.InvalidOperationException]::new('Maximum redirection count exceeded.'), 'MaximumRedirectExceeded', [System.Management.Automation.ErrorCategory]::InvalidOperation, $null))
    return
  }
  $value = [Convert]::FromBase64String($fixture.files.$Uri)
  if ($OutFile) { [IO.File]::WriteAllBytes($OutFile, $value) } else { [pscustomobject]@{ RawContentStream = [IO.MemoryStream]::new($value) } } }
function Get-AuthenticodeSignature { param($LiteralPath)
  Add-Content $env:MUTE_LOG "signature $LiteralPath"
  $certificate = [pscustomobject]@{ RawData = [byte[]]$fixture.signerBytes; EnhancedKeyUsageList = @([pscustomobject]@{ ObjectId = '1.3.6.1.4.1.311.97.516399124.569093350.771684794.174905458' }) }
  $certificate | Add-Member -MemberType ScriptMethod -Name GetNameInfo -Value { param($kind, $issuer) 'n8n GmbH' }
  [pscustomobject]@{ Status = $(if ($fixture.badSignature) { 'NotSigned' } else { 'Valid' }); SignerCertificate = $certificate; TimeStamperCertificate = [pscustomobject]@{} } }
function Start-Process { param($FilePath, $ArgumentList, $WorkingDirectory, [switch]$Wait, [switch]$PassThru)
  if ((Split-Path -Leaf $FilePath) -eq 'nod.exe') {
    if (-not $script:installed -or $Wait -or $PassThru) { throw 'Invalid launch ordering or arguments' }
    if ([IO.Directory]::GetDirectories($env:TEMP).Count -ne 0) { throw 'Staged files remain at launch' }
    Add-Content $env:MUTE_LOG "launch $FilePath working=$WorkingDirectory"
    if ($fixture.launchFailure) { throw 'Synthetic launch failure' }
    return
  }
  if (-not $Wait -or -not $PassThru) { throw 'Installer must finish before launch' }
  $runtime = Join-Path (Split-Path $FilePath) 'mute-Runtime-win32-x64.tar.gz'
  Add-Content $env:MUTE_LOG "install $ArgumentList runtime=$([IO.File]::Exists($runtime))"
  if ($fixture.exitCode -eq 0) {
    $script:installed = $true
    $package = Join-Path $fixture.target 'resources/app'
    New-Item -ItemType Directory -Path $package -Force | Out-Null
    $build = @{ source = $fixture.source }
    if ($fixture.legacyUpdateSource) { $build.updateSourceUrl = $fixture.legacyUpdateSource }
    @{ name = 'nod-desktop'; version = $(if ($fixture.wrongVersion) { '0.1.0' } else { '0.2.0' }); muteBuild = $build } | ConvertTo-Json -Depth 5 | Set-Content (Join-Path $package 'package.json')
    if (-not $fixture.missingApp) { Set-Content (Join-Path $fixture.target 'nod.exe') 'synthetic installed app' }
  }
  [pscustomobject]@{ ExitCode = $fixture.exitCode } }
`;
  const script = join(directory, 'install.ps1');
  const runner = join(directory, 'runner.ps1');
  const elevated =
    '[Security.Principal.WindowsPrincipal]::new([Security.Principal.WindowsIdentity]::GetCurrent()).IsInRole([Security.Principal.WindowsBuiltInRole]::Administrator)';
  const scriptSource = new Function(installNodes()[4].parameters.jsCode)()[0].json.body;
  assert.equal(scriptSource.split(elevated).length, 2);
  await writeFile(script, scriptSource.replace(elevated, '$fixture.elevated'));
  await writeFile(runner, `${mocks}\nInvoke-Expression (Get-Content -Raw $env:MUTE_SCRIPT)\n`);
  const command = options.powershell || 'pwsh';
  const result = spawnSync(command, ['-NoProfile', '-NonInteractive', '-File', runner], {
    encoding: 'utf8',
    env: {
      ...Object.fromEntries(
        Object.entries(process.env).filter(([name]) => name.toLowerCase() !== 'psmodulepath'),
      ),
      MUTE_FIXTURE: fixture,
      MUTE_LOG: log,
      MUTE_SCRIPT: script,
      LOCALAPPDATA: localAppData,
      TMPDIR: temporary,
      TMP: temporary,
      TEMP: temporary,
      NO_COLOR: '1',
    },
    timeout: 60_000,
  });
  const calls = (await readFile(log, 'utf8')).trim().split(/\r?\n/).filter(Boolean);
  const staged = await readdir(temporary);
  await rm(directory, { recursive: true, force: true });
  return { result, calls, staged, target, output: result.stdout + result.stderr };
}

test(
  'CLI-INSTALL: the Windows script installs verified files silently and leaves nothing staged',
  { skip: !powershell && 'pwsh is unavailable' },
  async () => {
    for (const options of [
      {},
      { existing: true },
      { ps7Redirect: true },
      { arrayRedirect: true },
      { manifest: { signing: { mode: 'unsigned' } } },
      { signed: true },
    ].flatMap((options) => powershellCommands.map((powershell) => ({ ...options, powershell })))) {
      const installed = await windowsInstall(options);
      assert.equal(installed.result.status, 0, installed.output);
      assert.deepEqual(
        installed.calls.filter((call) => call.startsWith('install')),
        [`install /S${options.existing ? ` /D=${installed.target}` : ''} runtime=True`],
      );
      assert.deepEqual(
        installed.calls.filter((call) => call.startsWith('launch')),
        [`launch ${join(installed.target, 'nod.exe')} working=${installed.target}`],
      );
      assert.deepEqual(installed.staged, []);
    }
  },
);

test(
  'CLI-INSTALL: an unsigned Windows release installs after saying Windows will warn',
  { skip: !powershell && 'pwsh is unavailable' },
  async () => {
    for (const powershell of powershellCommands) {
      const installed = await windowsInstall({
        manifest: { signing: { mode: 'unsigned' } },
        powershell,
      });
      assert.equal(installed.result.status, 0, installed.output);
      assert.match(installed.output, /This Mute build is unsigned/);
      assert.match(installed.output, /Windows protected your PC/);
      assert.equal(
        installed.calls.filter((call) => call.startsWith('install')).length,
        1,
        installed.output,
      );
      assert.deepEqual(installed.staged, []);
    }
  },
);

test(
  'CLI-INSTALL: the Windows script rejects a release whose metadata carries an update source',
  { skip: !powershell && 'pwsh is unavailable' },
  async () => {
    // This is a rejection case, not a gap. install.ps1 refuses a release manifest that carries a
    // Top-level updateSourceUrl, because that field belongs to the old update feed and never to a
    // Published release; the fixture used to seed one and expect an install, which the installer is
    // Designed not to do. What is asserted here is the refusal.
    for (const powershell of powershellCommands) {
      const rejected = await windowsInstall({ legacyUpdateSource: true, powershell });
      assert.notEqual(rejected.result.status, 0, rejected.output);
      assert.match(rejected.output, /The Mute release files do not match their metadata\./);
      assert(!rejected.calls.some((call) => /^(install|launch)/.test(call)));
      assert.deepEqual(rejected.staged, []);
    }
  },
);

test(
  'CLI-INSTALL: the Windows script rejects Arm before requesting an x64 release',
  { skip: !powershell && 'pwsh is unavailable' },
  async () => {
    for (const powershell of powershellCommands) {
      const rejected = await windowsInstall({ architecture: 12, powershell });
      assert.notEqual(rejected.result.status, 0, rejected.output);
      assert.match(rejected.output, /Windows 11.*x64/);
      assert.deepEqual(rejected.calls, []);
      assert.deepEqual(rejected.staged, []);
    }
  },
);

test(
  'CLI-INSTALL: the Windows script stops before installing on any mismatch or open app',
  { skip: !powershell && 'pwsh is unavailable' },
  async () => {
    for (const options of [
      { installer: Buffer.from('tampered Windows installer!') },
      { badTag: true },
      { lookupFailure: true },
      { offRepoRedirect: true },
      { offRepoRedirect: true, ps7Redirect: true },
      { badUpdateSource: true },
      { badSignature: true },
      { manifest: { signing: { mode: 'self-signed' } } },
      { manifest: { signing: { mode: 'artifact-signing' }, installer: undefined } },
      { currentVersion: '0.3.0' },
      { existing: true, currentVersion: '0.3.0' },
      { manifest: { version: '0.3.0' } },
      {
        manifest: {
          runtime: { file: 'mute-Runtime-win32-x64.tar.gz', bytes: 1, sha256: 'b'.repeat(64) },
        },
      },
      { running: true },
      { elevated: true },
      { build: '19045' },
    ].flatMap((options) => powershellCommands.map((powershell) => ({ ...options, powershell })))) {
      const rejected = await windowsInstall(options);
      if (options.lookupFailure)
        assert.match(rejected.output, /The latest Mute release is unavailable/);
      assert(!rejected.calls.some((call) => /^(install|launch)/.test(call)));
      assert.deepEqual(rejected.staged, []);
    }
    const failed = await windowsInstall({ exitCode: 2 });
    assert.match(failed.output, /installer did not finish/);
    assert(!failed.calls.some((call) => call.startsWith('launch')));
    assert.deepEqual(failed.staged, []);
  },
);

test(
  'CLI-INSTALL: Windows refuses to launch incomplete or unexpected installed targets',
  { skip: !powershell && 'pwsh is unavailable' },
  async () => {
    for (const options of [
      { missingApp: true },
      { wrongVersion: true },
      { wrongTarget: true },
    ].flatMap((options) => powershellCommands.map((powershell) => ({ ...options, powershell })))) {
      const rejected = await windowsInstall(options);
      assert.match(rejected.output, /installed app|installation destination/);
      assert(!rejected.calls.some((call) => call.startsWith('launch')));
      assert.deepEqual(rejected.staged, []);
    }
    const failed = await windowsInstall({ launchFailure: true });
    assert.match(failed.output, /installed.*could not open/);
    assert.equal(failed.calls.filter((call) => call.startsWith('launch')).length, 1);
    assert.deepEqual(failed.staged, []);
  },
);

test('the install definition carries Mute workflow and webhook names', () => {
  const paths = installNodes()
    .filter((node) => node.type === 'n8n-nodes-base.webhook')
    .map((node) => node.parameters.path);
  assert.deepEqual(paths, ['mute/install', 'mute/install-windows']);
  assert.ok(installWorkflowCode().includes("workflow('mute-install','Mute Install')"));
});
