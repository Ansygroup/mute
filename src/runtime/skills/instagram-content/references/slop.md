# Slop lexicon

Adapted from `ig-human/slop.json` in instagram-agent-skill by Jake Schincariol (MIT). See ../THIRD_PARTY.md.

Lexicon for the humanizer pass. Replacements are plain-English and keep the sentence grammatical. The last block of each list is Instagram-specific: caption and voiceover slop that does not show up on other platforms. Edit freely - it is meant to be yours.

## Invisible characters (delete)

U+200B ZERO WIDTH SPACE, U+200C ZERO WIDTH NON-JOINER, U+200D ZERO WIDTH JOINER, U+2060 WORD JOINER, U+FEFF ZERO WIDTH NO-BREAK SPACE / BOM, U+00AD SOFT HYPHEN, U+180E MONGOLIAN VOWEL SEPARATOR, U+061C ARABIC LETTER MARK, U+200E LEFT-TO-RIGHT MARK, U+200F RIGHT-TO-LEFT MARK, U+E0000-U+E007F TAG CHARACTERS (invisible ASCII smuggling), U+00A0 NO-BREAK SPACE, U+202F NARROW NO-BREAK SPACE, U+2009 THIN SPACE, U+2007 FIGURE SPACE, U+2003 EM SPACE, U+2002 EN SPACE, U+2063 INVISIBLE SEPARATOR

## Typography

- EM DASH -> `, `
- EN DASH -> `-`
- LEFT SINGLE QUOTE -> `'`
- RIGHT SINGLE QUOTE -> `'`
- LEFT DOUBLE QUOTE -> `"`
- RIGHT DOUBLE QUOTE -> `"`
- HORIZONTAL ELLIPSIS -> `...`
- PRIME -> `'`
- MIDDLE DOT -> `-`
- BULLET -> `-`
- RIGHTWARDS ARROW -> `->`

## Words (find -> replace; empty means delete)

| find                    | replace           |
| ----------------------- | ----------------- |
| delve into              | look at           |
| delve                   | look              |
| dive deep into          | get into          |
| deep dive               | breakdown         |
| leverage                | use               |
| leveraging              | using             |
| utilize                 | use               |
| utilizing               | using             |
| harness                 | use               |
| embark on               | start             |
| foster                  | build             |
| facilitate              | help              |
| showcase                | show              |
| unlock                  | get               |
| elevate                 | improve           |
| streamline              | simplify          |
| spearhead               | lead              |
| underscore              | show              |
| underscores             | shows             |
| cultivate               | build             |
| amplify                 | boost             |
| curate                  | pick              |
| curated                 | picked            |
| empower                 | let               |
| revolutionize           | change            |
| transformative          | big               |
| robust                  | solid             |
| seamless                | clean             |
| seamlessly              | cleanly           |
| pivotal                 | key               |
| crucial                 | important         |
| vital                   | important         |
| comprehensive           | complete          |
| cutting-edge            | new               |
| game-changing           | big               |
| game-changer            | big deal          |
| groundbreaking          | new               |
| unparalleled            | unmatched         |
| invaluable              | useful            |
| meticulous              | careful           |
| meticulously            | carefully         |
| myriad of               | many              |
| myriad                  | many              |
| multifaceted            | complicated       |
| holistic                | whole             |
| bespoke                 | custom            |
| innovative              | new               |
| profound                | big               |
| remarkable              | notable           |
| compelling              | convincing        |
| tapestry                | mix               |
| realm                   | world             |
| landscape               | market            |
| journey                 | process           |
| testament to            | proof of          |
| cornerstone             | base              |
| beacon                  | signal            |
| paradigm                | model             |
| synergy                 | overlap           |
| ecosystem               | system            |
| treasure trove          | pile              |
| plethora of             | lots of           |
| plethora                | lots              |
| arsenal                 | set               |
| north star              | goal              |
| moreover                | also              |
| furthermore             | also              |
| additionally            | also              |
| nevertheless            | still             |
| consequently            | so                |
| thus                    | so                |
| hence                   | so                |
| notably                 |                   |
| importantly             |                   |
| ultimately              | in the end        |
| in essence              | basically         |
| in conclusion           | so                |
| when it comes to        | with              |
| in order to             | to                |
| a wide range of         | many              |
| it is worth noting that | note that         |
| supercharge             | speed up          |
| skyrocket               | raise             |
| unleash                 | release           |
| effortlessly            | easily            |
| captivating             | interesting       |
| stunning                | good              |
| breathtaking            | striking          |
| iconic                  | known             |
| must-have               | worth having      |
| no-brainer              | obvious           |
| hidden gem              | good one          |
| secret sauce            | the actual method |
| ultimate guide          | guide             |
| level up                | improve           |
| hack                    | trick             |

