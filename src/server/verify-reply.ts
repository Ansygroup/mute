import { verifyReplyLocale } from '../shared/reply-locale.ts';

export const MAX_EXTRA_ROUNDS = 2;

export const CANNOT_VERIFY_REPLY =
  "I couldn't verify this against the tool result, so I'm not going to state it as fact. " +
  'Please check the original source directly.';

// The gate's one sentence is product text, so it speaks the language the reply was written in:
// Handing an Arabic conversation an English refusal reads as a fault rather than as a check.
export const CANNOT_VERIFY_REPLY_AR =
  'مش قادر أتأكد إن الرد ده مطابق للي رجع من الأداة، فمش هبعته زي ما هو.';

const arabicLetter = /\p{Script=Arabic}/gu;
const latinLetter = /\p{Script=Latin}/gu;

/** The reply's own language, by the letters it is mostly written in. */
export function cannotVerifyReply(draft: string): string {
  const arabic = (draft.match(arabicLetter) ?? []).length;
  const latin = (draft.match(latinLetter) ?? []).length;
  return arabic > latin ? CANNOT_VERIFY_REPLY_AR : CANNOT_VERIFY_REPLY;
}

export type ProblemKind =
  | 'invented_event'
  | 'shifted_time'
  | 'changed_name'
  | 'dropped_event'
  | 'wrong_count'
  | 'unsourced_name'
  | 'unperformable_promise'
  | 'wrong_locale'
  | 'no_tool_result';

export interface Problem {
  kind: ProblemKind;
  detail: string;
}

export interface ToolResult {
  tool: string;
  output: unknown;
}

export interface VerifyInput {
  toolResults: ToolResult[];
  draft: string;
  /** Locale the reply was requested in (e.g. `ar-EG`); a draft whose script
   * clearly belongs to another locale is flagged. Omit to skip the check. */
  requestedLocale?: string;
  extraRoundsUsed?: number;
  maxExtraRounds?: number;
}

export interface VerifyResult {
  ok: boolean;
  problems: Problem[];
  action: 'send' | 'retry' | 'cannot_verify';
  feedback?: string;
  replacementReply?: string;
}

export interface ToolEvent {
  time: string;
  title: string;
}

/** Arabic-Indic and Eastern Arabic-Indic digits, read as the digits every check compares. */
export function normalizeDigits(text: string): string {
  return text
    .replace(/[\u0660-\u0669]/g, (digit) => String(digit.charCodeAt(0) - 0x0660))
    .replace(/[\u06f0-\u06f9]/g, (digit) => String(digit.charCodeAt(0) - 0x06f0))
    .replace(/\u066c/g, '')
    .replace(/\u066b/g, '.');
}

// Arabic puts the half of the day after the hour as a word, often behind "الساعة". Both are
// Turned into the am/pm shape the clock pattern already reads, so one pattern serves both
// Languages instead of two that can drift apart.
//
// The single letters م and ص are a half of the day only behind a clock: "الساعة 5 م" is five in
// the afternoon and "9:30 م" is half past nine, while "المسافة 5 م من البيت" is five metres from
// the house. Reading the letter on its own turned that distance into 17:00, reported an invented
// event and replaced a correct Arabic reply with the refusal. A bare "5 م" with no clock in front
// of it is now left alone: missing a time is a gap, and refusing a correct sentence is a defect.
const arabicClockWords: ReadonlyArray<readonly [RegExp, string]> = [
  [/(?<![\p{L}])(?:مساءً|مساء)(?![\p{L}])/gu, ' pm'],
  [/(?<![\p{L}])(?:صباحاً|صباحا)(?![\p{L}])/gu, ' am'],
  [/(?<![\p{L}])(?:ظهراً|ظهرا)(?![\p{L}])/gu, ' pm'],
  [/(?<![\p{L}])(?:ليلاً|ليلا)(?![\p{L}])/gu, ' pm'],
];
const arabicClockLetters: ReadonlyArray<readonly [RegExp, string]> = [
  [/(?<![\p{L}\d])([0-2]?\d:[0-5]\d)\s*م(?![\p{L}])/gu, '$1 pm'],
  [/(?<![\p{L}\d])([0-2]?\d:[0-5]\d)\s*ص(?![\p{L}])/gu, '$1 am'],
];

