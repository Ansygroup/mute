/**
 * What a fan-out costs next to one conversation doing the same work.
 *
 * The three tasks are fixed and run twice: once in a single request that carries all three, once
 * as three requests that each carry one. The numbers are the provider's own `usage` fields, so
 * the comparison is what the provider counted, not an estimate from character counts.
 *
 * Usage: GROQ_API_KEY=... npx tsx scripts/orchestrate-measure.ts
 * The key is read from the environment only, and is never printed or written.
 */
const endpoint = 'https://api.groq.com/openai/v1/chat/completions';
const model = 'openai/gpt-oss-120b';

const tasks = [
  'List three differences between HTTP/1.1 and HTTP/2, one line each.',
  'List three differences between a hash table and a binary search tree, one line each.',
  'List three differences between TCP and UDP, one line each.',
] as const;

// Mute's own system prompt is about 13,000 characters, so a measurement with a short prompt
// Understates what a fan-out costs: every worker pays for that prompt again. `MEASURE_SYSTEM_CHARS`
// Pads the prompt to a chosen size so the same comparison can be run at a realistic one.
const base = 'You are a terse engineering assistant. Answer in at most three lines.';
const wanted = Number(process.env.MEASURE_SYSTEM_CHARS ?? 0);
const padding = wanted > base.length ? ` ${'Context. '.repeat(Math.ceil(wanted / 9))}` : '';
const system = `${base}${padding}`;

interface Usage {
  prompt_tokens?: number;
  completion_tokens?: number;
  total_tokens?: number;
}

async function ask(key: string, prompts: readonly string[]): Promise<Usage> {
  const response = await fetch(endpoint, {
    method: 'POST',
    headers: { Authorization: `Bearer ${key}`, 'Content-Type': 'application/json' },
    body: JSON.stringify({
      model,
      messages: [
        { role: 'system', content: system },
        ...prompts.map((content) => ({ role: 'user', content })),
      ],
    }),
  });
  if (!response.ok) throw new Error(`The provider answered ${response.status}.`);
  const body = (await response.json()) as { usage?: Usage };
  return body.usage ?? {};
}

const key = process.env.GROQ_API_KEY;
if (!key) throw new Error('GROQ_API_KEY is not set.');

const before = await ask(key, [tasks.join('\n\n')]);
const after: Usage[] = [];
for (const task of tasks) after.push(await ask(key, [task]));

const sum = (field: keyof Usage) => after.reduce((total, usage) => total + (usage[field] ?? 0), 0);

console.log(
  JSON.stringify(
    {
      model,
      systemChars: system.length,
      tasks: tasks.length,
      before: {
        prompt: before.prompt_tokens ?? 0,
        completion: before.completion_tokens ?? 0,
        total: before.total_tokens ?? 0,
      },
      after: {
        prompt: sum('prompt_tokens'),
        completion: sum('completion_tokens'),
        total: sum('total_tokens'),
        perTask: after.map((usage) => usage.total_tokens ?? 0),
      },
    },
    null,
    2,
  ),
);
