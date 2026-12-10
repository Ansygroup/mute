# Audio fixtures

Two short recordings, the same length to within a tenth of a second, check that a speech-to-text
pass returns the right words in both languages. The Arabic one is the fixture that matters there,
because the assistant works in Arabic as well as in the client's language. A third, five-minute
recording measures how long a pass takes and how much text it returns on a file long enough for the
time to mean something.

| File     | Length | Source                                                                                                                 | Licence       |
| -------- | ------ | ---------------------------------------------------------------------------------------------------------------------- | ------------- |
| `en.wav` | 4.1 s  | Wikimedia Commons, [File:3thereweresomesAmEng.wav](https://commons.wikimedia.org/wiki/File:3thereweresomesAmEng.wav)   | CC0           |
| `ar.wav` | 4.2 s  | Wikimedia Commons, [File:2021 FIFA Arab Cup-ar.ogg](https://commons.wikimedia.org/wiki/File:2021_FIFA_Arab_Cup-ar.ogg) | Public domain |

The two short files were converted to 16 kHz mono WAV, and the long one to 16 kHz mono Vorbis at
about 27 kbit/s, so a decoder reads them the same way everywhere and they stay small enough to sit
in the repository. None of them was edited in any other way, and the long one is a continuous
recording, not a loop.

**What is not covered:** the accuracy of Arabic text is measured on 4 seconds; the speed is measured
on 5 minutes of English. There is no long Arabic file under a clean licence, so no Arabic timing
number exists and none may be quoted.
