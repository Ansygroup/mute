//! Swarm scheduler: dependency DAG, ready-task waves, budget reservation,
//! cancellation that reaches workers, and a fallen worker is never "done".
//! Deterministic stand-in execution; production workers plug into `run_wave`.

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum TaskState {
    Pending,
    Done,
    Failed,
    Cancelled,
    Blocked, // a dependency failed/cancelled: never runs, never counts done
}

#[derive(Clone, Debug)]
pub struct Task {
    pub id: usize,
    pub deps: Vec<usize>,
    pub cost: u64,
    pub state: TaskState,
}

pub struct Swarm {
    pub tasks: Vec<Task>,
    pub budget: u64,
    pub reserved: u64,
    pub spent: u64,
    pub cancelled: bool,
}

impl Swarm {
    pub fn new(budget: u64) -> Self {
        Self {
            tasks: Vec::new(),
            budget,
            reserved: 0,
            spent: 0,
            cancelled: false,
        }
    }

    pub fn add(&mut self, deps: Vec<usize>, cost: u64) -> usize {
        let id = self.tasks.len();
        self.tasks.push(Task {
            id,
            deps,
            cost,
            state: TaskState::Pending,
        });
        id
    }

    pub fn cancel(&mut self) {
        self.cancelled = true;
        for t in &mut self.tasks {
            if t.state == TaskState::Pending {
                t.state = TaskState::Cancelled;
            }
        }
        self.reserved = 0;
    }

    fn ready(&self, t: &Task) -> bool {
        t.state == TaskState::Pending
            && t.deps
                .iter()
                .all(|&d| self.tasks[d].state == TaskState::Done)
    }

    /// Run waves of ready tasks, at most `width` per wave (dynamic teams:
    /// width is a ceiling, not a fixed team). `fail` marks worker failures.
    /// Returns number of waves. Budget: reserve before run, settle after;
    /// a task that cannot reserve stays Pending (never overspends).
    pub fn run(&mut self, width: usize, fail: &[usize]) -> usize {
        let mut waves = 0;
        loop {
            if self.cancelled {
                break;
            }
            // Propagate blockage from failed/cancelled dependencies.
            let mut changed = true;
            while changed {
                changed = false;
                for i in 0..self.tasks.len() {
                    if self.tasks[i].state == TaskState::Pending
                        && self.tasks[i].deps.iter().any(|&d| {
                            matches!(
                                self.tasks[d].state,
                                TaskState::Failed | TaskState::Cancelled | TaskState::Blocked
                            )
                        })
                    {
                        self.tasks[i].state = TaskState::Blocked;
                        changed = true;
                    }
                }
            }
            let ready: Vec<usize> = self
                .tasks
                .iter()
                .filter(|t| self.ready(t))
                .map(|t| t.id)
                .collect();
            if ready.is_empty() {
                break;
            }
            waves += 1;
            let mut progressed = false;
            for &id in ready.iter().take(width.max(1)) {
                let cost = self.tasks[id].cost;
                if self.spent + self.reserved + cost > self.budget {
                    continue; // cannot reserve: stays pending, no overspend
                }
                self.reserved += cost;
                // stand-in worker execution
                self.reserved -= cost;
                self.spent += cost;
                self.tasks[id].state = if fail.contains(&id) {
                    TaskState::Failed
                } else {
                    TaskState::Done
                };
                progressed = true;
            }
            if !progressed {
                break; // budget exhausted for remaining ready tasks
            }
        }
        waves
    }

    pub fn done_count(&self) -> usize {
        self.tasks
            .iter()
            .filter(|t| t.state == TaskState::Done)
            .count()
    }
}