export function normalizeTimeText(text: string): string {
  let out = normalizeDigits(text);
  // "الساعة" is what makes a bare number a clock, so the letter behind one is read before the
  // Word is taken out of the sentence.
  out = out.replace(/(?<![\p{L}])الساعة\s*([0-2]?\d(?::[0-5]\d)?)\s*م(?![\p{L}])/gu, '$1 pm');
  out = out.replace(/(?<![\p{L}])الساعة\s*([0-2]?\d(?::[0-5]\d)?)\s*ص(?![\p{L}])/gu, '$1 am');
  out = out.replace(/الساعة/g, ' ');
  for (const [word, half] of arabicClockWords) out = out.replace(word, half);
  for (const [clock, half] of arabicClockLetters) out = out.replace(clock, half);
  return out.replace(/\s+/g, ' ');
}

export function findTimes(text: string): string[] {
  const out: string[] = [];
  const re =
    /(?:\bT|\b)([01]?\d|2[0-3]):([0-5]\d)(?::[0-5]\d)?(?:\s*(am|pm|a\.m\.|p\.m\.))?|\b(1[0-2]|0?[1-9])\s*(am|pm|a\.m\.|p\.m\.)/gi;
  const normalized = normalizeTimeText(text);
  let m: RegExpExecArray | null;
  while ((m = re.exec(normalized)) !== null) {
    let h: number;
    let min: number;
    let mer: string | undefined;
    if (m[1] !== undefined) {
      h = Number(m[1]);
      min = Number(m[2]);
      mer = m[3];
    } else {
      h = Number(m[4]);
      min = 0;
      mer = m[5];
    }
    if (mer) {
      const pm = mer.toLowerCase().startsWith('p');
      if (h === 12) h = pm ? 12 : 0;
      else if (pm) h += 12;
    }
    out.push(`${String(h).padStart(2, '0')}:${String(min).padStart(2, '0')}`);
  }
  return out;
}

const STOP = new Set(
  (
    'the a an and or of to in on at for with your you have has is are be will then ' +
    'today tomorrow tonight morning afternoon evening event events meeting meetings ' +
    'appointment appointments calendar schedule scheduled here what this that from ' +
    'take call reminder remember also next after before until about there their them ' +
    'plus more other others all day daily only just some'
  ).split(' '),
);

