//! Quiet-evolution gate: Mute never modifies itself directly.
//! Trace -> proposal -> held-out test -> accept only if quality is unchanged,
//! cost-proxy gain >= 10%, time not worse, and size stays under the cap.
//! Instant rollback and a visible change log.

#[derive(Clone, Debug)]
pub struct Metrics {
    pub success: usize,
    pub total: usize,
    pub cost_proxy: u64,
    pub median_us: u64,
    pub size_bytes: usize,
}

#[derive(Clone, Debug)]
pub struct Proposal {
    pub name: String,
    pub before: Metrics,
    pub after: Metrics,
}

#[derive(Clone, Debug, PartialEq, Eq)]
pub enum Verdict {
    Accepted,
    Rejected(&'static str),
}

pub const SIZE_CAP: usize = 1024 * 1024;

pub fn judge(p: &Proposal) -> Verdict {
    if p.after.total == 0 || p.before.total == 0 {
        return Verdict::Rejected("no held-out evidence");
    }
    // Quality must not drop at all on held-out tasks.
    if p.after.success * p.before.total < p.before.success * p.after.total {
        return Verdict::Rejected("quality dropped");
    }
    if p.after.size_bytes > SIZE_CAP {
        return Verdict::Rejected("bloat over size cap");
    }
    if p.after.median_us > p.before.median_us {
        return Verdict::Rejected("slower");
    }
    // Cost-proxy gain at least 10%.
    if p.after.cost_proxy * 10 > p.before.cost_proxy * 9 {
        return Verdict::Rejected("gain under 10%");
    }
    Verdict::Accepted
}

#[derive(Default)]
pub struct EvolutionLog {
    pub entries: Vec<String>,
    active: Vec<String>,
}

impl EvolutionLog {
    pub fn apply(&mut self, p: &Proposal) -> Verdict {
        let v = judge(p);
        match &v {
            Verdict::Accepted => {
                self.active.push(p.name.clone());
                self.entries.push(format!(
                    "ACCEPT {} (held-out {}/{})",
                    p.name, p.after.success, p.after.total
                ));
            }
            Verdict::Rejected(why) => {
                self.entries.push(format!("REJECT {}: {}", p.name, why));
            }
        }
        v
    }
    /// Instant rollback of the most recent accepted change.
    pub fn rollback(&mut self) -> Option<String> {
        let name = self.active.pop()?;
        self.entries.push(format!("ROLLBACK {}", name));
        Some(name)
    }
    pub fn active(&self) -> &[String] {
        &self.active
    }
}
