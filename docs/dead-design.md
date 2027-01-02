# Dead design: what may be deleted, and what only looks dead

The designs conflict because the same thing is written more than once. Removing the older copy is the
fix, but the removal is only safe when the thing is provably not drawn. These are the rules, in the
order they have to be applied.

## 1. A scan that cannot tell a library's class from an orphan must never delete alone

A grep over our markup finds nothing for `.epr-cat-btn` and nothing for `.ProseMirror`. Both are
alive: the emoji picker and the editor apply those classes themselves, at runtime, from code we do
not write. The scan measured our markup and reported on the whole page.

So a dead-class scan is a **list of candidates, never a work order**. It may name a class; it may not
justify deleting it. The same holds for any scan whose output is "nothing references this": it is
evidence about the thing that was searched, not about the thing that was found.

## 2. A class is dead only when one of these is true, and it is written down which

- **Overridden everywhere.** A later rule sets every declaration this one sets, on the same element.
  That is provable: name the winning selector, and show the render is unchanged before and after -
  the pixel comparison is the proof, not the reading.
- **Owned by no one.** The class appears in no markup, no template string, no `data-` attribute, no
  library's own stylesheet, and the element that would carry it is not rendered on any route.
- **Superseded by a named replacement.** The replacement is in the same commit, and the old thing is
  gone rather than kept beside it.

Anything else stays, with the reason written in the commit message.

## 3. Check the runtime shapes before believing the grep

Three ways a class is used that a plain text search misses:

- **Built from parts:** `is-${state}`, `data-state='working'`, `aria-*` selectors. Search the parts.
- **Applied by a library:** a prefix such as `epr-`, `ProseMirror`, `cm-`. Look the prefix up in the
  dependency's own stylesheet before calling the class unused.
- **Reached only through a route:** a page that is not mounted yet still renders its classes when it
  is. A component nothing imports is not the same as a class nothing uses.

## 4. A measure that moves is not a deletion

Deleting a rule and exempting it from a count look the same in the number and are not the same act.
Every removal is reported as **was / is / what left and why**, and an exemption is a permission to
keep something old, which means the rules are wrong and the exemption is the debt, not the fix.

## 5. One vocabulary, or two designs

The same rule written twice is the same as two designs, and the older copy always wins somewhere.
Words, precedence, a colour, a disc, a document: one file each, read by every app, or a check that
fails when the copies disagree. A copy that nothing can compare is a copy that will drift.

## 6. Nothing ships that would do nothing

An inert chevron, a row that opens an empty page, a control with no action, a picture that is not the
face: these are not clutter, they are promises the product breaks. If a thing cannot act, it says so
or it is not drawn.
