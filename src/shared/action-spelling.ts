// An action name carries a product prefix, and there are two of them in the tree while the rename
// lands: NOD_ is the old spelling and MUTE_ is the new one. A check that compares the whole string
// stops recognising an action the moment its prefix changes, and a money check that stops
// recognising NOD_pay under its new spelling is a money check that lets the payment through.
//
// So the money checks compare the part after the prefix. Nothing here decides what an action means;
// it only answers whether two names are the same action under different spellings.

const prefixes = Object.freeze(['NOD_', 'MUTE_']);

/** The action's own name, with either product prefix removed. */
export function bareAction(action: string): string {
  for (const prefix of prefixes) {
    if (action.length > prefix.length && action.slice(0, prefix.length).toUpperCase() === prefix)
      return action.slice(prefix.length);
  }
  return action;
}

/** Whether two action names are the same action under either spelling. */
export function sameAction(left: string, right: string): boolean {
  return bareAction(left) === bareAction(right);
}

/** Whether an action is one of these names, whichever spelling each of them carries. */
export function isAnyOf(action: string, names: readonly string[]): boolean {
  const bare = bareAction(action);
  return names.some((name) => bareAction(name) === bare);
}
