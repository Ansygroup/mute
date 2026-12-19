//! Sessions and per-task input.
//!
//! The owner's rule is that every task has its own cursor and its own keyboard, independently, so no
//! two tasks share one pointer and the owner's pointer is never one of them. This module is that
//! bookkeeping and nothing else: it holds no screen, it performs no click, and it answers the three
//! session tools with facts the layer above can act on.
//!
//! Two rules it enforces, both of which are the reason it exists:
//!
//! 1. Input ownership is per session. A session either drives its own input or has handed it to the
//!    owner for the duration of a lease; there is no shared agent cursor that takes turns.
//! 2. While the owner holds the lease, the agent's input is refused — the same rule the surface's
//!    reducer applies to an intent that touches the owner's cursor. The agent may read and must not
//!    act, and a task that needs to act waits with a visible reason instead of clicking after he
//!    leaves.

use serde_json::{json, Value};
use std::collections::BTreeMap;
use std::time::{SystemTime, UNIX_EPOCH};

/// What a session is doing.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum State {
    Starting,
    Live,
    Paused,
    Stopped,
}

impl State {
    fn as_str(self) -> &'static str {
        match self {
            State::Starting => "starting",
            State::Live => "live",
            State::Paused => "paused",
            State::Stopped => "stopped",
        }
    }
}

/// Who is driving the session's cursor and keyboard right now.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Input {
    /// The agent drives it.
    Agent,
    /// The owner stepped in and holds it for the length of a lease.
    Owner,
}

impl Input {
    fn as_str(self) -> &'static str {
        match self {
            Input::Agent => "agent",
            Input::Owner => "owner",
        }
    }
}

/// One task's session: its own machine, its own cursor, its own keyboard.
#[derive(Debug, Clone)]
pub struct Session {
    pub id: String,
    pub task: String,
    pub state: State,
    pub input: Input,
    pub started_at_ms: u64,
    pub last_use_ms: u64,
}

fn now_ms() -> u64 {
    SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map(|elapsed| elapsed.as_millis() as u64)
        .unwrap_or(0)
}

/// Every session this hand knows about, keyed by id.
#[derive(Debug, Default)]
pub struct Sessions {
    by_id: BTreeMap<String, Session>,
}

impl Sessions {
    pub fn new() -> Self {
        Self {
            by_id: BTreeMap::new(),
        }
    }

    /// Start a session for a task. An id is never reused, because a resumed id that meant a different
    /// Task would let a card opened tomorrow act on today's work.
    pub fn start(&mut self, id: &str, task: &str) -> Result<&Session, String> {
        if id.trim().is_empty() {
            return Err("a session needs an id".to_string());
        }
        if self.by_id.contains_key(id) {
            return Err(format!("session {id} already exists"));
        }
        let now = now_ms();
        self.by_id.insert(
            id.to_string(),
            Session {
                id: id.to_string(),
                task: task.to_string(),
                state: State::Starting,
                input: Input::Agent,
                started_at_ms: now,
                last_use_ms: now,
            },
        );
        Ok(self.by_id.get(id).expect("just inserted"))
    }

    /// The machine came up: from here the agent may drive.
    pub fn mark_live(&mut self, id: &str) -> Result<(), String> {
        let session = self.session_mut(id)?;
        if session.state == State::Stopped {
            return Err(format!("session {id} is stopped"));
        }
        session.state = State::Live;
        session.last_use_ms = now_ms();
        Ok(())
    }

    /// The owner steps in. From here the agent reads and does not act, until the lease is released.
    pub fn lease_to_owner(&mut self, id: &str) -> Result<(), String> {
        let session = self.session_mut(id)?;
        if session.state == State::Stopped {
            return Err(format!("session {id} is stopped"));
        }
        session.input = Input::Owner;
        session.last_use_ms = now_ms();
        Ok(())
    }

    /// The owner is done. The agent gets the machine back, and the caller must re-observe before it
    /// Acts: what it remembers from before the owner touched the machine is not evidence.
    pub fn release_lease(&mut self, id: &str) -> Result<(), String> {
        let session = self.session_mut(id)?;
        if session.state == State::Stopped {
            return Err(format!("session {id} is stopped"));
        }
        session.input = Input::Agent;
        session.last_use_ms = now_ms();
        Ok(())
    }

    /// Pause a session without ending it: the machine keeps its state and can be resumed.
    pub fn pause(&mut self, id: &str) -> Result<(), String> {
        let session = self.session_mut(id)?;
        if session.state == State::Stopped {
            return Err(format!("session {id} is stopped"));
        }
        session.state = State::Paused;
        session.last_use_ms = now_ms();
        Ok(())
    }

    /// Resume a paused session. A stopped session is not resumed: it is started again under a new id.
    pub fn resume(&mut self, id: &str) -> Result<&Session, String> {
        let session = self.session_mut(id)?;
        match session.state {
            State::Paused => {
                session.state = State::Live;
                session.last_use_ms = now_ms();
                Ok(())
            }
            State::Stopped => Err(format!("session {id} is stopped, not paused")),
            _ => Ok(()),
        }?;
        Ok(self.by_id.get(id).expect("present"))
    }

    /// Stop a session. Idempotent: stopping a stopped session is not an error, because a caller that
    /// Retries a stop after a timeout must not be told it failed.
    pub fn stop(&mut self, id: &str) -> Result<&Session, String> {
        let session = self.session_mut(id)?;
        session.state = State::Stopped;
        session.input = Input::Agent;
        session.last_use_ms = now_ms();
        Ok(self.by_id.get(id).expect("present"))
    }

    /// May the agent act on this session right now? Only when it is live and it holds the input.
    pub fn agent_may_act(&self, id: &str) -> Result<bool, String> {
        let session = self
            .by_id
            .get(id)
            .ok_or_else(|| format!("no session {id}"))?;
        Ok(session.state == State::Live && session.input == Input::Agent)
    }

    /// The reason the agent may not act, in words the surface can show as it is.
    pub fn refusal(&self, id: &str) -> Option<String> {
        let session = self.by_id.get(id)?;
        match (session.state, session.input) {
            (State::Stopped, _) => Some(format!("session {id} is stopped")),
            (State::Paused, _) => Some(format!("session {id} is paused")),
            (State::Starting, _) => Some(format!("session {id} is still starting")),
            (_, Input::Owner) => Some(format!(
                "the owner holds the input on session {id}, so the agent reads and does not act"
            )),
            (State::Live, Input::Agent) => None,
        }
    }

    pub fn get(&self, id: &str) -> Option<&Session> {
        self.by_id.get(id)
    }

    pub fn len(&self) -> usize {
        self.by_id.len()
    }

    pub fn is_empty(&self) -> bool {
        self.by_id.is_empty()
    }

    /// How many sessions are live and driven by the agent: the real limit on parallel desktop work.
    pub fn agent_driven(&self) -> usize {
        self.by_id
            .values()
            .filter(|session| session.state == State::Live && session.input == Input::Agent)
            .count()
    }

    fn session_mut(&mut self, id: &str) -> Result<&mut Session, String> {
        self.by_id
            .get_mut(id)
            .ok_or_else(|| format!("no session {id}"))
    }
}

/// The status of one session, as the `session_status` tool answers it.
pub fn status_json(session: &Session) -> Value {
    json!({
        "id": session.id,
        "task": session.task,
        "state": session.state.as_str(),
        "input": session.input.as_str(),
        "startedAtMs": session.started_at_ms,
        "lastUseMs": session.last_use_ms,
    })
}
