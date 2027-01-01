// Downloads the pinned Lightpanda binary for the browser image.
//
// Lightpanda is the engine a session runs on when nobody is watching its page: it executes
// JavaScript and speaks CDP, and it draws nothing, so it costs a fraction of Chromium's memory.
// The release is pinned by version and checked by hash, the same way the desktop runtime pins what
// it downloads, so a changed or truncated binary fails the image build instead of shipping.
import { createHash } from 'node:crypto';
import { chmod, writeFile } from 'node:fs/promises';

const version = process.env.LIGHTPANDA_VERSION?.trim() || '1.0.11';
// Measured 2026-12-31 from the 1.0.11 release assets on github.com/lightpanda-io/browser.
const releases = {
  x64: {
    asset: 'lightpanda-x86_64-linux',
    sha256: '8734662871929c56651670a4ce382d5a08e8aa701db5cff333fff8296a1ec120',
  },
  arm64: {
    asset: 'lightpanda-aarch64-linux',
    sha256: '8b0f4797f8a9f90bcfa8e76b7bf05603395df282cd9fd171df0d522a792de43e',
  },
};
const release = releases[process.arch];
if (!release) throw new Error(`There is no Lightpanda build for ${process.arch}.`);
const url = `https://github.com/lightpanda-io/browser/releases/download/${version}/${release.asset}`;
const response = await fetch(url, { redirect: 'follow' });
if (!response.ok) throw new Error(`The Lightpanda download answered ${response.status}.`);
const bytes = Buffer.from(await response.arrayBuffer());
const actual = createHash('sha256').update(bytes).digest('hex');
if (actual !== release.sha256)
  throw new Error(
    `Lightpanda ${version} ${release.asset} hashed ${actual}, not ${release.sha256}.`,
  );
const target = process.argv[2] || '/out/lightpanda';
await writeFile(target, bytes);
await chmod(target, 0o555);
console.log(`Lightpanda ${version} ${release.asset}: ${bytes.length} bytes.`);
