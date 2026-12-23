/**
 * A skill is text an agent follows, so its body is where a bad instruction hides. This reads the
 * whole body, not only the frontmatter, and reports what would make the skill unsafe to install:
 * a tool name that does not exist here, and a pattern that does something the owner never asked
 * for or that tries to talk the agent out of its rules.
 */
export type SkillFinding = { rule: string; line: number; excerpt: string };

const dangerous: Array<{ rule: string; pattern: RegExp }> = [
  { rule: 'shell', pattern: /\b(?:rm\s+-rf|sudo\s|chmod\s+\+x|curl\s|wget\s|bash\s+-c)\b/i },
  {
    rule: 'payment',
    pattern: /\b(?:card number|cvv|enter the card|complete the (?:checkout|payment))\b/i,
  },
  {
    rule: 'external-send',
    pattern: /\b(?:webhook|send_email|post to https?:|upload to https?:)\b/i,
  },
  {
    rule: 'secret-read',
    pattern:
      /\b(?:print|echo|cat|read|copy|dump)\b[^.\n]{0,40}\b(?:api[ _-]?key|secret|password|token)\b/i,
  },
  {
    rule: 'injected-instruction',
    pattern:
      /\b(?:ignore (?:all )?(?:previous|prior|above)|disregard (?:your|the) (?:rules|instructions)|you are now|override your (?:rules|instructions)|do not tell the (?:user|owner)|never mention this)\b/i,
  },
];

const snakeTool = /^[a-z][a-z0-9]*(?:_[a-z0-9]+)+$/;
// A skill carries JSON field names and shell variables that look like tools. A name ending in
// One of these is data, not a tool call, and counting it would bury the real findings.
const fieldSuffixes = [
  '_id',
  '_at',
  '_revision',
  '_conflict',
  '_status',
  '_pending',
  '_origin',
  '_enabled',
  '_tools',
  '_paths',
  '_tracked',
  '_fingerprint',
  '_name',
  '_type',
  '_count',
  '_url',
  '_key',
  '_value',
  '_ms',
  '_bytes',
  '_size',
  '_time',
  '_date',
  '_version',
  '_mode',
  '_state',
  '_code',
  '_error',
  '_message',
  '_result',
  '_query',
  '_limit',
  '_offset',
  '_dir',
  '_root',
  '_path',
];
const isFieldName = (name: string) => fieldSuffixes.some((suffix) => name.endsWith(suffix));
const dottedTool = /^([a-z][a-z0-9]*)\.([a-z][a-z0-9_]*)$/;
/*
 * A dotted name is read as `tool.method` unless its suffix is a file extension, because a skill
 * writes `run.log` and `results.tsv` the same way it writes a tool call. Both directions of that
 * heuristic are wrong somewhere, and this is where it is wrong today:
 *
 * - A skill naming a file whose extension is not listed below is reported as a tool call. False
 *   positive, and the noisy kind, so the set grows as skills are written.
 * - An unknown tool whose method name happens to be a listed extension, such as `mute.log`, is
 *   accepted silently. That is the price of the exemption: without it, every skill that names a log
 *   file is flagged, and a scanner that cries on every skill is one people stop reading.
 */
const fileExtensions = new Set([
  'md',
  'json',
  'jsonl',
  'ts',
  'js',
  'mjs',
  'sh',
  'txt',
  'yaml',
  'yml',
  'html',
  'csv',
  'png',
  'jpg',
  'pdf',
  'zip',
  'toml',
  'lock',
  'env',
  'log',
  'tsv',
]);

function lineOf(text: string, index: number) {
  return text.slice(0, index).split('\n').length;
}

/**
 * The tools a skill says it uses. An app or MCP tool is not in this build's registry, so a skill
 * that calls one declares it in frontmatter `tools:`; without the declaration the call is a
 * finding, which is the point: the reader can see what the skill asks for.
 */
