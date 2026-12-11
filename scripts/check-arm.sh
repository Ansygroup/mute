#!/bin/sh
# The first hour on an ARM machine, in order.
#
# Mute's ARM support was audited from the code and the lockfile, not run on an ARM machine. This is
# The script that turns that audit into answers on the first ARM box someone gets: it runs the real
# Browser test, checks the workspace tools the commands call, and checks whisper, each with its own
# Pass or fail line, and stops at the first failure it cannot explain.
#
# Run it from the repository root on the ARM machine: sh scripts/check-arm.sh

set -u

failures=0
pass() { printf 'PASS  %s\n' "$1"; }
fail() { failures=$((failures + 1)); printf 'FAIL  %s\n' "$1"; }
note() { printf 'NOTE  %s\n' "$1"; }

printf '== machine\n'
machine=$(uname -m)
case "$machine" in
  aarch64 | arm64) pass "architecture is $machine" ;;
  *)
    note "architecture is $machine, not ARM: this run tells you the checks work, not that ARM does"
    ;;
esac
node_bin=${NODE_BIN:-node}
if "$node_bin" -e 'const [major, minor] = process.versions.node.split(".").map(Number); process.exit(major > 24 || (major === 24 && minor >= 21) ? 0 : 1)'; then
  pass "node $("$node_bin" -v) is 24.21 or newer"
else
  fail "node is $("$node_bin" -v 2>/dev/null || echo missing); 24.21 or newer is required"
fi

printf '\n== the browser, driven for real\n'
if [ -z "${NOD_TEST_BROWSER_EXECUTABLE:-}" ]; then
  for candidate in /usr/bin/google-chrome /usr/bin/google-chrome-stable /usr/bin/chromium /usr/bin/chromium-browser; do
    if [ -x "$candidate" ]; then
      NOD_TEST_BROWSER_EXECUTABLE=$candidate
      break
    fi
  done
  export NOD_TEST_BROWSER_EXECUTABLE
fi
if [ -z "${NOD_TEST_BROWSER_EXECUTABLE:-}" ]; then
  fail 'no Chrome or Chromium found; install chromium before anything else'
else
  note "using $NOD_TEST_BROWSER_EXECUTABLE"
  if ./node_modules/.bin/tsx --test --test-timeout=120000 tests/browser-local-live.test.ts; then
    pass 'the bridge this container starts drove a page and read it back'
  else
    fail 'the local browser test failed: read its message, it names the bridge, the socket and the exit code'
  fi
fi

printf '\n== the tools the workspace commands call\n'
for tool in python3 soffice tesseract pdftotext qpdf gs ffmpeg sqlite3 jq zip unzip git rg; do
  if command -v "$tool" >/dev/null 2>&1; then
    pass "$tool is on PATH"
  else
    fail "$tool is missing; the command that needs it will fail, and nod-ready reports it the same way"
  fi
done
if command -v python3 >/dev/null 2>&1; then
  for module in pypdf pdfplumber openpyxl docx pptx PIL bs4; do
    if python3 -c "import $module" >/dev/null 2>&1; then
      pass "python module $module imports"
    else
      fail "python module $module does not import; documents that need it will fail"
    fi
  done
fi

printf '\n== whisper, for video captions\n'
whisper=${NOD_WHISPER_CPP_BIN:-/usr/local/bin/whisper-cli}
if [ -x "$whisper" ]; then
  pass "whisper-cli is at $whisper"
  if [ -n "${NOD_WHISPER_MODEL:-}" ] && [ -f "${NOD_WHISPER_MODEL:-}" ]; then
    pass "the whisper model is at $NOD_WHISPER_MODEL"
  else
    fail 'NOD_WHISPER_MODEL is not set to an existing file; captions cannot run'
  fi
else
  fail "no whisper-cli at $whisper; build it with Dockerfile.workspace's whisper stage or set NOD_WHISPER_CPP_BIN"
fi

printf '\n'
if [ "$failures" -eq 0 ]; then
  printf 'every check passed\n'
  exit 0
fi
printf '%d check(s) failed\n' "$failures"
exit 1
