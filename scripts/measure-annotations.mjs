#!/usr/bin/env node
// Turns a measure numbers file into the annotations a reader of the run page needs.
//
// The check that exists to catch a regression used to say "peak_within passed its ceiling in
// this measurement" and nothing else. Both numbers it compared were in the file it was reading,
// and the reader of the run page got neither: the artifact that holds them needs a token, the
// run page does not, and the person who would act on a regression could not tell whether it was
// over by 2% or by 80%.
//
// Usage: node scripts/measure-annotations.mjs measure/numbers-production.json [more files]
// Prints one workflow command per check that did not pass, and exits 1 when a ceiling was
// passed, so the caller can mark the step failed without deciding what the numbers mean.

/** Every check is one measured value against one ceiling, in one unit. */
export const checks = [
  {
    key: 'ready_within',
    label: 'boot to ready',
    measured: 'boot_to_ready_ms',
    ceiling: 'ready_ms_max',
    unit: 'ms',
  },
  {
    key: 'idle_within',
    label: 'idle RSS after 5 min',
    measured: 'idle_rss_kb_after_5min',
    ceiling: 'idle_rss_kb_max',
    unit: 'KB',
  },
  {
    key: 'peak_within',
    label: 'task peak RAM',
    measured: 'task_peak_rss_kb',
    ceiling: 'peak_rss_kb_max',
    unit: 'KB',
  },
  // The two boot checks have no `_within` key: run.sh compares them directly, and a production
  // Server that opens one file watcher makes the row's verdict fail with no annotation at all.
  {
    key: null,
    label: 'file watchers at boot',
    measured: 'fs_event_at_boot',
    ceiling: 'fs_event_max',
    unit: 'watchers',
  },
  {
    key: null,
    label: 'libuv handles at boot',
    measured: 'libuv_handles_at_boot',
    ceiling: 'libuv_handles_max',
    unit: 'handles',
  },
];

function number(value) {
  return typeof value === 'number' && Number.isFinite(value) ? value : null;
}

function withUnit(value, unit) {
  return `${value.toLocaleString('en-US')} ${unit}`;
}

/**
 * One line per check that did not pass, naming the value, the ceiling it was compared against
 * and the unit both are in. A check with no measured value says so rather than reading as a pass.
 */
export function annotations(numbers, mode) {
  const baseline = numbers?.baseline ?? {};
  const lines = [];
  for (const check of checks) {
    const measured = number(numbers?.[check.measured]);
    const ceiling = number(baseline[check.ceiling]);
    const within = check.key === null ? null : baseline[check.key];
    // run.sh records why a check could not run as a word, and a word is not a pass: it carries
    // the reason (unmeasured-quota, unmeasured-no-key) that the row's Verdict column will show.
    if (typeof within === 'string') {
      lines.push(
        `::warning::measure ${mode}: ${check.label} was not measured (${within}); it did not pass`,
      );
      continue;
    }
    const over =
      within === false ||
      (within === null && measured !== null && ceiling !== null && measured > ceiling);
    if (!over) continue;
    const value = measured === null ? 'not recorded' : withUnit(measured, check.unit);
    const limit = ceiling === null ? 'no ceiling recorded' : withUnit(ceiling, check.unit);
    // A percentage is the difference between a number someone acts on and a number they scroll
    // Past, and it is only meaningful when both sides exist.
    const ratio =
      measured !== null && ceiling !== null && ceiling > 0
        ? `, ${Math.round((measured / ceiling - 1) * 100)}% over`
        : '';
    lines.push(
      `::error::measure ${mode}: ${check.label} is ${value} against a ceiling of ${limit}${ratio}`,
    );
  }
  return lines;
}

/** The mode a numbers file belongs to, so one annotation cannot be read as the other's. */
export function modeOf(file) {
  const named = /numbers-([a-z]+)\.json$/.exec(file);
  return named ? named[1] : 'production';
}

if (process.argv[1] && process.argv[1].endsWith('measure-annotations.mjs')) {
  const { readFileSync } = await import('node:fs');
  let over = false;
  for (const file of process.argv.slice(2)) {
    const lines = annotations(JSON.parse(readFileSync(file, 'utf8')), modeOf(file));
    for (const line of lines) console.log(line);
    if (lines.some((line) => line.startsWith('::error::'))) over = true;
  }
  process.exit(over ? 1 : 0);
}
