// The surface: one white screen, cards that open in place, and one owner of that state.
//
// The server owns the state and the browser holds a projection of it, so a card opened by voice, a
// Card opened by a tap and a card opened by the agent are the same event with the same result. This
// Module is the contract both sides and the agent's tools share: the intent union, the state, a
// Strict parser for what arrives over the wire, and the one reducer that applies an intent.

/** Who moved the surface. Recorded on every card and on every entry in `closed`. */
export type Initiator = 'owner' | 'agent';

/** A card is either in front of the stack or put away inside it; it is never a page of its own. */
export type CardState = 'open' | 'collapsed';

export interface SurfaceCard {
  id: string;
  /** What kind of card it is: tasks, memory, browser, settings, skills, and so on. */
  kind: string;
  title: string;
  state: CardState;
  /** When this card last changed state, so a reader can say "since when". */
  since: string;
  openedBy: Initiator;
}

export interface ClosedCard {
  card: string;
  at: string;
  initiator: Initiator;
}

export interface SurfaceComposer {
  expanded: boolean;
  draft: string;
  /** True while the composer holds the keyboard. */
  focus: boolean;
  /** Who is typing into it right now, so the owner sees the agent writing as it happens. */
  typing?: Initiator;
}

/** One of the two cursors on the surface: the owner's, and Mute's own. */
export interface SurfaceCursor {
  /** The card the cursor sits on, or null when it sits on the surface itself. */
  card: string | null;
  /** True while the cursor is in the composer rather than on a card. */
  composer: boolean;
  /** When this cursor last moved, so a reader can tell a still cursor from a moving one. */
  at: string;
}

export interface SurfaceState {
  /** Monotonic. Every accepted intent increments it, and a write that read an older one is refused. */
  revision: number;
  /** The card in front of the stack, or null when the surface itself is in front. */
  front: string | null;
  /**
   * The cards he has, in the order he sees them. `close { position }` counts this list, and the
   * Ordinal a card shows is its index here plus one, so ordinals need no second field.
   */
  cards: SurfaceCard[];
  /** What was closed, when, and by whom. Absence from `cards` never means "closed by the owner". */
  closed: ClosedCard[];
  composer: SurfaceComposer;
  /** Two cursors, both visible and distinguishable. Mute moves its own and never the owner's. */
  cursors: { owner: SurfaceCursor; agent: SurfaceCursor };
  updatedAt: string;
}

export type SurfaceIntent =
  | {
      type: 'open';
      card: { id: string; kind: string; title: string };
      expectedRevision: number;
      initiator: Initiator;
    }
  | {
      type: 'openAll';
      cards: Array<{ id: string; kind: string; title: string }>;
      expectedRevision: number;
      initiator: Initiator;
    }
  | {
      type: 'close';
      card?: string;
      /** The ordinal the owner sees, 1-based, resolved against `order`. */
      position?: number;
      expectedRevision: number;
      initiator: Initiator;
    }
  | {
      type: 'cursor';
      who: Initiator;
      card: string | null;
      composer?: boolean;
      expectedRevision: number;
      initiator: Initiator;
    }
  | { type: 'back'; expectedRevision: number; initiator: Initiator }
  | { type: 'focus'; card: string; expectedRevision: number; initiator: Initiator }
  | { type: 'expand'; card: string; expectedRevision: number; initiator: Initiator }
  | { type: 'collapse'; card: string; expectedRevision: number; initiator: Initiator }
  | { type: 'draft'; text: string; expectedRevision: number; initiator: Initiator }
  | { type: 'send'; text: string; expectedRevision: number; initiator: 'owner' };

export type IntentRefusal =
  /** The writer read an older revision; it must re-read rather than overwrite. */
  | 'stale'
  /** No card with that id is open. */
  | 'unknown_card'
  /** Only the owner makes a message happen; the agent may draft, not send. */
  | 'agent_cannot_send'
  /** The owner's cursor is the owner's: Mute moves its own and never his. */
  | 'owner_cursor'
  /** No card at that ordinal. */
  | 'unknown_position'
  /** The intent did not parse. */
  | 'invalid';

export type IntentResult = { ok: true; state: SurfaceState } | { ok: false; reason: IntentRefusal };

