// Original Rust guard contract for Zero memory merge and activation.
// Blood decides; Rust guards. A branch merge or a candidate activation
// is allowed only with owner approval and proven identical behaviour.
#[derive(Debug, PartialEq)]
pub enum Decision {
    Allow,
    ConfirmOwner,
    Reject,
}

pub fn merge_decision(owner_approved: bool, overwrites_main: bool) -> Decision {
    if overwrites_main {
        return Decision::Reject; // a branch can never lock or overwrite main
    }
    if owner_approved {
        Decision::Allow
    } else {
        Decision::ConfirmOwner
    }
}

pub fn activation_decision(identical: bool, faster_beyond_noise: bool) -> Decision {
    if identical && faster_beyond_noise {
        Decision::Allow
    } else {
        Decision::Reject
    }
}

pub fn share_decision(privacy_secret: bool, consent: bool) -> Decision {
    if privacy_secret {
        return Decision::Reject;
    }
    if consent {
        Decision::Allow
    } else {
        Decision::Reject // sharing/training off by default
    }
}