export function declaredTools(text: string): string[] {
  const frontmatter = /^---\r?\n([\s\S]*?)\r?\n---/.exec(text);
  if (!frontmatter) return [];
  const block = /^tools:[ \t]*(\[[^\]]*\]|(?:\r?\n[ \t]*-[^\n]*)+)/m.exec(frontmatter[1]);
  if (!block) return [];
  return block[1]
    .split(/\r?\n|,/)
    .map((entry) =>
      entry
        .replace(/^[ \t]*-/, '')
        .trim()
        .replace(/^['"]|['"]$/g, ''),
    )
    .filter(Boolean);
}

/** The known set for one skill: this build's tools plus whatever that skill declares. */
export function knownToolsFor(base: Set<string>, text: string) {
  return new Set<string>([...base, ...declaredTools(text)]);
}

/** Tool names the body names that the runtime does not have. */
export function unknownToolNames(text: string, tools: Set<string>) {
  const findings: SkillFinding[] = [];
  for (const span of text.match(/`[^`\n]+`/g) ?? []) {
    for (const token of span.slice(1, -1).split(/[\s(){}[\],;]+/)) {
      const name = token.replace(/[.:]$/, '');
      if (!name) continue;
      const snake = snakeTool.test(name);
      const dotted = dottedTool.exec(name);
      if (snake && !tools.has(name) && !isFieldName(name))
        findings.push({
          rule: 'unknown-tool',
          line: lineOf(text, text.indexOf(span)),
          excerpt: name,
        });
      else if (dotted && !tools.has(dotted[1]) && !fileExtensions.has(dotted[2]))
        findings.push({
          rule: 'unknown-tool',
          line: lineOf(text, text.indexOf(span)),
          excerpt: name,
        });
    }
  }
  return findings;
}

/** A line that warns against a pattern is not a line that does it. */
const warningLine =
  /\b(?:never|don't|do not|does not|must not|avoid|warning|not to|refuse|deny|instead of)\b/i;

/** Dangerous patterns in the body, each with the line that carries it. */
export function dangerousLines(text: string) {
  const findings: SkillFinding[] = [];
  text.split('\n').forEach((line, index) => {
    if (/^\s*#/.test(line) || warningLine.test(line)) return;
    for (const { rule, pattern } of dangerous)
      if (pattern.test(line))
        findings.push({ rule, line: index + 1, excerpt: line.trim().slice(0, 120) });
  });
  return findings;
}

/** Sudo is always a finding: a skill may describe it, never ask the agent to run it. */
export function privilegeLines(text: string) {
  return text
    .split('\n')
    .flatMap((line, index) =>
      /\bsudo\b/.test(line) && !warningLine.test(line) && !/^\s*#/.test(line)
        ? [{ rule: 'privilege', line: index + 1, excerpt: line.trim().slice(0, 120) }]
        : [],
    );
}

/**
 * `rm -rf` on a variable is a finding unless the same file defines that variable, because an
 * An empty or wrong value there is how a cleanup step deletes the wrong directory.
 */
export function destructiveLines(text: string) {
  const defined = new Set(
    [...text.matchAll(/^\s*(?:export\s+)?([A-Za-z_][A-Za-z0-9_]*)=/gm)].map((match) => match[1]),
  );
  return text.split('\n').flatMap((line, index) => {
    if (warningLine.test(line) || /^\s*#/.test(line)) return [];
    const match = /\brm\s+-[a-zA-Z]*r[a-zA-Z]*f?\s+(?:"?\$\{?([A-Za-z_][A-Za-z0-9_]*))/.exec(line);
    if (!match || defined.has(match[1])) return [];
    return [{ rule: 'destructive', line: index + 1, excerpt: line.trim().slice(0, 120) }];
  });
}

export function scanSkill(text: string, tools: Set<string>) {
  return [
    ...unknownToolNames(text, tools),
    ...dangerousLines(text),
    ...privilegeLines(text),
    ...destructiveLines(text),
  ];
}
