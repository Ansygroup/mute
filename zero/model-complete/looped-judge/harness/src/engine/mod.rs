// The four files below are verbatim copies of the Zero engine as it stands on
// `zero/default-hold-20261230` under mute-local-complete/source/src/engine/
// (experts.rs is byte-identical to zero/model-complete/engine-rust/experts.rs).
// Copied, not edited, so this harness measures the shipped model and not a
// variant of it. local_free.rs holds only the json_escape helper that
// experts.rs calls; it is a stub, not a copy.
pub mod router;
pub mod policy;
pub mod policy_set;
pub mod local_free;
pub mod experts;
