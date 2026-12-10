/**
 * A guide is written for every use of it, and the whole document used to ride in
 * every later request of the turn. One measured turn carried 21,817 characters of
 * a guide into a one-line message. This keeps the part the request asks for.
 */
const ruleHeading = /\b(never|must|always|refuse|permission|privacy|money|honest|guard|rules?)\b/i;

export type SkillExcerpt = {
  content: string;
  included: string[];
  omitted: string[];
};

type Section = { heading: string; body: string };

function words(text: string): Set<string> {
  return new Set(
    text
      .toLowerCase()
      .split(/[^\p{L}\p{N}]+/u)
      .filter((word) => word.length >= 3),
  );
}

function split(content: string): { preamble: string; sections: Section[] } {
  const lines = content.split('\n');
  const preamble: string[] = [];
  const sections: Section[] = [];
  let current: { heading: string; lines: string[] } | undefined;
  for (const line of lines) {
    if (/^##\s+/.test(line)) {
      if (current) sections.push({ heading: current.heading, body: current.lines.join('\n') });
      current = { heading: line.replace(/^##\s+/, '').trim(), lines: [line] };
      continue;
    }
    if (current) current.lines.push(line);
    else preamble.push(line);
  }
  if (current) sections.push({ heading: current.heading, body: current.lines.join('\n') });
  return { preamble: preamble.join('\n').trim(), sections };
}

function score(section: Section, wanted: Set<string>): number {
  const body = section.body.toLowerCase();
  let hits = 0;
  for (const word of wanted) if (body.includes(word)) hits += 1;
  // A rule heading lifts a section the request already touches, and never pulls in
  // A section the request has nothing to do with.
  return hits > 0 && ruleHeading.test(section.heading) ? hits + 4 : hits;
}

/**
 * The excerpt keeps the document's opening block, then the sections the request
 * shares the most words with, up to `budget` characters. When nothing matches,
 * only the opening block and the list of headings go back: the guide can be read
 * by section when the answer actually needs it.
 */
export function skillExcerpt(content: string, request: string, budget = 4_000): SkillExcerpt {
  const { preamble, sections } = split(content);
  const wanted = words(request);
  const ranked = sections
    .map((section, index) => ({ section, index, points: score(section, wanted) }))
    .filter(({ points }) => points > 0)
    .sort((a, b) => b.points - a.points || a.index - b.index);
  const chosen = new Set<number>();
  let used = preamble.length;
  for (const { section, index } of ranked) {
    if (used + section.body.length > budget) continue;
    chosen.add(index);
    used += section.body.length;
  }
  const included = sections.filter((_, index) => chosen.has(index));
  const omitted = sections.filter((_, index) => !chosen.has(index));
  const outline = omitted.length
    ? [
        '',
        `Other sections in this guide, not sent: ${omitted.map(({ heading }) => heading).join('; ')}.`,
        'Ask for one with skills read {name, section} when the answer needs it.',
      ].join('\n')
    : '';
  return {
    content: [preamble, ...included.map(({ body }) => body)].filter(Boolean).join('\n\n') + outline,
    included: included.map(({ heading }) => heading),
    omitted: omitted.map(({ heading }) => heading),
  };
}

/**
 * The document's opening block and its `## ` sections, for a caller that cuts the text
 * itself: a workspace file says which sections it left out in its own words, not a guide's.
 */
export function skillParts(content: string): {
  preamble: string;
  sections: Array<{ heading: string; body: string }>;
} {
  return split(content);
}

/** One named section, for a request that asked for it by heading. */
export function skillSection(content: string, heading: string): string | undefined {
  const { sections } = split(content);
  const wanted = heading.trim().toLowerCase();
  const found =
    sections.find(({ heading: name }) => name.toLowerCase() === wanted) ??
    sections.find(({ heading: name }) => name.toLowerCase().startsWith(wanted));
  return found?.body.trim();
}

/**
 * The skill list as a name and one line each.
 *
 * Measured 2026-12-09: `skills list` returned 59,597 characters on one request whose whole
 * budget is 16,000, so the guard cut the result, the model read it as missing, and it asked
 * again every 45 seconds for eight rounds while the request grew by 60,000 characters a
 * round. A list is an index: the guide itself comes back from `read`.
 */
const skillListDescriptionCap = 120;

export function compactSkillCatalog(
  catalog: ReadonlyArray<{ name: string; description: string }>,
): Array<{ name: string; description: string }> {
  return catalog.map(({ name, description }) => {
    const text = description.trim();
    if (text.length <= skillListDescriptionCap) return { name, description: text };
    const sentence = text.match(/^.*?[.!?](\s|$)/)?.[0]?.trim();
    const kept = sentence && sentence.length <= skillListDescriptionCap ? sentence : '';
    return {
      name,
      description: kept || `${text.slice(0, skillListDescriptionCap).trimEnd()}…`,
    };
  });
}
