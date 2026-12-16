---
name: instagram-content
description: Draft Instagram posts, Reels and captions; never sends a message to a person (that is outbound-messages). Covers Reel scripts and hooks, carousels, stories, a weekly plan, profile and bio, replies to comments on the owner's own posts, repurposing and a post audit, plus a humanizer pass. Drafts only; never posts, follows or messages.
---

# Instagram content

Write Instagram material the owner reviews and posts themselves. Every result is a draft in chat or a file in the task folder.

## Never

- Post, schedule, like, follow, comment or send a DM, and never log in to Instagram or ask for a password. Instagram app tools stay off unless the owner asks for that exact action in this turn.
- Scrape feeds, profiles or comments with a browser. Work from what the owner pastes, uploads or links you can open as plain pages.
- Write cold outreach. Replies go only to people who wrote first.
- Invent numbers, clients, results, reviews, prices or timelines. Use the owner's facts; leave `{{owner fact}}` and flag it when one is missing.

## Pick the procedure

Read one reference with `skills read` and `file`, then follow it.

| Task                                                | Reference                                                             |
| --------------------------------------------------- | --------------------------------------------------------------------- |
| Reel script, hook, voiceover, beat sheet            | references/reel.md, with references/hooks.md for the 26 hook formulas |
| Caption, hashtags, alt text                         | references/caption.md                                                 |
| Make a draft sound human, remove AI tells           | references/humanizer.md, with references/slop.md                      |
| Carousel                                            | references/carousel.md                                                |
| Stories                                             | references/story.md                                                   |
| Weekly content plan                                 | references/plan.md                                                    |
| Profile name, bio, highlights                       | references/profile.md                                                 |
| Turn one piece into several                         | references/repurpose.md                                               |
| Replies to comments on the owner's posts            | references/replies.md                                                 |
| What worked in past posts (owner-supplied insights) | references/audit.md                                                   |

## Defaults

- Voice: read `instagram/voice.md` in the task folder if it exists; otherwise infer it from the owner's own posts or ask for three, then save it there.
- Run the humanizer pass on every script, caption and reply before showing it.
- Safe zone for 1080x1920 Reels and stories: no text in the top 230 px, below y=1440 or in the right 230 px. Use the owner's stricter zones when given.
- Finish with the copy-ready text, the checks you ran and their results, and anything still missing from the owner.

Adapted from instagram-agent-skill by Jake Schincariol (MIT). See THIRD_PARTY.md.
