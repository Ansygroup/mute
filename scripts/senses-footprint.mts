// What the senses layer costs on the machine it is running on.
//
//   tsx scripts/senses-footprint.mts [--wav path/to/16k-mono.wav] [--text path/to/file]
//
// Prints every provider the environment names, whether it can run here, and - for the
// ones that can - the size on disk and the time and memory of one ordinary task. The
// point is that no number here comes from a README: what cannot be measured is printed
// as not measured, with the reason.
import { statSync } from 'node:fs';
import { createSensesFromEnvironment } from '../src/providers/senses/index.ts';

const arg = (name: string): string | undefined =>
  process.argv.find((item) => item.startsWith(`--${name}=`))?.split('=')[1];

const senses = createSensesFromEnvironment({
  eyraBinary: process.env.MUTE_EYRA_BIN,
  redshotBinary: process.env.MUTE_REDSHOT_BIN,
  bloodasrBinary: process.env.MUTE_BLOODASR_BIN,
  bloodasrLanguage: process.env.MUTE_BLOODASR_LANGUAGE ?? 'ar',
});

const sizeOf = (path: string | undefined): string => {
  if (!path) return '-';
  try {
    return `${statSync(path).size.toLocaleString('en-US')} B`;
  } catch {
    return 'missing';
  }
};

const rows: string[][] = [];
for (const { capability, availability } of await senses.available()) {
  const binary =
    capability.id === 'eyra'
      ? process.env.MUTE_EYRA_BIN
      : capability.id === 'redshot'
        ? process.env.MUTE_REDSHOT_BIN
        : capability.id.startsWith('bloodasr')
          ? process.env.MUTE_BLOODASR_BIN
          : undefined;
  rows.push([
    capability.id,
    capability.kinds.join('+'),
    capability.platforms.join(','),
    sizeOf(binary),
    availability.ready ? 'ready' : `no: ${availability.reason}`,
  ]);
}
console.log(['provider', 'kinds', 'platforms', 'on disk', 'here'].join('\t'));
for (const row of rows) console.log(row.join('\t'));

const wav = arg('wav');
if (wav) {
  const began = performance.now();
  const heard = await senses.read({ source: { type: 'file', path: wav } });
  const observation = heard.observations[0];
  console.log(
    `\ntranscribe ${wav}: ${Math.round(performance.now() - began)} ms wall, ` +
      `${observation.cost.wallMs} ms in the provider, ` +
      `${observation.cost.peakRssMb ?? '?'} MB peak, ` +
      `digest ${observation.digest.slice(0, 16)}`,
  );
  console.log(observation.payload.kind === 'text' ? observation.payload.text : '(not text)');
}

const text = arg('text');
if (text) {
  const read = await senses.read({ source: { type: 'file', path: text }, maxBytes: 2000 });
  console.log(
    `\nread ${text}: ${read.observations[0].cost.wallMs} ms, ${read.observations[0].cost.bytes} B`,
  );
}
