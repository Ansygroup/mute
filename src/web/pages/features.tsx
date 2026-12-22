import { useEffect, useState } from 'react';
import { Sparkles } from '../components/icons';
import { api } from '../lib/api';

type LiveData = { label: string; lines: string[] } | null;

function useLive(fetcher: () => Promise<string[]>, label: string): LiveData {
  const [data, setData] = useState<LiveData>(null);
  useEffect(() => {
    let alive = true;
    fetcher()
      .then((lines) => {
        if (alive) setData({ label, lines });
      })
      .catch(() => {
        if (alive) setData(null);
      });
    return () => {
      alive = false;
    };
  }, []);
  return data;
}

async function fetchPrayerTimes(): Promise<string[]> {
  const res = await fetch(
    'https://api.aladhan.com/v1/timingsByCity?city=Cairo&country=Egypt&method=5',
  );
  const json = (await res.json()) as { data?: { timings?: Record<string, string> } };
  const t = json.data?.timings ?? {};
  return ['Fajr', 'Dhuhr', 'Asr', 'Maghrib', 'Isha'].map((name) => `${name}: ${t[name] ?? '?'}`);
}

async function fetchWeather(): Promise<string[]> {
  const c = await api<{ location: string; tempC: number; description: string; humidity: number }>(
    '/api/weather?location=Cairo',
  );
  return [`${c.location}: ${c.tempC}°C, ${c.description}, humidity ${c.humidity}%`];
}

async function fetchHn(): Promise<string[]> {
  const res = await fetch('https://hacker-news.firebaseio.com/v0/topstories.json');
  const ids = ((await res.json()) as number[]).slice(0, 3);
  const titles = await Promise.all(
    ids.map(async (id) => {
      const r = await fetch(`https://hacker-news.firebaseio.com/v0/item/${id}.json`);
      const item = (await r.json()) as { title?: string };
      return item.title ?? '';
    }),
  );
  return titles.filter(Boolean);
}

const cardStyle = {
  border: '1px solid var(--border)',
  borderRadius: 12,
  padding: 18,
  background: 'var(--surface)',
} as const;

function LivePreview({ title, data }: { title: string; data: LiveData }) {
  return (
    <div style={cardStyle}>
      <strong>{title}</strong>
      {data ? (
        <ul style={{ margin: '8px 0 0', paddingLeft: 18, fontSize: 14 }}>
          {data.lines.map((line) => (
            <li key={line}>{line}</li>
          ))}
        </ul>
      ) : (
        <p style={{ fontSize: 13, color: 'var(--text-secondary)', margin: '8px 0 0' }}>loading…</p>
      )}
    </div>
  );
}

