import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';

const read = (path: string) => readFileSync(new URL(`../${path}`, import.meta.url), 'utf8');

function tokens(css: string, selector: string) {
  const block = css.split(selector)[1]?.split('}')[0] ?? '';
  const vars = new Map<string, string>();
  for (const match of block.matchAll(/(--[\w-]+):\s*([^;]+);/g))
    vars.set(match[1], match[2].trim());
  return vars;
}

function resolve(vars: Map<string, string>, name: string, seen = new Set<string>()): string {
  const value = vars.get(name);
  assert.ok(value, `missing token ${name}`);
  const ref = value.match(/^var\((--[\w-]+)\)$/);
  if (!ref) return value;
  assert.ok(!seen.has(name), `token cycle at ${name}`);
  seen.add(name);
  return resolve(vars, ref[1], seen);
}

function luminance(hex: string) {
  const clean = hex.replace('#', '');
  const full = clean.length === 3 ? [...clean].map((c) => c + c).join('') : clean;
  const [r, g, b] = [0, 2, 4].map((i) => parseInt(full.slice(i, i + 2), 16) / 255);
  const linear = (c: number) => (c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4);
  return 0.2126 * linear(r) + 0.7152 * linear(g) + 0.0722 * linear(b);
}

function contrast(a: string, b: string) {
  const [hi, lo] = [luminance(a), luminance(b)].sort((x, y) => y - x);
  return (hi + 0.05) / (lo + 0.05);
}

// Every sentence-text role on every surface it is read on, both themes.
// WCAG 2.2 AA normal text: >= 4.5:1. Large/UI-only marks are not listed.
const pairs: Array<[string, string]> = [
  ['--foreground', '--background'],
  ['--foreground', '--surface'],
  ['--text-secondary', '--background'],
  ['--text-secondary', '--surface'],
  ['--muted-foreground', '--background'],
  ['--muted-foreground', '--surface'],
  ['--placeholder', '--input-background'],
  ['--link', '--background'],
  ['--link', '--surface'],
  ['--primary-foreground', '--primary'],
  ['--chat-sent-foreground', '--chat-sent'],
  ['--disabled-foreground', '--disabled-surface'],
  ['--success', '--surface'],
  ['--success', '--success-soft'],
  ['--error', '--error-soft'],
  ['--warning', '--warning-soft'],
  ['--info', '--info-soft'],
];

test('theme text tokens meet WCAG AA in light and dark', () => {
  const css = read('src/web/theme.css');
  const light = tokens(css, ':root {');
  const dark = new Map([...light, ...tokens(css, ":root[data-theme='dark'] {")]);
  for (const [name, vars] of [
    ['light', light],
    ['dark', dark],
  ] as const) {
    for (const [fg, bg] of pairs) {
      const ratio = contrast(resolve(vars, fg), resolve(vars, bg));
      assert.ok(ratio >= 4.5, `${name} ${fg} on ${bg} is ${ratio.toFixed(2)}:1, below AA 4.5:1`);
    }
  }
});

test('first run fills its shell region instead of the viewport', () => {
  const onboarding = read('src/web/pages/onboarding/onboarding.css');
  assert.ok(!/height:\s*100dvh/.test(onboarding), '.ob must not claim the whole viewport height');
  assert.match(onboarding, /\.ob-footer \{[^}]*position: sticky;/s);
  assert.ok(!/\.ob-footer \{[^}]*position: fixed;/s.test(onboarding));
  const welcome = read('src/web/pages/onboarding/steps/welcome.css');
  assert.match(welcome, /grid-template-rows: minmax\(0, 1fr\)/);
});

test('disabled buttons are neutral, not washed-out accent', () => {
  const button = read('src/web/components/shadcn/button.tsx');
  assert.ok(button.includes('disabled:bg-[var(--disabled-surface)]'));
  assert.ok(!button.includes('disabled:opacity-[0.45]'));
});
