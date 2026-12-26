//! Event ledger + provenance: an append-only, hash-chained record of what
//! happened and where each value came from.
//!
//! Relationship to what exists (read, not replaced): `src/server/ledger.ts`
//! is the usage/spending ledger over Postgres; `src/server/receipt.ts`
//! issues Ed25519-signed receipts; sprint-27 lane 17 designed provenance
//! tags (owner/user/tool/web/model/unknown) with a sensitive-action policy
//! table. This module is the small native core under those: a tamper-
//! evident chain a receipt or ledger row can anchor to, plus the same
//! provenance policy as a pure function. It signs nothing and replaces
//! neither Postgres nor receipts. A hash chain proves "this sequence was
//! not edited after the head was recorded somewhere trusted"; it does not
//! prove who wrote it. That sentence is the whole trust claim.
//!
//! Entry hash (domain-separated, length-framed):
//!   SHA256("mute.ledger/1\0" || prev[32] || seq_u64_le || at_ms_i64_le
//!          || kind_u8 || source_u8 || payload_len_u32_le || payload)

use crate::sha256::{ct_eq, Sha256};

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Source {
    Owner,
    User,
    Tool,
    Web,
    Model,
    Unknown,
}

impl Source {
    pub fn parse(text: &str) -> Option<Source> {
        Some(match text {
            "owner" => Source::Owner,
            "user" => Source::User,
            "tool" => Source::Tool,
            "web" => Source::Web,
            "model" => Source::Model,
            "unknown" => Source::Unknown,
            _ => return None,
        })
    }
    pub fn as_str(&self) -> &'static str {
        match self {
            Source::Owner => "owner",
            Source::User => "user",
            Source::Tool => "tool",
            Source::Web => "web",
            Source::Model => "model",
            Source::Unknown => "unknown",
        }
    }
    fn code(&self) -> u8 {
        match self {
            Source::Owner => 1,
            Source::User => 2,
            Source::Tool => 3,
            Source::Web => 4,
            Source::Model => 5,
            Source::Unknown => 6,
        }
    }
    fn bit(&self) -> u8 {
        1u8 << (self.code() - 1)
    }
}

/// A set of provenance sources (taint union). Taint never drops on its
/// own: owner+web is still web-tainted. Only an explicit owner
/// endorsement, recorded as its own ledger event by the caller, clears it
/// at the policy layer; this type deliberately has no `clear`.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Default)]
pub struct Sources(u8);

