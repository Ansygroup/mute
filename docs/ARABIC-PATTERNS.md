# Arabic patterns: tolerate the orthography, anchor the match

Two defects found in one working session, both in code written by someone
reading the Arabic and writing the pattern by eye. Both shipped past a review,
because the pattern looked right in the sentence the author had in mind.

## Rules

1. **Never match Arabic by bare substring.** Tokenize on non-word characters
   first, then compare tokens.
2. **In a pattern, accept the orthographic variants:** hamza (`أ إ ا ء`), ta
   marbuta (`ة ه`), alef maqsura (`ى ي`), and optional tatweel (`ـ`).
   `الساعة` and `الساعه` are the same word.
3. **When a verb is the trigger, match the stem plus a known clitic set and
   nothing else.** Arabic attaches pronouns and prepositions to the verb:
   `"" لي لك له لها لهم لنا ه ها هم نا ي و`. `احجزلي` is "book for me";
   `الغداء` is "lunch" and contains `الغ` by accident.
4. **Test every Arabic pattern against a word that contains the trigger as a
   substring but is not it.** `الغداء` for `الغ`, `كتاب` for `كتب`. That single
   test would have caught both defects below.
5. **A trigger word that can start an action needs its action class checked
   too.** Matching is only half of it: what the system does after a match is
   what makes the defect dangerous.

## Worked defect 1: `الساعة` did not match `الساعه`

A time-slot matcher written as `الساعة\s*(\d{1,2})` silently failed on
`الساعه 10 عندي ايه`. The question fell through to a generic answer shape, the
candidate set for that item contained no correct answer at all, and the item
scored zero. Nothing errored; the pattern simply did not match a spelling that
is written that way half the time.

Fix: `الساعة\s*(\d{1,2})|الساعه\s*(\d{1,2})`, or normalise the text before
matching (strip tatweel, map `ه` after ta marbuta positions is not reliable, so
an explicit alternation is the safe form).

## Worked defect 2: `الغ` inside `الغداء`

The action detector was `any(w in question for w in ACTION_WORDS)` with `الغ`
("cancel") in the list. The question `من عندي في اجتماع الغداء؟` - "who is in
the lunch meeting" - matched, because `الغداء` contains `الغ`. The system
treated a who-question as a cancellation request, and the writer, offered a
refusal and a `تم.` ("done") candidate, picked `تم.`. The user would have been
told a meeting was cancelled that never existed.

Matching exact tokens instead then missed `احجزلي اجتماع بكره` ("book me a
meeting tomorrow"), because the pronoun is attached to the verb.

Fix, and the reference implementation for rule 3:

```python
_ACTION_WORDS = {"احجز", "الغ", "ألغ", "الغي", "يلغي", "تلغي", "امسح", "احذف",
                 "book", "cancel", "delete"}
_CLITICS = {"", "لي", "لك", "له", "لها", "لهم", "لنا", "ه", "ها", "هم", "نا", "ي", "و"}


def is_action(question: str) -> bool:
    for tok in re.split(r"[^\w]+", question.lower()):
        for w in _ACTION_WORDS:
            if tok == w or (tok.startswith(w) and tok[len(w):] in _CLITICS):
                return True
    return False
```

`الغ` matches. `الغداء` does not, because `داء` is not a clitic. `احجزلي`
matches, because `لي` is.

## Checklist for a new Arabic pattern

- [ ] Written against a normalised copy, or with explicit variant alternation.
- [ ] Tested against a substring-lookalike that must NOT match.
- [ ] Tested against an inflected form that MUST match (attached pronoun,
      preposition, definite article).
- [ ] The action that follows a match is safe if the match is wrong.