export const features: {
  name: string;
  command: string;
  description: string;
  hidden?: true;
}[] = [
  {
    name: 'Daily briefing',
    command: 'node scripts/daily-briefing.mjs --city Cairo',
    description:
      'Morning summary: date, live weather (wttr.in, free) and open tasks from a notes file.',
  },
  {
    name: 'Prayer times',
    command: 'node scripts/prayer-times.mjs',
    description:
      'Daily prayer times with the Hijri date, via the free aladhan.com API. Defaults to Cairo.',
  },
  {
    name: 'Quran verse of the day',
    command: 'node scripts/quran-verse.mjs',
    description:
      'A verse a day (Uthmani text + English translation) from the free alquran.cloud API.',
  },
  {
    name: 'Hijri date',
    command: 'node scripts/hijri-date.mjs',
    description: 'Offline Gregorian-to-Hijri conversion (tabular calendar, no API needed).',
  },
  {
    name: 'Quick note',
    command: 'node scripts/quick-note.mjs add "idea"',
    description: 'One-second note capture: add, list and search timestamped one-line notes.',
  },
  {
    name: 'Currency convert',
    command: 'node scripts/currency-convert.mjs --amount 100 --from USD --to EGP',
    description: 'Live exchange rates for 160+ currencies via the free open.er-api.com feed.',
  },
  {
    name: 'Arabic pack',
    command: 'src/runtime/skills/arabic-pack',
    description: 'Arabic-first answers: RTL formatting, Hijri dates, Arabic weekday names.',
  },
  {
    name: 'Context7 app',
    command: 'src/apps/context7',
    description:
      'MCP app that pulls up-to-date library documentation into chats (free Context7 API).',
  },
  {
    name: 'Local voice',
    command: 'src/providers/local-voice',
    description:
      'Free offline speech: whisper.cpp for speech-to-text and piper for text-to-speech.',
  },
  {
    name: 'Pomodoro',
    command: 'node scripts/pomodoro.mjs --work 25 --break 5',
    description: 'Focus session planner with work/break cycles and clock times. Fully offline.',
  },
  {
    name: 'Adhkar',
    command: 'node scripts/adhkar.mjs --morning',
    description: 'Morning and evening remembrances (Hisn al-Muslim), built-in and offline.',
  },
  {
    name: 'Habit tracker',
    command: 'node scripts/habits.mjs add "reading"',
    description: 'Daily habit check-ins with streaks, stored locally as JSON. Fully offline.',
  },
  {
    name: 'Expense tracker',
    command: 'node scripts/expenses.mjs add 250 أكل',
    description: 'Log spending with categories and totals (EGP default), stored locally as JSONL.',
  },
  {
    name: 'Hadith of the day',
    command: 'node scripts/hadith.mjs',
    description: 'A curated authentic hadith a day with its source. Built-in and offline.',
  },
  {
    name: 'Quick translate',
    command: 'node scripts/translate.mjs "مرحبا"',
    description:
      'Arabic <-> English translation with auto-detected direction, via the free MyMemory API.',
  },
  {
    name: 'HN top',
    command: 'node scripts/hn-top.mjs --n 10',
    description: 'Top Hacker News stories with scores and links, via the official free HN API.',
    hidden: true,
  },
  {
    name: 'Summarize URL',
    command: 'node scripts/summarize-url.mjs "https://..."',
    description: 'Extractive TLDR of any article link: title plus key sentences, no key needed.',
  },
  {
    name: 'Reminders',
    command: 'node scripts/remind.mjs add "call mom" --in 30m',
    description: 'Time-based reminders with due/upcoming list, stored locally as JSON.',
  },
  {
    name: 'Word of the day',
    command: 'node scripts/word-of-day.mjs',
    description: 'An English word a day with Arabic meaning and example, curated and offline.',
  },
  {
    name: 'Next prayer',
    command: 'node scripts/next-prayer.mjs',
    description: 'The next prayer with a live countdown, in Arabic; wraps to Fajr after Isha.',
  },
  {
    name: 'Price watch',
    command: 'node scripts/price-watch.mjs check "سماعة" --price 850',
    description:
      'Track product prices: record checks, see the trend and lowest price, get told when the target is hit.',
  },
  {
    name: 'SEO check',
    command: 'node scripts/seo-check.mjs https://example.com/post',
    description:
      'Check a page’s title, description, canonical, Open Graph and Twitter tags; idea from MIT metascraper.',
  },
  {
    name: 'Agent crew',
    command: 'node scripts/crew-run.mjs plan "موضوع بحث"',
    description:
      'Run a small agent crew (researcher, writer, reviewer) with chained steps; idea from MIT crewAI.',
  },
  {
    name: 'Self-critique',
    command: 'node scripts/reflect.mjs check --file draft.txt',
    description:
      'Draft → mechanical critique → revise loop for better writing; idea from MIT Reflexion.',
  },
  {
    name: 'Prompt playbook',
    command: 'node scripts/prompt-check.mjs check --file prompt.md',
    description:
      'Prompt-engineering rules, template and checker; ideas from MIT dair-ai Prompt-Engineering-Guide.',
  },
  {
    name: 'Design standard',
    command: 'node scripts/design-check.mjs check --dir site/',
    description:
      'Premium website-design standard with an automated checker for budgets and accessibility basics.',
  },
  {
    name: 'Icon library',
    command: 'node scripts/icon-get.mjs get heart star --dir assets/icons',
    description:
      'Fetch lucide SVG icons (ISC license) for landing pages, with vendored-icon listing.',
  },
  {
    name: 'Agent memory',
    command: 'node scripts/memory-note.mjs add "يفضل القهوة سادة"',
    description:
      'Persistent memory notes: add, search, forget user facts; idea from Apache-2.0 mem0.',
  },
  {
    name: 'RAG chunker',
    command: 'node scripts/chunk-text.mjs --file doc.md',
    description:
      'Split long documents into overlapping chunks for retrieval; idea from MIT LangChain.',
    hidden: true,
  },
  {
    name: 'Doc search',
    command: 'node scripts/doc-search.mjs --dir docs/ "قهوة"',
    description: 'Ranked keyword search over local documents with TF-IDF; idea from MIT lunr.js.',
  },
  {
    name: 'Spec kit',
    command: 'node scripts/spec-init.mjs new "ميزة-جديدة"',
    description:
      'Spec-driven development scaffolds (spec, plan, tasks) with a checker; idea from MIT spec-kit.',
    hidden: true,
  },
  {
    name: 'Design review',
    command: 'node scripts/design-review.mjs check --dir site/',
    description:
      'Agent-style design review (hierarchy, spacing, focus styles); idea from Apache-2.0 elephant-goldfish.',
    hidden: true,
  },
  {
    name: 'Lead score',
    command: 'node scripts/lead-score.mjs score --seo 1 --conversion 0.8',
    description:
      'Score prospect businesses 0-100 with classification; from the NEXORA scoring model.',
    hidden: true,
  },
  {
    name: 'Link check',
    command: 'node scripts/link-check.mjs check --dir site/',
    description: 'Find and verify links in pages, report broken ones; idea from Apache-2.0 lychee.',
    hidden: true,
  },
  {
    name: 'Slide deck',
    command: 'node scripts/slides-build.mjs --file deck.md --out deck.html --rtl',
    description:
      'Markdown deck to a static HTML slideshow with keyboard nav; idea from MIT Slidev.',
  },
  {
    name: 'Changelog',
    command: 'node scripts/changelog-gen.mjs --since HEAD~10',
    description:
      'Group git history into a changelog by change type; idea from ISC conventional-changelog.',
  },
  {
    name: 'Web design studio',
    command: 'skills read studio-orchestrator',
    description:
      'Thirteen-skill web design and engineering studio with an orchestrator flow and acceptance criteria, from the owner-provided skill pack.',
  },
  {
    name: 'Meeting notes',
    command: 'node scripts/meeting-notes.mjs --file notes.txt',
    description:
      'Turn a meeting transcript into a summary with decisions and action items; idea from MIT omi.',
  },
  {
    name: 'Cron explain',
    command: 'node scripts/cron-explain.mjs "*/15 9-17 * * 1-5" --next 3',
    description:
      'Explain a cron expression in plain language and list upcoming run times; idea from MIT node-cron.',
  },
  {
    name: 'Cheatsheet',
    command: 'node scripts/cheatsheet.mjs git',
    description:
      'Concise cheatsheets for common commands, bundled and offline; idea from CC-BY tldr-pages.',
  },
  {
    name: 'Code stats',
    command: 'node scripts/code-stats.mjs .',
    description:
      'Count lines of code by language with a summary report; idea from MIT/Apache tokei.',
  },
  {
    name: 'JSON fix',
    command: 'node scripts/json-fix.mjs --file broken.json',
    description:
      'Repair malformed JSON from model output instead of retrying; idea from ISC jsonrepair.',
  },
  {
    name: 'Self-improve',
    command: 'node scripts/skill-learn.mjs save --task "مهمة" --prompt "..." --score 4',
    description: 'Log and recall the best-scoring prompts per task; idea from MIT Hermes Agent.',
  },
  {
    name: 'Upstream sync',
    command: 'node scripts/upstream-sync.sh',
    description: 'Reports how far Mute is behind upstream and lists missing upstream commits.',
  },
];