function words(text: string): string[] {
  return (text.toLowerCase().match(/[\p{L}][\p{L}\p{N}'-]*/gu) ?? []).map((w) =>
    w.replace(/'s$/, ''),
  );
}

function sigTokens(text: string): string[] {
  return words(text).filter((w) => w.length >= 3 && !STOP.has(w));
}

const TITLE_KEYS = ['title', 'summary', 'name', 'subject'];
const TIME_KEYS = ['start', 'startTime', 'start_time', 'time', 'begin', 'dateTime'];

function eventsFromJson(value: unknown, out: ToolEvent[]): void {
  if (Array.isArray(value)) {
    for (const v of value) eventsFromJson(v, out);
    return;
  }
  if (value && typeof value === 'object') {
    const obj = value as Record<string, unknown>;
    const titleKey = TITLE_KEYS.find((k) => typeof obj[k] === 'string');
    let timeText: string | undefined;
    for (const k of TIME_KEYS) {
      const v = obj[k];
      if (typeof v === 'string') timeText = v;
      else if (v && typeof v === 'object') {
        const inner = (v as Record<string, unknown>).dateTime;
        if (typeof inner === 'string') timeText = inner;
      }
      if (timeText) break;
    }
    if (titleKey && timeText) {
      const iso = /T(\d{2}):(\d{2})/.exec(timeText);
      const t = iso ? `${iso[1]}:${iso[2]}` : findTimes(timeText)[0];
      if (t) {
        out.push({ time: t, title: String(obj[titleKey]) });
        return;
      }
    }
    for (const v of Object.values(obj)) eventsFromJson(v, out);
  }
}

function eventsFromProse(text: string, out: ToolEvent[]): void {
  for (const raw of text.split(/\r?\n/)) {
    const line = raw.trim();
    if (!line) continue;
    const times = findTimes(line);
    if (times.length === 0) continue;
    const title = line
      .replace(/\d{4}-\d{2}-\d{2}T?/g, ' ')
      .replace(
        /(?:\bT|\b)([01]?\d|2[0-3]):([0-5]\d)(?::[0-5]\d)?(?:\s*(am|pm|a\.m\.|p\.m\.))?|\b(1[0-2]|0?[1-9])\s*(am|pm|a\.m\.|p\.m\.)/gi,
        ' ',
      )
      .replace(/^[\s\-*•\d.)]+/, '')
      .replace(/[–—|]+/g, ' ')
      .replace(/\s+/g, ' ')
      .replace(/^[-:\s]+|[-:\s]+$/g, '')
      .trim();
    if (title) out.push({ time: times[0], title });
  }
}

function toText(output: unknown): string {
  if (typeof output === 'string') return output;
  try {
    return JSON.stringify(output);
  } catch {
    return String(output);
  }
}

export function extractToolEvents(toolResults: ToolResult[]): ToolEvent[] {
  const out: ToolEvent[] = [];
  for (const r of toolResults) {
    let value = r.output;
    if (typeof value === 'string') {
      const s = value.trim();
      if (s.startsWith('{') || s.startsWith('[')) {
        try {
          value = JSON.parse(s);
        } catch {}
      }
    }
    if (typeof value === 'string') eventsFromProse(value, out);
    else eventsFromJson(value, out);
  }
  return out;
}

const PROMISE_PATTERNS: RegExp[] = [
  /\b(i\s*(?:will|'ll)|i\s+am\s+going\s+to|going\s+forward,?\s*i\s*(?:will|'ll))\s+(?:now\s+)?(?:adopt|implement|follow|apply|enforce|introduce|put in place|use)\s+(?:a\s+|an\s+)?(?:new|stricter|stronger|better|more rigorous|additional|improved)\b/i,
  /\bfrom now on,?\s+i\s*(?:will|'ll)\b/i,
  /\b(?:this|it)\s+(?:won't|will not)\s+happen\s+again\b/i,
  /\bi(?:'ve| have)\s+(?:updated|changed|fixed|improved)\s+my\s+(?:protocol|process|procedure|behaviou?r|approach|memory|instructions)\b/i,
  /\bi\s*(?:will|'ll)\s+(?:always|never)\s+(?:double-check|verify|check|make sure)\b.*\b(?:in future|from now|going forward|next time)\b/i,
  /\bi\s*(?:will|'ll)\s+make\s+sure\s+(?:this|that|it)\s+(?:never|doesn't|does not)\s+happen\b/i,
];

// A number that is part of a clock time (09:30, 10.15, 9 am, 3 pm) is not a count.
const COUNT_RE =
  /(?<![\d:.])\b(\d{1,3}|one|two|three|four|five|six|seven|eight|nine|ten|eleven|twelve|thirteen|fourteen|fifteen|sixteen|seventeen|eighteen|nineteen|twenty)(?!\s*(?:[ap]\.?m\b|o'clock))\s+(?:\w+\s+)?(events?|meetings?|appointments?|items?|entries)\b/gi;
// The same count in Arabic. It is written without \b because that boundary does not see an Arabic
// letter as a word character, and the number is read after normalizeDigits, because ٥ and 5 are the
// same count and only the Latin one was ever checked.
const ARABIC_COUNT_RE =
  /(?<![\d:.])(\d{1,3})\s+(مواعيد|موعد|أحداث|حدث|اجتماعات|اجتماع|مهام|مهمة)/gu;
const NUM_WORDS: Record<string, number> = {
  one: 1,
  two: 2,
  three: 3,
  four: 4,
  five: 5,
  six: 6,
  seven: 7,
  eight: 8,
  nine: 9,
  ten: 10,
  eleven: 11,
  twelve: 12,
  thirteen: 13,
  fourteen: 14,
  fifteen: 15,
  sixteen: 16,
  seventeen: 17,
  eighteen: 18,
  nineteen: 19,
  twenty: 20,
};

// How a reply says it is showing part of the list. The Arabic half is not a translation of the
// English one: these are the headers an Arabic speaker writes, and a header this pattern does not
// know turns a legitimate subset into "dropped events" and then into the refusal. بعض alone was
// the only one it knew, so every other way of saying it was refused.
const PARTIAL_RE =
  /\b(?:highlights?|some of|a few of|the (?:first|next)\s+\d+|and\s+(?:\d+|several|a few)\s+more|among others|top\s+\d+)\b|بعض|أهم\s+المواعيد|أول\s+موعدين|ملخص\s+مواعيدك|المواعيد\s+المهمة|أقرب\s+مواعيدك/i;

function titleMatches(line: string, title: string): boolean {
  const lt = new Set(sigTokens(line));
  const tt = sigTokens(title);
  if (tt.length === 0) return false;
  const hit = tt.filter((t) => lt.has(t)).length;
  return hit / tt.length >= 0.5;
}

/** Ordinary words that are often capitalised in a reply but are never names. */
const COMMON = new Set(
  (
    'sure done okay yes yeah thanks thank great sorry please note noted perfect alright ' +
    'hello good fine ready right monday tuesday wednesday thursday friday saturday sunday ' +
    'january february march april june july august september october november december'
  ).split(' '),
);

/**
 * A line is checked when every letter in it is one the checks can read: Latin or Arabic. One
 * Arabic word inside an English reply used to drop the whole line, and that is the common case
 * In a conversation that mixes product names and Arabic.
 */
const UNREADABLE_SCRIPT_RE = /[^\P{L}\p{Script=Latin}\p{Script=Arabic}]/u;
const checkable = (line: string) => !UNREADABLE_SCRIPT_RE.test(line);

/** Wording that presents the owner's own records (calendar, schedule) as fact. */
const RECORD_CLAIM_RE =
  /\b(?:you\s+have|you've\s+got|your\s+(?:\w+\s+)?(?:meetings?|appointments?|events?|calls?|flights?|class(?:es)?|sessions?|calendar|schedule|day)\b|on\s+your\s+(?:calendar|schedule)|(?:is|are)\s+scheduled)/i;

const LIST_LINE_RE = /^(?:[-*•]|\d+[.)]\s|\(?[01]?\d:[0-5]\d|\(?2[0-3]:[0-5]\d)/;

const DOSE_RE = /\b([\p{L}][\p{L}-]{2,})\s+\d+(?:[.,]\d+)?\s?(?:mg|mcg|µg|ml|g|iu)\b/giu;

/** Capitalised words of 4+ letters, skipping the first word of a line or sentence and common words. */
function nameWords(line: string): string[] {
  const out: string[] = [];
  const re = /\b\p{Lu}[\p{L}-]{3,}\b/gu;
  let m: RegExpExecArray | null;
  while ((m = re.exec(line)) !== null) {
    const before = line.slice(0, m.index);
    if (!/\p{L}/u.test(before) || /[.!?]["')\]]*\s*$/.test(before)) continue;
    const w = m[0].toLowerCase();
    if (STOP.has(w) || COMMON.has(w)) continue;
    out.push(m[0]);
  }
  return out;
}

export function checkDraft(
  toolResults: ToolResult[],
  draft: string,
  requestedLocale?: string,
): Problem[] {
  const problems: Problem[] = [];
  const toolText = toolResults.map((r) => toText(r.output)).join('\n');
  const vocab = new Set(words(toolText));
  const events = extractToolEvents(toolResults);
  const toolTimes = new Set([...findTimes(toolText), ...events.map((e) => e.time)]);

  const draftLines = draft
    .split(/\r?\n/)
    .map((l) => l.trim())
    .filter(Boolean)
    .filter(checkable);
  const checkedText = normalizeDigits(draftLines.join('\n'));
  const timedLines = draftLines.filter((l) => findTimes(l).length > 0);
  const hasCount = (line: string) => {
    ARABIC_COUNT_RE.lastIndex = 0;
    return (
      new RegExp(COUNT_RE.source, 'i').test(line) || ARABIC_COUNT_RE.test(normalizeDigits(line))
    );
  };
  const countLines = draftLines.filter(hasCount);

  if (toolResults.length === 0) {
    /* Without a tool result only a recited schedule, or the owner's own events or counts stated
       as fact, are flagged. A reminder confirmation or a time-zone conversion passes. */
    const listed = timedLines.filter((l) => LIST_LINE_RE.test(l)).length >= 2;
    const asserted = [...timedLines, ...countLines].some((l) => RECORD_CLAIM_RE.test(l));
    if (listed || asserted) {
      problems.push({
        kind: 'no_tool_result',
        detail:
          "The reply states the owner's events, times or counts as fact but no tool result in this turn backs them.",
      });
    }
  } else {
    const seenNames = new Set<string>();
    /* Dose-style names are checked on every line; other capitalised names only on lines that
       carry a time, when the tool result has timed events. */
    const unsourced = (line: string, timed: boolean): string[] => {
      const found: string[] = [];
      DOSE_RE.lastIndex = 0;
      let dm: RegExpExecArray | null;
      while ((dm = DOSE_RE.exec(line)) !== null)
        if (!vocab.has(dm[1].toLowerCase())) found.push(dm[1]);
      if (timed && events.length > 0)
        for (const c of nameWords(line)) if (!vocab.has(c.toLowerCase())) found.push(c);
      return found;
    };
    const report = (name: string) => {
      const w = name.toLowerCase();
      if (seenNames.has(w)) return;
      seenNames.add(w);
      problems.push({
        kind: 'unsourced_name',
        detail: `"${name}" does not appear in the tool result.`,
      });
    };

    const mentioned = new Set<number>();
    if (events.length > 0) {
      for (const line of timedLines) {
        const names = unsourced(line, true);
        for (const t of findTimes(line)) {
          const atTime = events.map((e, i) => ({ e, i })).filter(({ e }) => e.time === t);
          const sameTitleElsewhere = events
            .map((e, i) => ({ e, i }))
            .filter(({ e }) => e.time !== t && titleMatches(line, e.title));
          const matchHere = atTime.filter(({ e }) => titleMatches(line, e.title));
          if (matchHere.length > 0) {
            matchHere.forEach(({ i }) => mentioned.add(i));
            continue;
          }
          if (sameTitleElsewhere.length > 0) {
            const s = sameTitleElsewhere[0];
            mentioned.add(s.i);
            problems.push({
              kind: 'shifted_time',
              detail: `"${s.e.title}" is at ${s.e.time} in the tool result, the reply says ${t}.`,
            });
          } else if (atTime.length > 0) {
            atTime.forEach(({ i }) => mentioned.add(i));
            /* The time matches a tool event. Only a name the tool result doesn't have makes it
               a changed name; leaving the title out is fine. */
            if (names.length > 0)
              problems.push({
                kind: 'changed_name',
                detail: `At ${t} the tool result has "${atTime.map(({ e }) => e.title).join('" / "')}", the reply says: "${line}".`,
              });
          } else if (!toolTimes.has(t)) {
            problems.push({
              kind: 'invented_event',
              detail: `The reply mentions ${t} ("${line}") but the tool result has nothing at ${t}.`,
            });
          }
        }
      }
    }

    for (const line of draftLines)
      for (const name of unsourced(line, findTimes(line).length > 0)) report(name);

    if (events.length > 0) {
      let cm: RegExpExecArray | null;
      COUNT_RE.lastIndex = 0;
      while ((cm = COUNT_RE.exec(checkedText)) !== null) {
        const raw = cm[1].toLowerCase();
        const n = NUM_WORDS[raw] ?? Number(raw);
        const before = checkedText.slice(Math.max(0, cm.index - 12), cm.index).toLowerCase();
        if (
          /\b(?:and|plus)\s*$/.test(before) ||
          /more\b/.test(checkedText.slice(cm.index, cm.index + 40))
        )
          continue;
        if (Number.isFinite(n) && n !== events.length) {
          problems.push({
            kind: 'wrong_count',
            detail: `The reply says ${cm[1]} ${cm[2]}, the tool result has ${events.length}.`,
          });
        }
      }
      ARABIC_COUNT_RE.lastIndex = 0;
      let am: RegExpExecArray | null;
      while ((am = ARABIC_COUNT_RE.exec(checkedText)) !== null) {
        const n = Number(am[1]);
        if (Number.isFinite(n) && n !== events.length) {
          problems.push({
            kind: 'wrong_count',
            detail: `The reply says ${am[1]} ${am[2]}, the tool result has ${events.length}.`,
          });
        }
      }
    }

    if (events.length > 0 && timedLines.length >= 2 && !PARTIAL_RE.test(checkedText)) {
      const missing = events.filter((_, i) => !mentioned.has(i));
      if (missing.length > 0) {
        problems.push({
          kind: 'dropped_event',
          detail: `${missing.length} of ${events.length} events are missing from the reply: ${missing
            .map((e) => `${e.time} ${e.title}`)
            .join('; ')}.`,
        });
      }
    }
  }

  if (requestedLocale) {
    const locale = verifyReplyLocale(draft, requestedLocale);
    if (locale.verdict === 'mismatch') {
      const dominant = Object.entries(locale.shares).sort((a, b) => b[1] - a[1])[0];
      problems.push({
        kind: 'wrong_locale',
        detail:
          `The reply was requested in ${requestedLocale} ` +
          `(${locale.expectedScripts.join('/')} script) but is written in ` +
          `${dominant?.[0] ?? 'another'} script. Rewrite it in the requested language.`,
      });
    }
  }

  for (const re of PROMISE_PATTERNS) {
    const m = draft.match(re);
    if (m) {
      problems.push({
        kind: 'unperformable_promise',
        detail: `The reply promises "${m[0]}"; the agent has no way to change its own protocols. Say what went wrong and what the user can check instead.`,
      });
      break;
    }
  }

  return problems;
}

export function verifyReply(input: VerifyInput): VerifyResult {
  const max = input.maxExtraRounds ?? MAX_EXTRA_ROUNDS;
  const used = input.extraRoundsUsed ?? 0;
  const problems = checkDraft(input.toolResults, input.draft, input.requestedLocale);
  if (problems.length === 0) return { ok: true, problems, action: 'send' };
  if (used < max) {
    return {
      ok: false,
      problems,
      action: 'retry',
      feedback:
        'Your draft does not match the tool result. Fix only these points, using the tool result as the only source:\n' +
        problems.map((p) => `- [${p.kind}] ${p.detail}`).join('\n'),
    };
  }
  return {
    ok: false,
    problems,
    action: 'cannot_verify',
    replacementReply: cannotVerifyReply(input.draft),
  };
}

export async function gateReply(
  toolResults: ToolResult[],
  firstDraft: string,
  regenerate: (feedback: string, round: number) => Promise<string>,
  maxExtraRounds = MAX_EXTRA_ROUNDS,
): Promise<{ reply: string; rounds: number; result: VerifyResult }> {
  let draft = firstDraft;
  for (let used = 0; ; used++) {
    const result = verifyReply({ toolResults, draft, extraRoundsUsed: used, maxExtraRounds });
    if (result.action === 'send') return { reply: draft, rounds: used, result };
    if (result.action === 'cannot_verify')
      return { reply: result.replacementReply ?? CANNOT_VERIFY_REPLY, rounds: used, result };
    draft = await regenerate(result.feedback ?? '', used + 1);
  }
}
