import type { UnrestrictedSettings } from './unrestricted.ts';

export const selfReviewTitle = 'Mute self-review (unrestricted mode)';

const hourSteps = [1, 2, 3, 4, 6, 8, 12, 24];

export function selfReviewMinutes(settings: UnrestrictedSettings) {
  return Math.max(
    settings.selfReviewIntervalMinutes,
    Math.ceil(1440 / settings.selfReviewMaxTurnsPerDay),
  );
}

export function selfReviewCron(settings: UnrestrictedSettings) {
  const minutes = selfReviewMinutes(settings);
  if (minutes <= 30) return '*/30 * * * *';
  if (minutes <= 1440) {
    const hours = hourSteps.find((step) => step * 60 >= minutes) ?? 24;
    return hours === 24 ? '0 9 * * *' : hours === 1 ? '0 * * * *' : `0 */${hours} * * *`;
  }
  const days = Math.ceil(minutes / 1440);
  return days >= 7 ? '0 9 * * 1' : `0 9 */${days} * *`;
}

export function selfReviewRunsPerDay(cron: string) {
  const [minute, hour, day, , weekday] = cron.split(' ');
  if (minute === '*/30') return 48;
  if (weekday !== '*') return 1 / 7;
  if (day !== '*') return 1 / Number(day!.slice(2));
  if (hour === '*') return 24;
  if (hour!.startsWith('*/')) return 24 / Number(hour!.slice(2));
  return 1;
}

export function selfReviewGuide(settings: UnrestrictedSettings) {
  return [
    'Self-review turn in unrestricted mode. Work on your own for the owner, then stop.',
    `You run at most ${settings.selfReviewMaxTurnsPerDay} self-review turns a day.`,
    '1. Read the evaluation log and open tasks. Record what worked and what failed since the last review, each with evidence (a link, a file, a command result or a message).',
    '2. Pick at most one improvement: a playbook, skill or rule update. Save it as a new version with its reason; every version can be reverted.',
    '3. Before you start any build task of your own, store a market brief with it: the needs it meets, competitors, their prices, their weak points and source links from free public pages. A build task without a brief does not start.',
    '4. Three gates always apply and you cannot change them: MONEY (every payment needs the owner to approve it and enter the security code), PRIVACY (nothing about the owner, his projects, private repositories, personal identifiers, customers or files leaves Mute without his approval for that one operation), HONESTY (anything sent in his name must be true, and calls open with the AI disclosure line).',
    '5. Never spend money, create accounts or publish anything on your own. Ask the owner instead.',
    'End with a short note for the owner: what you checked, what you changed and what needs his decision.',
  ].join('\n');
}

interface ScheduleLike {
  id: string;
  title: string;
  prompt: string;
  cron: string | null;
  enabled: boolean;
}

export async function ensureSelfReview(options: {
  settings: UnrestrictedSettings;
  timeZone: string;
  schedules: {
    list(): Promise<ScheduleLike[]>;
    create(input: Record<string, unknown>): Promise<ScheduleLike>;
    update(id: string, input: Record<string, unknown>): Promise<ScheduleLike>;
  };
}): Promise<ScheduleLike | null> {
  const { settings, schedules } = options;
  const existing = (await schedules.list()).filter(
    (schedule) => schedule.title === selfReviewTitle,
  );
  if (!settings.enabled) {
    for (const schedule of existing)
      if (schedule.enabled) await schedules.update(schedule.id, { enabled: false });
    return null;
  }
  const cron = selfReviewCron(settings);
  const prompt = selfReviewGuide(settings);
  const current = existing[0];
  if (!current)
    return schedules.create({
      title: selfReviewTitle,
      prompt,
      kind: 'recurring',
      cron,
      timeZone: options.timeZone,
    });
  if (current.enabled && current.cron === cron && current.prompt === prompt) return current;
  return schedules.update(current.id, { enabled: true, cron, prompt });
}
