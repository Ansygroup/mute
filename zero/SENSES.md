# Zero six-sense frame

Original contract slice in Muse's architecture lane. Senses are small
specialist inputs, skills are methods, agents wrap one sense each,
Blood routes execute/escalate/silence/confirm, and Rust guards scope,
confirmation, verification, and stop.

- Ear: wake gate, directed-at-Mute versus talking to people, dialect
  field, weak-speech escalation. Wake off means mic off.
- Eye: accessibility tree, screen diff, local OCR, element detector,
  vision escalation only. Stop at the first confident local layer.
- Tongue: first sentence streamed, human multilingual voice target,
  interruptible.
- Touch: element ID only, verified diff, instant owner takeover.
- Context: smallest sufficient pack under a character budget, with
  dropped reasons declared.
- Memory: sourced observations, privacy classes, secrets never packed,
  sharing/training off by default in the memory slice.
- No nose.

Measured locally: 6 unit tests, Arabic/dialect/English denominator 8,
secret/weak/budget drops 3/3 in the pack case, people-talk silence,
touch-without-ID confirm, weak-sense escalation.

Limits: no ASR, OCR, TTS, or device-control engine is installed here;
no Arabic WER, Windows, iPhone 11, RAM, or battery proof. Next is one
measured engine wired by Instinct with device evidence.
