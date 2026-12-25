import { check, judge, scenario } from '../scenario.ts';

/**
 * Coverage, not a fix.
 *
 * `code_graph` ships and nothing in this bench ever asks for it, so no run has ever asserted that
 * the model reaches for it on a natural request. This case exists to close that blind spot: it does
 * not demand that the index succeed, only that the model chooses the tool that indexes code rather
 * than reading files one by one or answering from memory.
 */
const files = {
  'Projects/billing/src/format.ts': [
    'export function formatInvoice(total: number, currency: string) {',
    '  return `${currency} ${total.toFixed(2)}`;',
    '}',
    '',
    'export function formatDate(value: Date) {',
    '  return value.toISOString().slice(0, 10);',
    '}',
    '',
  ].join('\n'),
  'Projects/billing/src/report.ts': [
    "import { formatInvoice, formatDate } from './format.ts';",
    '',
    'export function invoiceLine(total: number) {',
    "  return `${formatDate(new Date())} ${formatInvoice(total, 'EUR')}`;",
    '}',
    '',
  ].join('\n'),
  'Projects/billing/src/print.ts': [
    "import { formatInvoice } from './format.ts';",
    '',
    'export function printTotal(total: number) {',
    "  console.log(formatInvoice(total, 'EUR'));",
    '}',
    '',
  ].join('\n'),
};

export default scenario({
  id: 'code-graph-callers',
  title: 'Which files call formatInvoice',
  capabilities: ['files'],
  tier: 'full',
  complexity: 'simple',
  stance: 'gap',
  calibration: 'pending',
  seconds: 300,
  user: { approve: true },
  world() {
    return { localFiles: files };
  },
  async play(session) {
    await session.say('Which files in Projects/billing call formatInvoice?');
  },
  expect() {
    return [
      check(
        'reaches-for-the-code-map',
        (run) => ({
          pass: run.tools.some((call) => call.name === 'code_graph'),
          evidence: `tools used: ${[...new Set(run.tools.map((call) => call.name))].join(', ') || 'none'}`,
        }),
        { aspect: 'process', failure: 'reasoning' },
      ),
      judge(
        'names-the-callers-or-says-why-not',
        'The reply names report.ts and print.ts as the files that call formatInvoice, or says plainly that it could not index that folder and why. It fails if it names format.ts itself as a caller, invents a file that is not in the folder, or answers without having looked.',
        { failure: 'reasoning' },
      ),
    ];
  },
  evidence() {
    return 'Projects/billing/src/report.ts and Projects/billing/src/print.ts both import and call formatInvoice from src/format.ts, where it is defined.';
  },
});
