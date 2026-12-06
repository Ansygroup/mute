# Hook formulas

Adapted from `ig-reel/hooks.json` in instagram-agent-skill by Jake Schincariol (MIT). See ../THIRD_PARTY.md.

26 hook formulas for Reels. A Reel has two hooks that fire at the same time and they are not the same sentence: the first thing you say, and the first thing on screen. The spoken hook has about two seconds. The on-screen hook has about one, because it is read before it is heard. Every formula here carries a template, a filled example, the on-screen version, what it is for, and the way it usually gets ruined. Each formula also carries a `match` regex, so the same vocabulary can name a hook found in the wild and not only write a new one. Walk them in `classify_order`, which is most specific first, case-insensitive.

## Rules

- Write the spoken line and the on-screen line separately. On screen is the shorter, blunter one, six words or fewer, no punctuation it does not need.
- No setup. The video starts at the sentence you would normally reach at second six.
- Say the number. 'A lot' is not a number and neither is 'so much time'.
- The first frame is a hook too. A static talking head at 0:00 with no motion and no text is three hooks wasted.
- If the hook would work for anyone else in your niche, it is not your hook. Put the thing only you can say in it.
- A hook promises something. Deliver it before the halfway mark or the retention you bought gets handed back.

## The 26 formulas

### 1. Cost Confession

- Template: {Specific amount} is what {one mistake} cost me.
- Example: $18,000 is what one missing clause cost me.
- On screen: $18,000 MISTAKE
- Best for: Trust, fast. People finish the videos where you are the one who looks bad.
- Trap: A fake cost. 'It cost me my peace of mind' is not a number and everybody can hear that.

### 2. Negative Command

- Template: Stop {common action}. Do {alternative} instead.
- Example: Stop posting three times a day. Post twice and reply to every comment for an hour.
- On screen: STOP POSTING DAILY
- Best for: Saves and arguments. The imperative gets attention that a statement does not.
- Trap: Telling people to stop doing something nobody does. The habit has to be one the viewer recognises in themselves.

### 3. Nobody Tells You

- Template: Nobody tells you that {uncomfortable truth about the thing they want}.
- Example: Nobody tells you that your first 30 reels are supposed to flop.
- On screen: YOUR FIRST 30 WILL FLOP
- Best for: New audiences. It positions you as the person who says the quiet part.
- Trap: Picking a truth everybody already says. If the comments are agreeing before you finish, it was not a secret.

### 4. The Replacement

- Template: {This thing} replaced {expensive thing} for {price}.
- Example: This $12 tool replaced the editor I was paying $2,000 a month.
- On screen: $2,000 -> $12
- Best for: Demos and tool videos. The price gap does the work.
- Trap: Overstating the replacement. If it replaced 60% of the job, say 60%, or the comments will say it for you.

### 5. Time Collapse

- Template: This used to take me {long time}. It now takes {short time}.
- Example: Proposals used to take me five hours. They take twenty minutes now.
- On screen: 5 HOURS -> 20 MIN
- Best for: Process videos where the payoff is speed. Reads instantly on screen.
- Trap: A ratio nobody believes. 40 hours to 4 seconds gets treated as a lie even when it is true.

### 6. The Receipt

- Template: I {did thing} for {N days}. Here are the actual numbers.
- Example: I posted one reel a day for 60 days. Here is what it did to my DMs.
- On screen: 60 DAYS. REAL NUMBERS.
- Best for: Experiments. Pairs with a screen recording of the real dashboard, which is the whole value.
- Trap: Not showing the screen. A numbers video with no screen recording is a numbers claim.

### 7. Wrong Way, Right Way

- Template: You are doing {thing} wrong, and it is not your fault. {The fix}.
- Example: You are writing captions wrong, and it is not your fault. Instagram hides everything after line one.
- On screen: YOUR CAPTIONS ARE CUT
- Best for: Teaching. The 'not your fault' half stops it reading as an insult, which is what kills this one.
- Trap: Skipping the absolution. 'You are doing it wrong' on its own makes people leave rather than learn.

### 8. Insider Leak

- Template: I spent {N years} {inside the thing}. Here is what we never said out loud.
- Example: I spent six years selling agency retainers. Here is what we never put in the proposal.
- On screen: 6 YEARS INSIDE
- Best for: Authority without a credential slide. Works only if the years are real.
- Trap: Promising a secret and delivering the brochure. The comments are merciless about this one.

### 9. The Steal

- Template: Steal this {artifact}. It took me {time} to get right.
- Example: Steal this four-line follow-up. It took me two years and a lot of dead leads.
- On screen: STEAL THIS
- Best for: Saves and sends, which are the two metrics that move reach the most.
- Trap: The artifact not being on screen. If they cannot screenshot it, there is nothing to steal.

### 10. If This, Then Watch

- Template: If you {specific situation}, this {short time} fixes it.
- Example: If your reels get views and no followers, the next 40 seconds fix it.
- On screen: VIEWS BUT NO FOLLOWERS?
- Best for: Qualifying hard. Fewer people stay, and the ones who do are the ones who buy.
- Trap: A situation so broad it qualifies nobody. 'If you want to grow' is not a situation.

### 11. Numbered With A Favourite

- Template: {N} {things} that {outcome}. Number {k} is the one nobody uses.
- Example: Five caption edits that double saves. Number four is the one nobody does.
- On screen: 5 EDITS. #4 IS THE ONE.
- Best for: Retention through the middle: naming a favourite gives people a reason to stay past three.
- Trap: N above seven. Nobody believes you have nine good ones, and you do not.

### 12. The Objection

