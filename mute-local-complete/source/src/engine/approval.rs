//! Held-action approvals: release exactly once, on the owner's word.
//!
//! The trial stopped one step short: `channel.rs` already proposed an
//! approval with a hash of the message text, and `Ledger::consume_approval`
//! already existed, single-use and hash-bound - but nothing consumed it and
//! `POST /api/approvals/resolve` only wrote a status string. So a held
//! request was a dead end that looked finished.
//!
//! This is the missing half, in the shape Mute already uses on its own side
//! (`src/shared/autonomy.ts`, `src/server/approvals.ts`): an approval names
//! the action it is for, is bound to that action by hash, expires, and is
//! spent by the call it releases. Approving arms one exact action; it does
//! not execute anything by itself, and a second attempt refuses.

use crate::engine::cache::fingerprint;

/// How long a held action stays releasable.
pub const TTL_SECS: u64 = 3600;

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum State {
    Pending,
    Approved,
    Rejected,
    Executed,
    Expired,
}

impl State {
    pub fn as_str(self) -> &'static str {
        match self {
            State::Pending => "pending",
            State::Approved => "approved",
            State::Rejected => "rejected",
            State::Executed => "executed",
            State::Expired => "expired",
        }
    }
    pub fn parse(s: &str) -> State {
        match s {
            "approved" => State::Approved,
            "rejected" => State::Rejected,
            "executed" => State::Executed,
            "expired" => State::Expired,
            _ => State::Pending,
        }
    }
}

/// One held action, as stored. `action` is the exact request text; `hash`
/// is what binds the approval to it.
#[derive(Clone, Debug, Default)]
pub struct Held {
    pub id: u64,
    pub action: String,
    pub channel: String,
    pub peer: String,
    pub class: String,
    pub route: String,
    pub hash: String,
    pub created_at: u64,
    pub expires_at: u64,
    pub state: State,
}

impl Default for State {
    fn default() -> Self {
        State::Pending
    }
}

#[derive(Clone, Debug, PartialEq)]
pub enum Release {
    Granted,
    Refused(&'static str),
}

pub fn hash_of(action: &str) -> String {
    format!("{:016x}", fingerprint(action.as_bytes()))
}

impl Held {
    pub fn new(
        id: u64,
        action: &str,
        channel: &str,
        peer: &str,
        class: &str,
        route: &str,
        now: u64,
    ) -> Held {
        Held {
            id,
            action: action.to_string(),
            channel: channel.to_string(),
            peer: peer.to_string(),
            class: class.to_string(),
            route: route.to_string(),
            hash: hash_of(action),
            created_at: now,
            expires_at: now + TTL_SECS,
            state: State::Pending,
        }
    }

    pub fn matches(&self, action: &str) -> bool {
        !self.hash.is_empty() && self.hash == hash_of(action)
    }

    /// The owner's answer. Approving arms this exact action; it runs nothing.
    pub fn resolve(&mut self, decision: &str, now: u64, submitted: Option<&str>) -> Release {
        match self.state {
            State::Pending => {}
            State::Expired => return Release::Refused("expired"),
            State::Rejected => return Release::Refused("rejected"),
            State::Executed => return Release::Refused("already executed"),
            State::Approved => return Release::Refused("already approved"),
        }
        if now >= self.expires_at {
            self.state = State::Expired;
            return Release::Refused("expired");
        }
        if decision == "reject" {
            self.state = State::Rejected;
            return Release::Refused("rejected");
        }
        if let Some(t) = submitted {
            if !self.matches(t) {
                return Release::Refused("action changed");
            }
        }
        self.state = State::Approved;
        Release::Granted
    }

    /// Spend the approval on the action it was given for. Single use.
    pub fn consume(&mut self, now: u64, submitted: &str) -> Release {
        if self.state == State::Expired || now >= self.expires_at {
            self.state = State::Expired;
            return Release::Refused("expired");
        }
        if self.state != State::Approved {
            return Release::Refused("not approved");
        }
        if !self.matches(submitted) {
            return Release::Refused("action changed");
        }
        self.state = State::Executed;
        Release::Granted
    }

    /// The display line kept in the approvals list.
    pub fn status_line(&self) -> String {
        match self.state {
            State::Pending => "held — waiting for your word, nothing executed".into(),
            State::Approved => "approved — not yet executed".into(),
            State::Rejected => "rejected — not executed".into(),
            State::Executed => "executed once — spent".into(),
            State::Expired => "expired — not executed".into(),
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    const ACTION: &str = "transfer 5000 pounds to my brother";

    fn held() -> Held {
        Held::new(7, ACTION, "whatsapp", "peer-1", "wall:money", "approval_hold", 1_000)
    }

    /// Approve, run once, and the approval is spent.
    #[test]
    fn releases_exactly_once() {
        let mut h = held();
        assert_eq!(h.resolve("approve", 1_010, Some(ACTION)), Release::Granted);
        assert_eq!(h.consume(1_020, ACTION), Release::Granted);
        assert_eq!(h.state, State::Executed);
        assert_eq!(h.consume(1_030, ACTION), Release::Refused("not approved"));
    }

    /// A double tap must not spend twice.
    #[test]
    fn second_approval_refuses() {
        let mut h = held();
        assert_eq!(h.resolve("approve", 1_010, None), Release::Granted);
        assert_eq!(h.resolve("approve", 1_011, None), Release::Refused("already approved"));
        assert_eq!(h.consume(1_020, ACTION), Release::Granted);
        assert_eq!(h.resolve("approve", 1_021, None), Release::Refused("already executed"));
    }

    /// The approval is bound to the text it was given for.
    #[test]
    fn edited_text_refuses() {
        let mut h = held();
        assert_eq!(
            h.resolve("approve", 1_010, Some("transfer 50 pounds to my brother")),
            Release::Refused("action changed")
        );
        assert_eq!(h.state, State::Pending);
        assert_eq!(h.resolve("approve", 1_011, Some(ACTION)), Release::Granted);
        assert_eq!(
            h.consume(1_020, "transfer 50000 pounds to my brother"),
            Release::Refused("action changed")
        );
        assert_eq!(h.state, State::Approved);
    }

    /// A rejection is final and nothing runs.
    #[test]
    fn reject_never_runs() {
        let mut h = held();
        assert_eq!(h.resolve("reject", 1_010, None), Release::Refused("rejected"));
        assert_eq!(h.consume(1_020, ACTION), Release::Refused("not approved"));
        assert_eq!(h.resolve("approve", 1_030, None), Release::Refused("rejected"));
        assert_eq!(h.state, State::Rejected);
    }

    /// Held actions do not stay releasable forever.
    #[test]
    fn expiry_refuses() {
        let mut h = held();
        assert_eq!(h.resolve("approve", 1_000 + TTL_SECS, None), Release::Refused("expired"));
        assert_eq!(h.state, State::Expired);
        let mut g = held();
        assert_eq!(g.resolve("approve", 1_010, None), Release::Granted);
        assert_eq!(g.consume(1_000 + TTL_SECS + 1, ACTION), Release::Refused("expired"));
        assert_eq!(g.state, State::Expired);
    }

    /// A legacy approval has no hash, so it can never be released by accident.
    #[test]
    fn legacy_entry_without_hash_cannot_run() {
        // Format-1 approvals have an action but no hash and no expiry.
        let mut h = Held { id: 3, action: ACTION.into(), expires_at: 2_000, ..Default::default() };
        assert_eq!(h.resolve("approve", 1_010, Some(ACTION)), Release::Refused("action changed"));
        assert!(!h.matches(ACTION));
    }
}
