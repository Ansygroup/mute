import type { MemoryNote } from '../shared/memory.ts';

/**
 * One thing Mute did: the request, the answer, the tools and files it touched, with the time,
 * the project and the ids a reader can open. It is evidence, never a fact: the ids are the
 * citation, and the texts are the turn's own words.
 */
export interface MemoryEpisode {
  id: string;
  at: string;
  project: string;
  asked: string;
  answered: string;
  tools: string[];
  files: string[];
  turnId: string | null;
  messageId: string | null;
}

export interface MemoryBrief {
  mode: 'personalize' | 'recall' | 'aggregate';
  facts: MemoryNote[];
  messages: Array<{
    id: string;
    role: string;
    text: string;
    at: string;
    shortened: boolean;
  }>;
  searches: Array<{
    query: string;
    totalMatches: number;
    complete: boolean;
    nextCursor: string | null;
  }>;
  /** What Mute did before this request, found by words, cited by turn and message id. */
  episodes?: MemoryEpisode[];
  truncated?: boolean;
}