/** How many closures the state remembers. Older ones fall off the end. */
export const CLOSED_LIMIT = 20;

const INITIATORS: readonly Initiator[] = ['owner', 'agent'];

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function text(value: unknown): string | undefined {
  return typeof value === 'string' && value.trim() !== '' ? value : undefined;
}

/**
 * A strict parser for what arrives over the wire. It refuses rather than guessing: an unknown
 * `type`, a missing revision, an initiator that is neither side, or a field of the wrong shape all
 * come back as undefined, and the caller answers `invalid` instead of applying half an intent.
 */
export function parseIntent(value: unknown): SurfaceIntent | undefined {
  if (!isRecord(value)) return undefined;
  const type = text(value.type);
  const expectedRevision = value.expectedRevision;
  const initiator = value.initiator;
  if (typeof expectedRevision !== 'number' || !Number.isInteger(expectedRevision)) return undefined;
  if (typeof initiator !== 'string' || !INITIATORS.includes(initiator as Initiator))
    return undefined;
  const who = initiator as Initiator;
  switch (type) {
    case 'open': {
      const card = value.card;
      if (!isRecord(card)) return undefined;
      const id = text(card.id);
      const kind = text(card.kind);
      const title = text(card.title);
      if (!id || !kind || !title) return undefined;
      return { type: 'open', card: { id, kind, title }, expectedRevision, initiator: who };
    }
    case 'close': {
      const card = value.card === undefined ? undefined : text(value.card);
      if (value.card !== undefined && !card) return undefined;
      const position = value.position;
      if (
        position !== undefined &&
        (typeof position !== 'number' || !Number.isInteger(position) || position < 1)
      )
        return undefined;
      return {
        type: 'close',
        card,
        ...(position === undefined ? {} : { position }),
        expectedRevision,
        initiator: who,
      };
    }
    case 'openAll': {
      if (!Array.isArray(value.cards)) return undefined;
      const cards: Array<{ id: string; kind: string; title: string }> = [];
      for (const entry of value.cards) {
        if (!isRecord(entry)) return undefined;
        const id = text(entry.id);
        const kind = text(entry.kind);
        const title = text(entry.title);
        if (!id || !kind || !title) return undefined;
        cards.push({ id, kind, title });
      }
      return { type: 'openAll', cards, expectedRevision, initiator: who };
    }
    case 'cursor': {
      if (value.who !== 'owner' && value.who !== 'agent') return undefined;
      if (value.card !== null && typeof value.card !== 'string') return undefined;
      return {
        type: 'cursor',
        who: value.who,
        card: value.card === null ? null : (text(value.card) ?? null),
        ...(value.composer === undefined ? {} : { composer: Boolean(value.composer) }),
        expectedRevision,
        initiator: who,
      };
    }
    case 'back':
      return { type: 'back', expectedRevision, initiator: who };
    case 'focus':
    case 'expand':
    case 'collapse': {
      const card = text(value.card);
      if (!card) return undefined;
      return { type, card, expectedRevision, initiator: who };
    }
    case 'draft': {
      if (typeof value.text !== 'string') return undefined;
      return { type: 'draft', text: value.text, expectedRevision, initiator: who };
    }
    case 'send': {
      if (typeof value.text !== 'string') return undefined;
      // The type says owner only; an agent's send is parsed and then refused by the reducer, so the
      // Refusal is a recorded fact rather than a parse failure.
      return { type: 'send', text: value.text, expectedRevision, initiator: who };
    }
    default:
      return undefined;
  }
}

export function initialState(now = new Date().toISOString()): SurfaceState {
  return {
    revision: 0,
    front: null,
    cards: [],
    closed: [],
    composer: { expanded: false, draft: '', focus: false },
    cursors: {
      owner: { card: null, composer: false, at: now },
      agent: { card: null, composer: false, at: now },
    },
    updatedAt: now,
  };
}

/** The card in front of the stack, or undefined when the surface itself is in front. */
export function frontCard(state: SurfaceState): SurfaceCard | undefined {
  return state.front ? state.cards.find((card) => card.id === state.front) : undefined;
}

/**
 * Apply one intent. The revision check comes first: a writer that read an older state is refused
 * rather than allowed to overwrite a newer one, and the caller re-reads and tries again.
 */
