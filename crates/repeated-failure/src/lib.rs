//! The repeated-failure guard's counting table: how many times the same coded failure of one tool
//! has come back, and whether that is now enough to stop the turn.
//!
//! This crate is the table, not the whole guard. The key a failure is counted under is built by the
//! caller (`src/runtime/repeated-failure.ts`), because deciding whether a failure is the world's
//! answer or the model's own mistake is a rule about error shapes, and two implementations of that
//! would be two chances to disagree. What lives here is the part that must never be guessed twice:
//! the threshold, the per-tool streak, and the reset.
//!
//! `src/runtime/repeated-failure.ts` holds the same table for a build with no addon, and both read
//! `tests/fixtures/repeated-failure-cases.json`, so a change to one that the other does not share
//! fails a test instead of drifting.
//!
//! The mechanism - count a failure that comes back unchanged, act on the repeat rather than on
//! activity - is TokenEconomizer's loop guard (`tokeneconomizer/loopguard/rules.py`, MIT, Copyright
//! (c) 2026 Microsoft) at commit 7cdeb264383e9600445b1d86a6d5a4304a540ead. Nothing is adopted from
//! it but the idea.

/// Identical coded failures of one tool before the turn stops.
///
/// Three, because a fourth attempt on the same coded failure has bought nothing the first three did
/// not. The invalid-call path keeps its own budget of five, because a malformed call is the model's
/// own mistake and the error carries the schema it needs.
pub const STOP_AFTER: u32 = 3;

struct Streak {
    key: String,
    tool: String,
    count: u32,
}

/// One turn's failures. Updated as each call returns, read once when the turn decides to go on.
#[derive(Default)]
pub struct Guard {
    streaks: Vec<Streak>,
    stopped: bool,
}

impl Guard {
    pub fn new() -> Self {
        Self::default()
    }

    /// One failed call, under the key the caller built for it. Returns how many times that key has
    /// now failed in a row.
    pub fn failed(&mut self, key: &str, tool: &str) -> u32 {
        let at = match self.streaks.iter().position(|streak| streak.key == key) {
            Some(at) => at,
            None => {
                self.streaks.push(Streak {
                    key: key.to_string(),
                    tool: tool.to_string(),
                    count: 0,
                });
                self.streaks.len() - 1
            }
        };
        let streak = &mut self.streaks[at];
        streak.count += 1;
        let count = streak.count;
        if count >= STOP_AFTER {
            self.stopped = true;
        }
        count
    }

    /// A successful call means whatever wall this tool was hitting is behind it.
    pub fn succeeded(&mut self, tool: &str) {
        self.streaks.retain(|streak| streak.tool != tool);
    }

    /// The owner's own words start the attempt again, so the count starts again with them.
    pub fn reset(&mut self) {
        self.streaks.clear();
        self.stopped = false;
    }

    /// Whether this turn has reached the stop threshold on one failure.
    pub fn stopped(&self) -> bool {
        self.stopped
    }

    /// How many times this key has now failed. The sentence the owner reads names it.
    pub fn count_for(&self, key: &str) -> u32 {
        self.streaks
            .iter()
            .find(|streak| streak.key == key)
            .map(|streak| streak.count)
            .unwrap_or(0)
    }
}

#[cfg(feature = "node")]
mod node {
    use napi_derive::napi;

    /// What the addon answers: how many times this failure has now repeated.
    #[napi(object)]
    pub struct Outcome {
        pub count: u32,
    }

    #[napi]
    pub struct RepeatedFailure {
        inner: crate::Guard,
    }

    #[napi]
    impl RepeatedFailure {
        #[napi(constructor)]
        pub fn new() -> Self {
            Self {
                inner: crate::Guard::new(),
            }
        }

        #[napi]
        pub fn failed(&mut self, key: String, tool: String) -> Outcome {
            Outcome {
                count: self.inner.failed(&key, &tool),
            }
        }

        #[napi]
        pub fn succeeded(&mut self, tool: String) {
            self.inner.succeeded(&tool);
        }

        #[napi]
        pub fn reset(&mut self) {
            self.inner.reset();
        }

        #[napi(getter)]
        pub fn stopped(&self) -> bool {
            self.inner.stopped()
        }
    }
}
