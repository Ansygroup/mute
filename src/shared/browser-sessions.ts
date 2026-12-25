/* The live sessions, as data.

   One turn can hold one machine, and the frame draws one numbered panel per session, so the
   numbering and the fallbacks live here where they can be tested without a browser. The rule
   they keep: the grid shows exactly the sessions the read returned, in the order it returned
   them, and a session with no title or no pointer is said in words rather than filled in. */

export type BrowserSession = {
  browserId: string;
  /** What the work is, from the turn that holds it. */
  title: string;
  /** The turn's own status, which is what the panel's sentence is built from. */
  status: string;
  /** The turn the owner has the machine for, when a handoff is open on this session. */
  handoffTurnId?: string;
};

export type NumberedSession = { number: number; session: BrowserSession };

const untitled = 'Untitled work';

/** One entry per session the read returned, numbered from one.
 *
 * A single session is numbered one and gets one panel: the grid never invents a second, and a
 * row without a browser id is not a session at all.
 */
export function numberedSessions(sessions: unknown): NumberedSession[] {
  if (!Array.isArray(sessions)) return [];
  const numbered: NumberedSession[] = [];
  for (const value of sessions) {
    if (!value || typeof value !== 'object') continue;
    const raw = value as Record<string, unknown>;
    const browserId = typeof raw.browserId === 'string' ? raw.browserId.trim() : '';
    if (!browserId) continue;
    const title = typeof raw.title === 'string' ? raw.title.trim() : '';
    const handoff = typeof raw.handoffTurnId === 'string' ? raw.handoffTurnId.trim() : '';
    numbered.push({
      number: numbered.length + 1,
      session: {
        browserId,
        title: title || untitled,
        status: typeof raw.status === 'string' ? raw.status : '',
        ...(handoff ? { handoffTurnId: handoff } : {}),
      },
    });
  }
  return numbered;
}

/** What a panel says when the live stream has not placed a pointer yet. */
export const pointerUnplaced = 'No pointer yet.';

/** Whether this panel is the only one, which is what a single-session read draws. */
export function alone(panels: NumberedSession[]): boolean {
  return panels.length === 1;
}
