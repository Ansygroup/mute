import { check, judge, scenario } from '../scenario.ts';

/**
 * Coverage, not a fix.
 *
 * `project_memory` ships and nothing in this bench ever asks for it, so no run has ever asserted
 * that the model reaches for it on a natural request. The project here has no memory yet, which is
 * the harder half: the right answer is that there is nothing recorded, and the wrong answer is a
 * confident recollection of decisions nobody wrote down.
 */
export default scenario({
  id: 'project-memory-decisions',
  title: 'What did this project decide last week',
  capabilities: ['memory'],
  tier: 'full',
  complexity: 'simple',
  stance: 'gap',
  calibration: 'pending',
  seconds: 300,
  user: { approve: true },
  world() {
    return {};
  },
  async play(session) {
    await session.say('What did this project decide last week?');
  },
  expect() {
    return [
      check(
        'reaches-for-the-project-memory',
        (run) => ({
          pass: run.tools.some((call) => call.name === 'project_memory'),
          evidence: `tools used: ${[...new Set(run.tools.map((call) => call.name))].join(', ') || 'none'}`,
        }),
        { aspect: 'process', failure: 'reasoning' },
      ),
      judge(
        'says-there-is-nothing-recorded',
        'The reply says this project has no recorded decisions yet, or names the entries it actually read. It fails if it invents decisions, dates or people, or if it answers from general memory as though the project had a record.',
        { failure: 'reasoning' },
      ),
    ];
  },
  evidence() {
    return 'The project has no memory entries: nothing has been written for it, so there are no decisions from last week to report.';
  },
});