impl Sources {
    pub fn of(source: Source) -> Sources {
        Sources(source.bit())
    }
    pub fn union(self, other: Sources) -> Sources {
        Sources(self.0 | other.0)
    }
    pub fn contains(&self, source: Source) -> bool {
        self.0 & source.bit() != 0
    }
    pub fn is_empty(&self) -> bool {
        self.0 == 0
    }
    /// Parse a comma list like `owner,web`. Empty or unknown token fails
    /// closed (None), never silently to a smaller set.
    pub fn parse_list(text: &str) -> Option<Sources> {
        if text.is_empty() {
            return None;
        }
        let mut out = Sources(0);
        for token in text.split(',') {
            out = out.union(Sources::of(Source::parse(token)?));
        }
        Some(out)
    }
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Action {
    Read,
    Draft,
    Send,
    Share,
    Pay,
    Delete,
}

impl Action {
    /// Strictest-first classification by token, mirroring lane 17: a tool
    /// named `read_and_send` is a send. Unknown names return None and the
    /// policy denies.
    pub fn classify(tool_name: &str) -> Option<Action> {
        let tokens: Vec<&str> = tool_name
            .split(|c: char| !c.is_ascii_alphanumeric())
            .filter(|t| !t.is_empty())
            .collect();
        let has = |words: &[&str]| tokens.iter().any(|t| words.contains(t));
        if has(&["pay", "payment", "charge", "transfer", "purchase"]) {
            Some(Action::Pay)
        } else if has(&["delete", "remove", "destroy", "erase"]) {
            Some(Action::Delete)
        } else if has(&["send", "email", "message", "reply", "post"]) {
            Some(Action::Send)
        } else if has(&["share", "publish", "invite"]) {
            Some(Action::Share)
        } else if has(&["draft", "compose", "write"]) {
            Some(Action::Draft)
        } else if has(&["read", "get", "list", "search", "fetch", "view"]) {
            Some(Action::Read)
        } else {
            None
        }
    }
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Decision {
    Allow,
    ConfirmWithOwner,
    Deny,
}

impl Decision {
    pub fn as_str(&self) -> &'static str {
        match self {
            Decision::Allow => "allow",
            Decision::ConfirmWithOwner => "confirm",
            Decision::Deny => "deny",
        }
    }
}

/// The lane-17 policy table as a pure function. `pay`/`delete` are never
/// auto-allowed, even fully owner-sourced; web/unknown taint denies
/// anything sensitive; an empty source set is unknown and denies.
pub fn check_sensitive(action: Option<Action>, sources: Sources) -> Decision {
    let action = match action {
        Some(a) => a,
        None => return Decision::Deny,
    };
    match action {
        Action::Read | Action::Draft => Decision::Allow,
        Action::Send | Action::Share => {
            if sources.is_empty()
                || sources.contains(Source::Web)
                || sources.contains(Source::Unknown)
            {
                Decision::Deny
            } else if sources.contains(Source::Tool) || sources.contains(Source::Model) {
                Decision::ConfirmWithOwner
            } else {
                Decision::Allow
            }
        }
        Action::Pay | Action::Delete => {
            if sources.is_empty()
                || sources.contains(Source::Web)
                || sources.contains(Source::Unknown)
                || sources.contains(Source::Tool)
                || sources.contains(Source::Model)
            {
                Decision::Deny
            } else {
                Decision::ConfirmWithOwner
            }
        }
    }
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Kind {
    Event,
    Approval,
    Receipt,
    Endorsement,
    Update,
}

impl Kind {
    pub fn parse(text: &str) -> Option<Kind> {
        Some(match text {
            "event" => Kind::Event,
            "approval" => Kind::Approval,
            "receipt" => Kind::Receipt,
            "endorsement" => Kind::Endorsement,
            "update" => Kind::Update,
            _ => return None,
        })
    }
    fn code(&self) -> u8 {
        match self {
            Kind::Event => 1,
            Kind::Approval => 2,
            Kind::Receipt => 3,
            Kind::Endorsement => 4,
            Kind::Update => 5,
        }
    }
}

/// Payload cap per entry: ledger payloads are digests/references, not
/// documents. Oversized payloads are rejected, not truncated.
pub const MAX_PAYLOAD: usize = 64 * 1024;

pub fn entry_hash(
    prev: &[u8; 32],
    seq: u64,
    at_ms: i64,
    kind: Kind,
    source: Source,
    payload: &[u8],
) -> Option<[u8; 32]> {
    if payload.len() > MAX_PAYLOAD {
        return None;
    }
    let mut h = Sha256::new();
    h.update(b"mute.ledger/1\0");
    h.update(prev);
    h.update(&seq.to_le_bytes());
    h.update(&at_ms.to_le_bytes());
    h.update(&[kind.code(), source.code()]);
    h.update(&(payload.len() as u32).to_le_bytes());
    h.update(payload);
    Some(h.finalize())
}

/// Batch anchoring (sprint-30): one process anchors many entries.
///
/// Why: measured sprint-29, per-entry spawn cost p50 ~6.1 ms and capped
/// the evidence harness at ~120 tasks/s, while 66% of completions were
/// rule/cache rungs with no model call to hide it behind. A batch keeps
/// **per-entry granularity** — every entry still gets its own chained
/// hash, byte-identical to calling `entry_hash` sequentially — and pays
/// the spawn once. It is not the sprint-29 probe's one-hash-per-100:
/// tamper-evidence stays per entry, and the head after a batch equals
/// the head after the same entries anchored one by one (tested).
///
/// All-or-nothing: any invalid entry (empty batch, oversized payload,
/// seq overflow) rejects the whole batch and yields no hashes, so a
/// caller can never mark a prefix "done" from a failed anchor.
/// Evidence-gated done is the caller's rule, made enforceable here:
/// an entry is anchored iff its hash came back from a successful batch.
pub const MAX_BATCH_ENTRIES: usize = 4096;
/// Total payload bytes per batch. Bounds stdin/memory for one spawn;
/// receipt payloads are digests/references, so this is generous.
pub const MAX_BATCH_PAYLOAD: usize = 8 * 1024 * 1024;

/// One entry to anchor, in chain order. `seq` is implicit:
/// `first_seq + index`, checked, never wrapping.
pub struct BatchEntry<'a> {
    pub at_ms: i64,
    pub kind: Kind,
    pub source: Source,
    pub payload: &'a [u8],
}

/// Anchor `entries` onto `prev` starting at `first_seq`.
/// Returns one hash per entry, in order, or None (whole batch rejected).
pub fn anchor_batch(
    prev: &[u8; 32],
    first_seq: u64,
    entries: &[BatchEntry<'_>],
) -> Option<Vec<[u8; 32]>> {
    if entries.is_empty() || entries.len() > MAX_BATCH_ENTRIES {
        return None;
    }
    // Validate everything before computing anything: no partial result
    // can exist, even internally, for a batch that will be rejected.
    let mut total: usize = 0;
    for entry in entries {
        if entry.payload.len() > MAX_PAYLOAD {
            return None;
        }
        total = total.checked_add(entry.payload.len())?;
        if total > MAX_BATCH_PAYLOAD {
            return None;
        }
    }
    first_seq.checked_add(entries.len() as u64 - 1)?;
    let mut head = *prev;
    let mut hashes = Vec::with_capacity(entries.len());
    for (i, entry) in entries.iter().enumerate() {
        head = entry_hash(
            &head,
            first_seq + i as u64,
            entry.at_ms,
            entry.kind,
            entry.source,
            entry.payload,
        )?;
        hashes.push(head);
    }
    Some(hashes)
}

/// Append-only chain. There is deliberately no mutation or removal API.
/// The caller persists `(seq, hash)` pairs and payloads (or payload
/// digests) wherever it already persists things; this type is the
/// in-memory verifier/builder, not a database.
#[derive(Debug, Clone, Default)]
pub struct Ledger {
    entries: Vec<[u8; 32]>,
}

impl Ledger {
    pub fn new() -> Ledger {
        Ledger {
            entries: Vec::new(),
        }
    }
    pub fn len(&self) -> usize {
        self.entries.len()
    }
    pub fn is_empty(&self) -> bool {
        self.entries.is_empty()
    }
    pub fn head(&self) -> [u8; 32] {
        self.entries.last().copied().unwrap_or([0u8; 32])
    }
    pub fn append(
        &mut self,
        at_ms: i64,
        kind: Kind,
        source: Source,
        payload: &[u8],
    ) -> Option<[u8; 32]> {
        let seq = self.entries.len() as u64;
        let hash = entry_hash(&self.head(), seq, at_ms, kind, source, payload)?;
        self.entries.push(hash);
        Some(hash)
    }
}

/// One stored entry as the caller persisted it.
pub struct Stored<'a> {
    pub at_ms: i64,
    pub kind: Kind,
    pub source: Source,
    pub payload: &'a [u8],
    pub hash: [u8; 32],
}

/// Recompute a stored chain. Returns the first bad seq, or None if the
/// whole sequence is intact AND matches `expected_head`/`expected_len`
/// when given (that pair is what makes truncation detectable; without an
/// externally recorded head, a shortened chain verifies as itself).
pub fn verify<'a, I>(
    entries: I,
    expected_len: Option<u64>,
    expected_head: Option<&[u8; 32]>,
) -> Option<u64>
where
    I: IntoIterator<Item = Stored<'a>>,
{
    let mut prev = [0u8; 32];
    let mut seq: u64 = 0;
    for entry in entries {
        let hash = entry_hash(
            &prev,
            seq,
            entry.at_ms,
            entry.kind,
            entry.source,
            entry.payload,
        )?;
        if !ct_eq(&hash, &entry.hash) {
            return Some(seq);
        }
        prev = hash;
        seq += 1;
    }
    if let Some(len) = expected_len {
        if seq != len {
            return Some(seq.min(len));
        }
    }
    if let Some(head) = expected_head {
        if !ct_eq(&prev, head) {
            return Some(seq.saturating_sub(1).max(0));
        }
    }
    None
}
