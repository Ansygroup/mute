/* The money guard's decision, as a pure function.

   Two different facts were being treated as one. A page whose text cannot be read is a page nothing
   can judge, and a card must not be filled against it. A page whose text reads fine and carries no
   amount is a page with no total on it - a plain card form, or a step that masks its own values -
   and refusing to fill that refuses work the owner asked for. The guard is the comparison of what
   was approved with what the page says now, and this is that comparison with nothing else in it. */

export type CheckoutRead = { readable: boolean; amounts: ReadonlyMap<string, number> };

export type AmountVerdict =
  | { allow: true }
  | { allow: false; code: 'browser_card_unread' | 'browser_card_no_total' | 'browser_card_total' };

export function checkoutAmountsVerdict(input: {
  /** The document the card was prepared against. */
  approvedDocument: string;
  /** The document the fill is about to run against. */
  document: string;
  approved: CheckoutRead;
  current: CheckoutRead;
  /**
   * Whether this step submits a payment, which the caller knows and the reads cannot tell.
   *
   * `readable` says the top document's text came back; it cannot say the total was not in it. A total
   * inside a frame, a canvas, a shadow root or an image gives a readable page with no amount, so two
   * empty maps are not agreement - they are two pages that said nothing. Only the caller can say
   * whether an empty page is a form to fill or a payment nobody could check.
   */
  submits: boolean;
}): AmountVerdict {
  if (input.approvedDocument !== input.document)
    return { allow: false, code: 'browser_card_total' };
  // Nothing here can say what the page charges, so nothing is filled against it.
  if (!input.approved.readable || !input.current.readable)
    return { allow: false, code: 'browser_card_unread' };
  /*
   * Nothing on either side. A fill is allowed, because a form with no price on it is a form to fill.
   * A submission is not: "the page charges nothing" and "Mute could not read what the page charges"
   * are the same fact to the owner, and the second one must never be filled. They are not the same
   * fact to whoever reads the refusal, so this one has its own code and its own sentence: the text
   * was read, and there was no total in it.
   */
  if (!input.approved.amounts.size && !input.current.amounts.size)
    return input.submits ? { allow: false, code: 'browser_card_no_total' } : { allow: true };
  // A total that appeared or vanished is exactly the change this guard exists to catch.
  if (!input.approved.amounts.size || !input.current.amounts.size)
    return { allow: false, code: 'browser_card_total' };
  for (const [amount, count] of input.current.amounts)
    if (count > (input.approved.amounts.get(amount) ?? 0))
      return { allow: false, code: 'browser_card_total' };
  return { allow: true };
}
