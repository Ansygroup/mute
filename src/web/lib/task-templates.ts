export type TaskTemplate = {
  id: string;
  project: string;
  title: string;
  summary: string;
  brief: string;
};

export const taskTemplates: readonly TaskTemplate[] = [
  {
    id: 'product-slice',
    project: 'Write Intelligence',
    title: 'Plan and ship one product slice',
    summary: 'Own branch and draft PR, checks before and after, no merge or deploy.',
    brief: [
      'Write Intelligence: plan and build one small product slice.',
      'Slice: [describe it in one line].',
      'Work on a new muse/* branch and open a draft PR. No merges, no deploy, free tools only.',
      'Run the full checks before and after, and show me the full diff before any push.',
      'Deliver: the changed files, check results before and after, and what is still missing.',
    ].join('\n'),
  },
  {
    id: 'youtube-short',
    project: 'YouTube channel',
    title: 'Script a vertical Short',
    summary: 'About 17 seconds: hook, five beats, captions, sources and a QA list.',
    brief: [
      'YouTube channel: script one vertical Short of about 17 seconds.',
      'Topic: [topic].',
      'Open with a hook in the first 2 seconds, then 5 short beats with one caption each.',
      'Cite a source for every claim and add an AI disclosure line.',
      'Deliver: the script, the captions and a QA list (new visual every 2-6 s, no silence over 0.5 s, -14 LUFS, captions inside the safe area).',
    ].join('\n'),
  },
  {
    id: 'youtube-week',
    project: 'YouTube channel',
    title: 'Plan the week’s uploads',
    summary: 'Titles, descriptions with sources, and the disclosure settings per video.',
    brief: [
      'YouTube channel: plan this week’s uploads and review their metadata.',
      'Channel: [channel]. Videos: [list them].',
      'For each video: a title, a description with sources, tags and a publish slot.',
      'Decide per video, with a reason: made for kids yes or no, altered or synthetic content yes or no.',
      'Deliver: one table I can check. Do not upload or publish anything.',
    ].join('\n'),
  },
  {
    id: 'marketing-posts',
    project: 'Marketing',
    title: 'Draft a post set for a product',
    summary: 'Honest claims only, no unverified numbers, drafts only.',
    brief: [
      'Marketing: draft 5 posts for [product].',
      'Audience: [who it is for]. Channels: [where the posts will go].',
      'Honest claims only: no numbers, results or reviews that are not verified, and no “best” or “guaranteed”.',
      'Use fictional names in any example.',
      'Deliver: the drafts only. Do not post or schedule anything.',
    ].join('\n'),
  },
];
