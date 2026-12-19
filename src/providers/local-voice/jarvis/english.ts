// What the Arabic voice does with English words, and what a second voice costs.
import { join } from 'node:path';
import { Tts } from './tts.ts';

const root =
  process.argv.find((item) => item.startsWith('--root='))?.split('=')[1] ?? process.cwd();
const tts = await Tts.create(`${root}/models/mute-tts`);
await tts.warm();
const cases = [
  ['arabic only', 'يا ميوت، افتح لوحة التحكم.'],
  ['english only', 'Please open the dashboard.'],
  ['mixed', 'يا ميوت، افتح الـ dashboard.'],
  ['mixed 2', 'اعمل deploy للمشروع بكرة.'],
];
for (const entry of cases) {
  const wav = await tts.wav(entry[1]!);
  const seconds = Math.round(((wav.length - 44) / 2 / 24) * 10) / 10;
  console.log(JSON.stringify({ case: entry[0], bytes: wav.length, seconds }));
}
