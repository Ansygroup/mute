import { existsSync } from 'node:fs';

// The native browser tests used to skip unless someone set two variables by hand, so CI skipped
// Them all. Import this first in a test file: on Linux, when a Chrome or Chromium is installed
// (GitHub's ubuntu runners have one) and the variables are unset, they are set here. Setting a
// Variable yourself, including to anything but "true" for the second, still wins.
const candidates = [
  '/usr/bin/google-chrome',
  '/usr/bin/google-chrome-stable',
  '/usr/bin/chromium',
  '/usr/bin/chromium-browser',
];

if (process.platform === 'linux' && !process.env.MUTE_TEST_BROWSER_EXECUTABLE) {
  const found = candidates.find((path) => existsSync(path));
  if (found) {
    process.env.MUTE_TEST_BROWSER_EXECUTABLE = found;
    process.env.MUTE_TEST_NATIVE_DOWNLOAD ??= 'true';
  }
}