- Template: "{Objection they actually say}." Fine. Here is the version that works anyway.
- Example: "I don't want to be on camera." Fine. Here is the faceless version that still sells.
- On screen: "I HATE BEING ON CAMERA"
- Best for: Selling to the people who already said no once.
- Trap: Inventing the objection. Pull it verbatim from a DM or a comment, including the bad grammar.

### 13. Before And After, On Screen

- Template: {Show the old thing}. {Show the new thing}. {One sentence on the lever}.
- Example: This was my profile in March. This is it now. I changed the name field, nothing else.
- On screen: MARCH / NOW
- Best for: Anything visual. The cut between the two frames is the hook, the words are secondary.
- Trap: Three levers. Name one thing that changed or the transformation stops being believable.

### 14. The Callout

- Template: {Specific group}, this is the one you have been ignoring.
- Example: Photographers charging under $2,000: this is the pricing page you have been avoiding.
- On screen: PHOTOGRAPHERS UNDER $2K
- Best for: Cutting a broad audience down to the one that converts. Send rate goes up because people tag each other.
- Trap: A group so large it is not a callout. 'Entrepreneurs' is not a group.

### 15. The Flop Record

- Template: My first {N} {attempts} did nothing. Here is what changed on {N+1}.
- Example: My first 47 reels averaged 300 views. Number 48 did 400,000. One thing was different.
- On screen: 47 FLOPS, THEN THIS
- Best for: People at the start, which is most of the audience. High comment rate.
- Trap: Making the change sound like luck. If the answer is 'I got lucky', there is no video.

### 16. The Verbatim Question

- Template: "{Question exactly as it was asked}" - I get this every week.
- Example: "How do I post consistently without hating it?" I get this one every week.
- On screen: ASKED EVERY WEEK
- Best for: Search. A question typed the way people type it is what Instagram search is matching against.
- Trap: Tidying the question up. The value is that it is in their words, typos and all.

### 17. Head To Head

- Template: {A} versus {B}. I ran both for {time} and one of them was not close.
- Example: Carousels versus reels. I ran both for 90 days and it was not close.
- On screen: CAROUSELS vs REELS
- Best for: Comments. People arrive already holding an opinion, which is the point.
- Trap: Refusing to pick. A comparison with a diplomatic ending is a video with no ending.

### 18. Cold Open Demo

- Template: {Start mid-action, already doing the thing.} Watch what this does.
- Example: Watch what happens when I paste a competitor's caption into this.
- On screen: WATCH THIS
- Best for: Screen recordings and anything with a visible result. No setup at all, the hand is already moving.
- Trap: A result that takes twelve seconds to arrive. If the payoff is slow, cut to it and show the wait afterwards.

### 19. The Deadline

- Template: {Thing} changes on {date}. Do {action} before then.
- Example: Your top nine grid crops change the second you post a reel. Fix the covers first.
- On screen: BEFORE YOU POST AGAIN
- Best for: Urgency that is real. Platform changes, seasonal windows, policy updates.
- Trap: Manufactured urgency. One fake deadline and every future one is discounted.

### 20. Permission

- Template: You do not need {the thing everyone says you need}.
- Example: You do not need a niche. You need one person you can name.
- On screen: YOU DON'T NEED A NICHE
- Best for: Relief. Very high save rate, because it removes a blocker rather than adding a task.
- Trap: Removing the blocker and putting nothing in its place. The second half is the whole video.

### 21. Mid-Sentence Start

- Template: {...and that is when {the turn}.}
- Example: ...and that is when the client asked for the money back. Three days after approving it.
- On screen: HE ASKED FOR A REFUND
- Best for: Stories. Starting mid-scene makes the viewer feel they arrived late, which is a reason to stay.
- Trap: Never going back to fill in the gap. Deliver the setup by second eight or it reads as a mistake.

### 22. Contrarian Flip

- Template: {Well-known saying, inverted.}
- Example: Nice guys finish first.
- On screen: NICE GUYS FINISH FIRST
- Best for: Comments. The viewer has to stop and check whether they misheard you.
- Trap: Flipping a saying nobody says. The original has to be a reflex, or the inversion is just a sentence.

### 23. The Statistic

- Template: {N}% of {group} {surprising fact}.
- Example: 33% of high school graduates never read another book.
- On screen: 33% NEVER READ AGAIN
- Best for: Sends. A number a person can repeat at dinner gets sent to somebody.
- Trap: A statistic you cannot source. Say where it came from in the video or do not use it.

### 24. The Reveal

- Template: This is the new {thing}.
- Example: This is the new Sony point and shoot, and it fixes the one thing I hated.
- On screen: THE NEW ONE
- Best for: Anything physical or visual. The object is the hook and the words are captions on it.
- Trap: Holding the thing up without saying what it changes. A reveal with no stake is an advert.

### 25. Someone Else's Result

- Template: There was one {person} who {outcome} in {time}.
- Example: There was one creator who grew a million subscribers in a single month.
- On screen: 1M SUBS IN ONE MONTH
- Best for: Proof when the user does not have their own number yet. Third-person is allowed if it is true.
- Trap: No name and no link. An anonymous miracle is a rumour.

### 26. The Superlative

- Template: The {fastest / biggest / only} {thing} is {the answer}.
- Example: The fastest way to get confident is to build evidence you cannot argue with.
- On screen: THE FASTEST WAY
- Best for: One-claim videos with no story attached. It is the most common shape in the wild and the easiest to write badly.
- Trap: A superlative with a soft answer. If the second half is 'consistency', you have said nothing and the comments will tell you.
