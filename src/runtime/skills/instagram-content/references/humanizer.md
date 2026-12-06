Adapted from `ig-human` in instagram-agent-skill by Jake Schincariol (MIT). See ../THIRD_PARTY.md.

# Humanizer

Use [references/slop.md](references/slop.md): stock words and phrases with plain-English replacements, invisible character classes, typographic substitutions and structural tells. Apply it by hand, line by line; do not eyeball. If the owner always uses a word the list strips, keep their word.

## Why this matters more on Instagram than it looks

Captions are short and scripts get said out loud. A written-sounding line in a
600-character caption is a larger share of the text than the same line in an
essay, and a voiceover that nobody could say naturally is obvious in the first
take. The tell here is not a detector flagging the post. The tell is a person
scrolling past something that reads like a brand, or a creator stumbling over
their own script.

## What to fix every time

**1. Invisible characters.** Zero-width spaces and joiners, word joiners, soft
hyphens, byte-order marks, Unicode tag characters, invisible separators,
non-breaking and narrow spaces. A keyboard does not produce these. They survive
copy-paste, they are invisible in every editor, and they are the most
mechanical thing in generated text. Delete every one, including any other Unicode format character.

**2. Typography.** Em dash to comma, en dash to hyphen, curly quotes to
straight, ellipsis to three dots, bullet character to hyphen. The em dash pass
is the one that matters: it collapses the dash to a comma and then cleans up
the double punctuation and orphaned periods that leaves behind.

**3. The slop lexicon.** delve, leverage, robust, seamless, crucial, testament
to, "in today's fast-paced world", plus the Instagram block: "stop scrolling",
"in today's video", "follow for more", "tag someone who needs this", "the
algorithm loves", "run don't walk". Each swapped for a plain word or deleted,
with capitalisation preserved and URLs left untouched.

## What needs judgement

Structural tells get **flagged, not rewritten**, because changing the shape of
a sentence needs judgement:

- "It's not just X, it's Y" and "not only X but also Y"
- Rule-of-three triads
- Rhetorical one-word question lines: "The result?"
- The video preamble: "in this video I'm going to show you"
- Emoji bullet lists
- Three or more shouted words in a row
- Hashtag walls
- Reflex bait: "follow for more", "tag someone who", "double tap if"

That list is your job. Rewrite each flagged line by hand, keeping the meaning,
then score again. This is the part that moves the score from REVIEW to
PASS, and it is the part a script cannot do.

## The five checks

Score five signals 0-100, higher is more human:

| check        | what it measures                                      | machine looks like              |
| ------------ | ----------------------------------------------------- | ------------------------------- |
| BURSTINESS   | sentence-length variation                             | every sentence the same length  |
| SPECIFICITY  | numbers, names, concrete markers per 100 words        | abstract nouns, no figures      |
| SLOP DENSITY | lexicon hits per 100 words                            | stock vocabulary                |
| FINGERPRINT  | invisible chars, em dashes, curly quotes per 1k chars | typographically perfect         |
| VOICE        | contractions, person, structural tells                | no contractions, staged reveals |

The verdict weights the mean at 60% and the **weakest single check** at 40%,
because one signal is enough. PASS needs an overall of 70+ with no check
below 55.

## Say this honestly

These are five local heuristics modelled on the signals public detectors key
on. Nothing is uploaded. They are
**not** GPTZero, Originality, Copyleaks, Winston or Turnitin, nothing calls
those services, and they cannot promise those verdicts. Fixing what they measure
does tend to move those numbers, because they are measuring the same underlying
things. That is the claim. Do not make a bigger one on the owner's behalf, and
do not tell a user their text is undetectable.

## Order of operations

1. Clean the draft: invisible characters, typography, slop words and phrases.
2. Read the structural tells. Rewrite those lines yourself.
3. Score the before and the after with the five checks and show both.
4. If the verdict is not PASS, fix the weakest check and go again. Two rounds is normal. Five means the draft was written by formula, and the fix is a different draft, not more passes.
5. Show the owner the cleaned text and the score. Never the score alone.
