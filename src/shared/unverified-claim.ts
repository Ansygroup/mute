// A turn can finish with a claim it could not stand behind: the reply says something happened and
// The runtime found no confirmed action, or a file the reply names is not there. The turn row keeps
// The claims, and until now nothing read them: the owner saw "Turn finished without a confirmed
// Action" and never what the claim was, which is the one thing that would let him judge it.

export interface UnverifiedClaim {
  claims: string[];
  toolCalls?: number;
}

/** The stored claim as a view, or undefined when there is nothing to say. */
export function unverifiedClaimView(raw: unknown): UnverifiedClaim | undefined {
  if (typeof raw !== 'string' || !raw.trim()) return undefined;
  let parsed: unknown;
  try {
    parsed = JSON.parse(raw);
  } catch {
    // A row written before the shape was an object still holds a sentence worth showing.
    return { claims: [raw.trim()] };
  }
  if (!parsed || typeof parsed !== 'object') return undefined;
  const value = parsed as { kind?: unknown; claims?: unknown; toolCalls?: unknown };
  /*
   * A gave-up row is the turn admitting it did not do the work. It carries claims too, so without
   * this it would be read as an unverified claim and take the sentence that belongs to a different
   * fact: the turn already has its own line for giving up, and the reply already says what did not
   * happen, so naming the admission here would say the same bad news twice in two shapes.
   */
  if (value.kind === 'gave-up') return undefined;
  const claims = Array.isArray(value.claims)
    ? value.claims.filter(
        (claim): claim is string => typeof claim === 'string' && claim.trim() !== '',
      )
    : [];
  if (claims.length === 0) return undefined;
  const toolCalls = typeof value.toolCalls === 'number' ? value.toolCalls : undefined;
  return { claims, ...(toolCalls === undefined ? {} : { toolCalls }) };
}

/** One sentence for the message and for the turn's own event line, so both say the same thing. */
export function unverifiedClaimLine(claim: UnverifiedClaim): string {
  const named = claim.claims.map((item) => item.trim()).filter(Boolean);
  if (named.length === 0) return 'Finished without a confirmed action.';
  return `Finished without a confirmed action: ${named.join('; ')}.`;
}
