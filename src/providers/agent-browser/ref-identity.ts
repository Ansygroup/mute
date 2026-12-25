/* The ids a snapshot hands out, kept across a re-read.
 *
 * The browser driver mints a ref per element for each snapshot, and a second snapshot mints
 * them again: the same Archive button is e12 at one look and e41 at the next. The model is
 * told about e12 and may still mean it a moment later, so the provider keeps what the ids
 * pointed at and follows them: an id the model already holds resolves to the element it
 * named, whatever ref the driver gave that element this time.
 *
 * The identity of an element is its role, its name, and its ordinal among the elements that
 * share both. It is not a DOM path because the driver does not give one; the ordinal is what
 * keeps the second "Archive" button from inheriting the first one's id. Pure on purpose:
 * every rule here is a function of two snapshots and nothing else. */

export type SnapshotControl = { role: string; name: string };

/** Identity of the nth element that carries this role and name, counting from zero. */
export function elementIdentity(role: string, name: string, ordinal: number): string {
  return `${role}\u0000${name}\u0000${ordinal}`;
}

/**
 * Driver ref → identity, in the order the snapshot returned them, which is document order.
 * Two elements that share a role and a name are told apart by their ordinal.
 */
export function snapshotIdentities(
  controls: Array<[string, SnapshotControl]>,
): Map<string, string> {
  const seen = new Map<string, number>();
  const identities = new Map<string, string>();
  for (const [ref, control] of controls) {
    const key = `${control.role}\u0000${control.name}`;
    const ordinal = seen.get(key) ?? 0;
    seen.set(key, ordinal + 1);
    identities.set(ref, elementIdentity(control.role, control.name, ordinal));
  }
  return identities;
}

export type RefMemory = {
  /** The ref each identity had in the last snapshot. */
  lastRef: Map<string, string>;
  /** A ref the model may still hold → the ref that holds its element now. */
  aliases: Map<string, string>;
};

export const noRefMemory = (): RefMemory => ({ lastRef: new Map(), aliases: new Map() });

/**
 * What the next snapshot means for the ids already handed out.
 *
 * An element that is still there keeps its ref when the driver kept it, and an element whose
 * ref moved leaves an alias from the old ref to the new one, so a step written against the
 * old id still lands on the same element. An element that is gone leaves its alias alone:
 * resolving it fails at the point of use, where the refusal can name the id.
 */
export function rememberRefs(
  memory: RefMemory,
  controls: Array<[string, SnapshotControl]>,
): RefMemory {
  const identities = snapshotIdentities(controls);
  const lastRef = new Map<string, string>();
  const aliases = new Map(memory.aliases);
  for (const [ref, identity] of identities) {
    lastRef.set(identity, ref);
    const before = memory.lastRef.get(identity);
    if (before !== undefined && before !== ref) {
      aliases.set(before, ref);
      // A chain e12 → e41 → e70 must resolve in one hop, not two.
      for (const [older, target] of aliases) if (target === before) aliases.set(older, ref);
    }
  }
  return { lastRef, aliases };
}

/** The ref an id means now, following any re-read that happened since it was given. */
export function currentRef(memory: RefMemory, ref: string): string {
  return memory.aliases.get(ref) ?? ref;
}