export const visibleFeatures = features.filter((feature) => !feature.hidden);

const livePreviews: { title: string; fetcher: () => Promise<string[]>; hidden?: true }[] = [
  { title: 'Prayer times (Cairo)', fetcher: fetchPrayerTimes },
  { title: 'Weather', fetcher: fetchWeather, hidden: true },
  { title: 'Top Hacker News', fetcher: fetchHn, hidden: true },
];

function LiveCard({ title, fetcher }: { title: string; fetcher: () => Promise<string[]> }) {
  const data = useLive(fetcher, title);
  return <LivePreview title={title} data={data} />;
}

export function Features() {
  useEffect(() => {
    const previousTitle = document.title;
    document.title = 'Features · Mute';
    return () => {
      document.title = previousTitle;
    };
  }, []);
  return (
    <div style={{ padding: '32px 40px', overflowY: 'auto', height: '100%' }}>
      <h1 style={{ fontSize: 24, marginBottom: 4 }}>New in Mute</h1>
      <p style={{ color: 'var(--text-secondary)', marginTop: 0 }}>
        Features added on top of the upstream project. All free and local-friendly.
      </p>
      <h2 style={{ fontSize: 16, margin: '20px 0 4px' }}>Live right now</h2>
      <div
        style={{
          display: 'grid',
          gridTemplateColumns: 'repeat(auto-fill, minmax(300px, 1fr))',
          gap: 16,
          marginTop: 12,
          marginBottom: 8,
        }}
      >
        {livePreviews
          .filter((preview) => !preview.hidden)
          .map((preview) => (
            <LiveCard key={preview.title} title={preview.title} fetcher={preview.fetcher} />
          ))}
      </div>
      <div
        style={{
          display: 'grid',
          gridTemplateColumns: 'repeat(auto-fill, minmax(300px, 1fr))',
          gap: 16,
          marginTop: 20,
        }}
      >
        {visibleFeatures.map((feature) => (
          <div
            key={feature.name}
            style={{
              border: '1px solid var(--border)',
              borderRadius: 12,
              padding: 18,
              background: 'var(--surface)',
            }}
          >
            <div style={{ display: 'flex', alignItems: 'center', gap: 8, marginBottom: 6 }}>
              <Sparkles size={16} />
              <strong>{feature.name}</strong>
            </div>
            <p style={{ fontSize: 14, margin: '0 0 10px' }}>{feature.description}</p>
            <code
              style={{
                fontSize: 12,
                background: 'var(--surface-subtle)',
                padding: '4px 8px',
                borderRadius: 6,
                display: 'block',
                overflowX: 'auto',
              }}
            >
              {feature.command}
            </code>
          </div>
        ))}
      </div>
    </div>
  );
}