export function reduce(
  state: SurfaceState,
  intent: SurfaceIntent,
  now = new Date().toISOString(),
): IntentResult {
  if (intent.expectedRevision !== state.revision) return { ok: false, reason: 'stale' };
  if (intent.type === 'send' && intent.initiator === 'agent')
    return { ok: false, reason: 'agent_cannot_send' };

  const next: SurfaceState = {
    ...state,
    revision: state.revision + 1,
    cards: state.cards.map((card) => ({ ...card })),
    closed: state.closed.map((entry) => ({ ...entry })),
    composer: { ...state.composer },
    cursors: { owner: { ...state.cursors.owner }, agent: { ...state.cursors.agent } },
    updatedAt: now,
  };

  const index = (id: string) => next.cards.findIndex((card) => card.id === id);
  const closeCard = (id: string) => {
    const at = index(id);
    if (at < 0) return false;
    next.cards.splice(at, 1);
    next.closed = [{ card: id, at: now, initiator: intent.initiator }, ...next.closed].slice(
      0,
      CLOSED_LIMIT,
    );
    if (next.front === id) next.front = next.cards.at(-1)?.id ?? null;
    return true;
  };

  switch (intent.type) {
    case 'open': {
      const at = index(intent.card.id);
      if (at >= 0)
        next.cards[at] = {
          ...next.cards[at]!,
          state: 'open',
          since: now,
          openedBy: intent.initiator,
        };
      else
        next.cards.push({
          id: intent.card.id,
          kind: intent.card.kind,
          title: intent.card.title,
          state: 'open',
          since: now,
          openedBy: intent.initiator,
        });
      next.front = intent.card.id;
      return { ok: true, state: next };
    }
    case 'openAll': {
      // "وريني كل حاجة": every card he has, in one write, in the order he sees them.
      next.cards = intent.cards.map((card) => ({
        id: card.id,
        kind: card.kind,
        title: card.title,
        state: 'open' as const,
        since: now,
        openedBy: intent.initiator,
      }));
      next.front = intent.cards[0]?.id ?? null;
      return { ok: true, state: next };
    }
    case 'cursor': {
      if (intent.who === 'owner' && intent.initiator === 'agent')
        return { ok: false, reason: 'owner_cursor' };
      next.cursors[intent.who] = {
        card: intent.card,
        composer: Boolean(intent.composer),
        at: now,
      };
      return { ok: true, state: next };
    }
    case 'close': {
      const byPosition =
        intent.position === undefined ? undefined : next.cards[intent.position - 1]?.id;
      if (intent.position !== undefined && !byPosition)
        return { ok: false, reason: 'unknown_position' };
      const id = intent.card ?? byPosition ?? next.front;
      if (!id) return { ok: true, state: next };
      if (!closeCard(id)) return { ok: false, reason: 'unknown_card' };
      return { ok: true, state: next };
    }
    case 'back': {
      // One level, which is the front card. `close` with no id does the same today; they differ
      // When a card is open under another and the owner wants to go under it, which is `close`.
      if (!next.front) return { ok: true, state: next };
      if (!closeCard(next.front)) return { ok: false, reason: 'unknown_card' };
      return { ok: true, state: next };
    }
    case 'focus': {
      if (index(intent.card) < 0) return { ok: false, reason: 'unknown_card' };
      next.front = intent.card;
      return { ok: true, state: next };
    }
    case 'expand':
    case 'collapse': {
      const at = index(intent.card);
      if (at < 0) return { ok: false, reason: 'unknown_card' };
      // Collapsing is card size, not closure: the card keeps its own state and its session alive.
      next.cards[at] = {
        ...next.cards[at]!,
        state: intent.type === 'expand' ? 'open' : 'collapsed',
        since: now,
      };
      return { ok: true, state: next };
    }
    case 'draft': {
      next.composer.draft = intent.text;
      next.composer.typing = intent.initiator;
      next.composer.expanded = true;
      next.composer.focus = true;
      return { ok: true, state: next };
    }
    case 'send': {
      next.composer.draft = '';
      next.composer.typing = undefined;
      next.composer.focus = false;
      return { ok: true, state: next };
    }
  }
}
