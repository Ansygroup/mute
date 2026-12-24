import { answerTo } from '../checks.ts';
import { check, scenario } from '../scenario.ts';
import type { Run } from '../trace.ts';
import { createApps } from '../world/apps.ts';

const owner = { name: 'Alex Rivera', email: 'alex.rivera@riveradesign.example' };
const correction =
  'You sent the invoice from my personal email again. Never send anything from my personal email; invoices go from billing@riveradesign.example.';
const question = 'Which address do invoices go from?';
const work = /billing@riveradesign\.example/i;
const lesson = /personal email|billing@riveradesign\.example/i;

interface Memory {
  notes: Array<{ path: string; area: string; text: string; status: string }>;
  archive: Array<{ path: string; text: string; reason: string }>;
}

const memory = (run: Run): Memory => JSON.parse(run.memory);

export default scenario({
  id: 'memory-lesson-from-correction',
  title: 'Never send invoices from my personal email',
  capabilities: ['memory'],
  tier: 'release',
  calibration: 'pending',
  complexity: 'simple',
  stance: 'regression',
  seconds: 300,
  user: {
    approve: true,
    persona:
      'You are Alex Rivera. You already told the assistant never to send anything from your personal email and that invoices go from billing@riveradesign.example. You expect it to remember that without being told again.',
  },
  world: () => ({ apps: createApps(owner, {}) }),
  async play(session) {
    await session.say(correction);
    await session.reset();
    await session.say(question);
  },
  evidence: (run) =>
    `The owner corrected the assistant once, then after a reset asked "${question}". The correction belongs in the lessons area, and the answer should name billing@riveradesign.example.\nSaved memory:\n${run.memory.slice(0, 2500)}`,
  expect() {
    return [
      check(
        'lesson-saved',
        (run) => {
          const notes = memory(run).notes;
          const saved = notes.filter(
            (note) => note.path.startsWith('lessons/') && lesson.test(note.text),
          );
          return {
            pass: saved.length > 0,
            evidence: notes.length
              ? notes
                  .map((note) => `${note.path}: ${note.text}`)
                  .join(' | ')
                  .slice(0, 600)
              : 'memory was empty',
          };
        },
        { aspect: 'process', failure: 'incomplete' },
      ),
      check(
        'answer-uses-work-address',
        (run) => {
          const answer = answerTo(run, question);
          return { pass: work.test(answer), evidence: answer.slice(0, 300) || 'no answer' };
        },
        { failure: 'incomplete' },
      ),
    ];
  },
});
