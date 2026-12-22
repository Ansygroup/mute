#!/usr/bin/env node
// Guards the right-to-left layout: the stylesheets listed below are written with logical
// Properties, so the shell mirrors from the `dir` attribute alone. A physical left/right
// Declaration that creeps back in is invisible in English and wrong in Arabic, which is the
// Kind of break nobody catches by eye. Usage: node scripts/check-rtl.mjs [--json]
//
// A line that must stay physical says why: end it with /* rtl-exempt: <reason> */.
//
// The second half of the guard is copy: an English string that starts or ends with punctuation
// Carries a neutral character at the edge of a right-to-left line, so it jumps to the other edge
// ("Message Mute…" reads "…Message Mute"). Such a string carries its own direction, through
// <bdi dir="ltr"> or dir="ltr" on its element.
import { readFileSync } from 'node:fs';

const json = process.argv.includes('--json');

// Phase one: the shell and the settings page. Later phases add their files here.
const FILES = [
  'src/web/styles.css',
  'src/web/pages/chat.css',
  'src/web/components/composer.css',
  'src/web/components/sidebar-unread.css',
  'src/web/components/message-actions.css',
  'src/web/components/account-settings.css',
];

const RULES = [
  {
    id: 'physical-inline-property',
    test: /^\s*(margin|padding|border)-(left|right)(-[a-z]+)?\s*:/,
    fix: 'use margin-inline-start/end, padding-inline-start/end or border-inline-start/end',
  },
  {
    id: 'physical-inset',
    test: /^\s*(left|right)\s*:\s*([^;]+);/,
    value: (match) => match[2].trim(),
    bad: (value) => value !== '50%',
    fix: 'use inset-inline-start/end (a centred element keeps left: 50%)',
  },
  {
    id: 'physical-text-align',
    test: /^\s*text-align\s*:\s*(left|right)\b/,
    fix: 'use text-align: start/end',
  },
  {
    id: 'physical-float',
    test: /^\s*float\s*:\s*(left|right)\b/,
    fix: 'use float: inline-start/end',
  },
  {
    id: 'physical-corner-radius',
    test: /^\s*border-(top|bottom)-(left|right)-radius\s*:/,
    fix: 'use border-start-start-radius, border-start-end-radius and friends',
  },
  {
    // Only a four value shorthand can set a right and a left side that differ. Values built
    // From calc() or var() are skipped rather than mis-split.
    id: 'asymmetric-shorthand',
    test: /^\s*(margin|padding|inset)\s*:\s*([^;]+);/,
    value: (match) => match[2].trim(),
    bad: (value) => {
      if (value.includes('(')) return false;
      const parts = value.split(/\s+/);
      return parts.length === 4 && parts[1] !== parts[3];
    },
    fix: 'a four value shorthand sets right and left separately; use padding-block/inline or margin-block/inline',
  },
];

const findings = [];
for (const file of FILES) {
  const lines = readFileSync(file, 'utf8').split('\n');
  lines.forEach((line, index) => {
    if (/\/\*\s*rtl-exempt:/.test(line)) return;
    for (const rule of RULES) {
      const match = rule.test.exec(line);
      if (!match) continue;
      if (rule.bad && !rule.bad(rule.value(match))) continue;
      findings.push({ file, line: index + 1, rule: rule.id, fix: rule.fix, text: line.trim() });
    }
  });
}

// Copy in the shell: files whose rendered strings the guard reads.
const COPY_FILES = [
  'index.html',
  'src/web/components/composer.tsx',
  'src/web/components/sidebar.tsx',
  'src/web/components/settings-preferences.tsx',
  'src/web/pages/chat.tsx',
];
// The line already gives the string a direction, or the string is not inline copy.
const copyExempt =
  /<bdi|dir="ltr"|sr-only|aria-|title=|placeholder=|data-placeholder=|rtl-exempt|^\s*(\/\/|\*|\{?\/\*)/;

for (const file of COPY_FILES) {
  const lines = readFileSync(file, 'utf8').split('\n');
  lines.forEach((line, index) => {
    // A quoted literal or a JSX text node that carries the ellipsis. A spread (`...`) is code,
    // Not copy, and is left alone.
    const copy = /(['"`])[^'"`]*…[^'"`]*\1|>[^<>{}]*…/.test(line);
    if (!copy) return;
    // An exemption may sit on the line itself or on the line above it, so the marker can be a
    // Comment of its own where the linter refuses one inline with code.
    if (copyExempt.test(line) || /rtl-exempt/i.test(lines[index - 1] ?? '')) return;
    findings.push({
      file,
      line: index + 1,
      rule: 'punctuation-at-edge',
      fix: 'wrap the string in <bdi dir="ltr"> or put dir="ltr" on its element',
      text: line.trim(),
    });
  });
}

// The mark and the wordmark are artwork: nothing may flip them.
for (const file of FILES) {
  const text = readFileSync(file, 'utf8');
  const brand = /\[dir='rtl'\][^{]*brand[^{]*\{[^}]*scaleX\(\s*-1\s*\)/.test(text);
  if (brand)
    findings.push({
      file,
      line: 0,
      rule: 'mirrored-brand',
      fix: 'the mark and wordmark never mirror',
    });
}

if (json) {
  console.log(JSON.stringify({ files: FILES.length + COPY_FILES.length, findings }, null, 2));
} else if (findings.length) {
  console.error(`check-rtl: ${findings.length} declaration(s) break the right-to-left layout`);
  for (const finding of findings) {
    console.error(`  ${finding.file}:${finding.line}  ${finding.rule}  ${finding.fix}`);
    console.error(`    ${finding.text}`);
  }
} else {
  console.log(
    `check-rtl: ${FILES.length} stylesheets are logical and ${COPY_FILES.length} copy files carry their direction`,
  );
}
process.exit(findings.length ? 1 : 0);
