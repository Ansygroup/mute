//! Durable append-only event ledger (original, std only).
//! Behaviour taken as specification only: a turn must survive a crash,
//! a retried append must not duplicate, an approval is single-use and
//! bound to the exact action hash, and completion needs evidence.
//! Format per line: seq|id|kind|payload_hex|prev_checksum|checksum
//! Checksum is FNV-1a-64 over the line prefix, chained via prev.

use std::collections::HashMap;
use std::fs::{File, OpenOptions};
use std::io::{Read, Seek, SeekFrom, Write};
use std::path::{Path, PathBuf};

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct Event {
    pub seq: u64,
    pub id: String,
    pub kind: String,
    pub payload: Vec<u8>,
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub enum AppendOutcome {
    Appended(u64),
    Duplicate(u64),
}

#[derive(Debug)]
pub enum LedgerError {
    Io(std::io::Error),
    Corrupt { line: u64, reason: &'static str },
    BadField,
}
impl From<std::io::Error> for LedgerError {
    fn from(e: std::io::Error) -> Self {
        LedgerError::Io(e)
    }
}
impl std::fmt::Display for LedgerError {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        match self {
            LedgerError::Io(e) => write!(f, "io: {e}"),
            LedgerError::Corrupt { line, reason } => write!(f, "corrupt at line {line}: {reason}"),
            LedgerError::BadField => write!(f, "bad field"),
        }
    }
}
impl std::error::Error for LedgerError {}

fn fnv(data: &[u8], seed: u64) -> u64 {
    let mut h = seed;
    for &b in data {
        h ^= b as u64;
        h = h.wrapping_mul(0x100000001b3);
    }
    h
}
const SEED: u64 = 0xcbf29ce484222325;

fn hex_encode(data: &[u8]) -> String {
    data.iter().map(|b| format!("{b:02x}")).collect()
}
fn hex_decode(s: &str) -> Option<Vec<u8>> {
    if s.len() % 2 != 0 {
        return None;
    }
    (0..s.len())
        .step_by(2)
        .map(|i| u8::from_str_radix(&s[i..i + 2], 16).ok())
        .collect()
}
fn valid_field(s: &str) -> bool {
    !s.is_empty()
        && s.len() <= 128
        && s.bytes()
            .all(|b| b.is_ascii_alphanumeric() || b"-_:.".contains(&b))
}

pub struct Ledger {
    path: PathBuf,
    file: File,
    events: Vec<Event>,
    by_id: HashMap<String, u64>,
    last_checksum: u64,
    pub recovered_torn_bytes: usize,
}

impl Ledger {
    /// Open or create. Verifies the whole chain (fail closed on any
    /// corruption) except a torn final line with no trailing newline,
    /// which is truncated and reported in `recovered_torn_bytes`.
    pub fn open(path: &Path) -> Result<Self, LedgerError> {
        let mut raw = Vec::new();
        if path.exists() {
            File::open(path)?.read_to_end(&mut raw)?;
        }
        let mut recovered = 0usize;
        if !raw.is_empty() && *raw.last().unwrap() != b'\n' {
            let cut = raw
                .iter()
                .rposition(|&b| b == b'\n')
                .map(|i| i + 1)
                .unwrap_or(0);
            recovered = raw.len() - cut;
            raw.truncate(cut);
            let f = OpenOptions::new().write(true).open(path)?;
            f.set_len(cut as u64)?;
            f.sync_all()?;
        }
        let text = String::from_utf8(raw).map_err(|_| LedgerError::Corrupt {
            line: 0,
            reason: "not utf8",
        })?;
        let mut events = Vec::new();
        let mut by_id = HashMap::new();
        let mut prev = SEED;
        for (i, line) in text.lines().enumerate() {
            let ln = i as u64 + 1;
            let parts: Vec<&str> = line.split('|').collect();
            if parts.len() != 6 {
                return Err(LedgerError::Corrupt {
                    line: ln,
                    reason: "field count",
                });
            }
            let seq: u64 = parts[0].parse().map_err(|_| LedgerError::Corrupt {
                line: ln,
                reason: "seq",
            })?;
            if seq != ln {
                return Err(LedgerError::Corrupt {
                    line: ln,
                    reason: "seq gap",
                });
            }
            let prev_stored =
                u64::from_str_radix(parts[4], 16).map_err(|_| LedgerError::Corrupt {
                    line: ln,
                    reason: "prev",
                })?;
            if prev_stored != prev {
                return Err(LedgerError::Corrupt {
                    line: ln,
                    reason: "chain break",
                });
            }
            let prefix = line.rsplit_once('|').unwrap().0;
            let checksum = fnv(prefix.as_bytes(), SEED);
            let stored = u64::from_str_radix(parts[5], 16).map_err(|_| LedgerError::Corrupt {
                line: ln,
                reason: "checksum",
            })?;
            if stored != checksum {
                return Err(LedgerError::Corrupt {
                    line: ln,
                    reason: "checksum mismatch",
                });
            }
            let payload = hex_decode(parts[3]).ok_or(LedgerError::Corrupt {
                line: ln,
                reason: "payload hex",
            })?;
            if by_id.insert(parts[1].to_string(), seq).is_some() {
                return Err(LedgerError::Corrupt {
                    line: ln,
                    reason: "duplicate id",
                });
            }
            events.push(Event {
                seq,
                id: parts[1].into(),
                kind: parts[2].into(),
                payload,
            });
            prev = checksum;
        }
        let file = OpenOptions::new().create(true).append(true).open(path)?;
        Ok(Self {
            path: path.to_path_buf(),
            file,
            events,
            by_id,
            last_checksum: prev,
            recovered_torn_bytes: recovered,
        })
    }

    pub fn append(
        &mut self,
        id: &str,
        kind: &str,
        payload: &[u8],
    ) -> Result<AppendOutcome, LedgerError> {
        if !valid_field(id) || !valid_field(kind) || payload.len() > 1_048_576 {
            return Err(LedgerError::BadField);
        }
        if let Some(&seq) = self.by_id.get(id) {
            return Ok(AppendOutcome::Duplicate(seq));
        }
        let seq = self.events.len() as u64 + 1;
        let prefix = format!(
            "{seq}|{id}|{kind}|{}|{:016x}",
            hex_encode(payload),
            self.last_checksum
        );
        let checksum = fnv(prefix.as_bytes(), SEED);
        writeln!(self.file, "{prefix}|{checksum:016x}")?;
        self.file.sync_all()?;
        self.by_id.insert(id.to_string(), seq);
        self.events.push(Event {
            seq,
            id: id.into(),
            kind: kind.into(),
            payload: payload.to_vec(),
        });
        self.last_checksum = checksum;
        Ok(AppendOutcome::Appended(seq))
    }

    pub fn events(&self) -> &[Event] {
        &self.events
    }
    pub fn path(&self) -> &Path {
        &self.path
    }
    pub fn file_len(&self) -> u64 {
        self.file.metadata().map(|m| m.len()).unwrap_or(0)
    }
    /// Re-read from disk and verify; returns event count.
    pub fn verify_on_disk(&self) -> Result<usize, LedgerError> {
        let mut f = File::open(&self.path)?;
        f.seek(SeekFrom::Start(0))?;
        Ok(Ledger::open(&self.path)?.events.len())
    }

    // --- Approval semantics derived from events (single-use, hash-bound) ---
    pub fn propose_approval(
        &mut self,
        id: &str,
        action_hash: &str,
    ) -> Result<AppendOutcome, LedgerError> {
        self.append(
            &format!("approval:{id}"),
            "approval.proposed",
            action_hash.as_bytes(),
        )
    }
    /// Consume only if proposed with exactly this hash and not yet consumed.
    pub fn consume_approval(&mut self, id: &str, action_hash: &str) -> Result<bool, LedgerError> {
        let proposed = self
            .events
            .iter()
            .any(|e| e.id == format!("approval:{id}") && e.payload == action_hash.as_bytes());
        let consumed = self.by_id.contains_key(&format!("approval-used:{id}"));
        if !proposed || consumed {
            return Ok(false);
        }
        self.append(
            &format!("approval-used:{id}"),
            "approval.consumed",
            action_hash.as_bytes(),
        )?;
        Ok(true)
    }
    /// Completion counts only with a non-empty evidence reference.
    pub fn complete_with_evidence(
        &mut self,
        task: &str,
        evidence_ref: &str,
    ) -> Result<bool, LedgerError> {
        if evidence_ref.trim().is_empty() {
            return Ok(false);
        }
        self.append(
            &format!("done:{task}"),
            "task.done",
            evidence_ref.as_bytes(),
        )?;
        Ok(true)
    }
}