## Phrases (find -> replace; empty means delete)

| find                                 | replace            |
| ------------------------------------ | ------------------ |
| in today's fast-paced world          | right now          |
| in today's digital age               | right now          |
| in the ever-evolving landscape of    | in                 |
| in the ever-changing world of        | in                 |
| let's face it                        |                    |
| here's the thing                     |                    |
| picture this                         |                    |
| imagine a world where                | imagine if         |
| it's no secret that                  |                    |
| we've all been there                 |                    |
| let that sink in                     |                    |
| the choice is yours                  |                    |
| food for thought                     |                    |
| the future is here                   |                    |
| what are your thoughts?              |                    |
| drop a comment below                 |                    |
| at the end of the day                |                    |
| needle-moving                        | useful             |
| move the needle                      | make a difference  |
| a testament to                       | proof of           |
| had the opportunity to               | got to             |
| i am excited to announce             |                    |
| i'm thrilled to share                |                    |
| i am humbled to                      |                    |
| without further ado                  |                    |
| buckle up                            |                    |
| the harsh truth is                   |                    |
| spoiler alert                        |                    |
| read that again                      |                    |
| you're welcome                       |                    |
| save this for later                  |                    |
| who's with me                        |                    |
| stop scrolling                       |                    |
| don't scroll past this               |                    |
| in this video i'm going to show you  |                    |
| in today's video                     |                    |
| watch till the end                   |                    |
| you won't believe                    |                    |
| nobody is talking about this         | few people do this |
| no one is talking about this         | few people do this |
| this changed everything              | this worked        |
| this is your sign to                 |                    |
| little did i know                    |                    |
| fast forward to today                | now                |
| and just like that                   |                    |
| the rest is history                  |                    |
| run don't walk                       |                    |
| trust me on this one                 |                    |
| don't sleep on this                  |                    |
| follow for more                      |                    |
| hit follow for more                  |                    |
| double tap if                        |                    |
| tag someone who needs this           |                    |
| let me know in the comments          |                    |
| share this with someone who needs it |                    |
| the algorithm loves                  | Instagram pushes   |
| beat the algorithm                   | get reach          |
| go viral overnight                   | get reach          |

## Structural tells (flag and rewrite by hand)

- "It's not just X, it's Y": Say the one thing you actually mean. Delete the setup half.
- "Not only X but also Y": Split into two sentences, or drop the weaker half.
- "It isn't about X. It's about Y.": Lead with Y. The reversal is the tell.
- One-word rhetorical question line: Answer it inline instead of staging a reveal.
- "Here's what I learned": State the lesson. Skip the announcement.
- Rule-of-three triad: Two items or four. Three is the model's default rhythm.
- Rocket / fire / bulb / sparkle / dart emoji: One emoji max, and not one of these five.
- Hashtag wall (5+): Three hashtags. LinkedIn stopped rewarding the wall.
- Model self-reference: Delete the sentence.
- Essay-closer opener: A post does not need a conclusion paragraph.
- Reflex engagement bait: Ask a question only you could ask, about the specific thing above it.
- "Stop scrolling" opener: The scroll-stop has to be the claim itself. Asking for attention is the tell that you have not earned it.
- Video preamble ("in this video I'm going to show you"): Delete it and start at the payoff. The first two seconds decide the whole reel.
- Emoji bullet list: Use a hyphen or a line break. Emoji bullets are the single most template-looking thing in a caption.
- Three or more shouted words in a row: Caps are a volume knob, not a highlighter. One word, at most.
- Reflex follow or tag bait: Ask for the one action this post actually earns. The generic ask trains the audience to ignore every ask.
