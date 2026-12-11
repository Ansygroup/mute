/**
 * What a published leaderboard says about the models this app can reach.
 *
 * The table is data in `model-ranking.json`, not logic: it can be refreshed from the source without
 * touching the code that would ever read it. Every row carries how it was read and what it is worth,
 * and a row that is not the same model the catalogue serves carries no number at all.
 *
 * The source publishes one intelligence index plus cost and time per task. It does not separate
 * reasoning from instruction following from latency, so nothing here claims a per-class ranking: a
 * reader gets the matched rows and their numbers, and the class note says what the source does not
 * cover.
 */

export type RankingStatus = 'matched' | 'not-a-match' | 'unknown';

export interface RankingRow {
  provider: string;
  model: string;
  sourceRow?: string;
  status: RankingStatus;
  intelligence?: number;
  costPerTaskUsd?: number;
  timePerTaskMinutes?: number;
  firstAnswerTokenSeconds?: number;
  /** What the row cannot establish about our model, kept on the row rather than in a report. */
  limits?: string[];
  note?: string;
}

export interface RankingSource {
  name: string;
  url: string;
  readAt: string;
  index: string;
  indexVersion: string;
  howRead: string;
  classesSeparated: boolean;
  classNote: string;
}

interface RankingFile {
  source: {
    name: string;
    url: string;
    read_at: string;
    index: string;
    index_version: string;
    how_read: string;
    classes_separated: boolean;
    class_note: string;
  };
  models: RankingRow[];
}

const file = (await import('./model-ranking.json', { with: { type: 'json' } })) as unknown as {
  default: RankingFile;
};

/** The source the table came from, with the date it was read and how. */
export function rankingSource(): RankingSource {
  const source = file.default.source;
  return {
    name: source.name,
    url: source.url,
    readAt: source.read_at,
    index: source.index,
    indexVersion: source.index_version,
    howRead: source.how_read,
    classesSeparated: source.classes_separated,
    classNote: source.class_note,
  };
}

/** What the source says about one catalogue model, or a row marked unknown when it says nothing. */
export function rankingFor(provider: string, model: string): RankingRow {
  const row = file.default.models.find(
    (entry) => entry.provider === provider && entry.model === model,
  );
  if (row) return row;
  return {
    provider,
    model,
    status: 'unknown',
    note: 'No row for this model: it is not on the leaderboard, so its numbers are unknown.',
  };
}

/** The matched rows only, so a number from a variant that is not ours can never be read as ours. */
export function matchedRows(): RankingRow[] {
  return file.default.models.filter((row) => row.status === 'matched');
}
