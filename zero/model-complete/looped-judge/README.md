# The looped judge experiment

Same weights, more passes: does looping Zero's classifier layer N times beat the current model?
Measured, with the negative result reported. **Read `REPORT.md`** - it has the numbers.

- `harness/` - builds and runs the shipped model (`zero/model-complete/engine-rust/experts.rs`,
  byte-identical copy of the engine files it needs), prints its own metrics, and writes `data.json`.
- `port_judge.py` - line-for-line Python port of the four heads; checked against the Rust binary on
  268 cases (confidence within 6e-7, every privacy and intent label identical).
- `looped.py` - the looped variant: the same layer block applied N passes with tied weights, plus
  the gradient through the passes.
- `run_experiment.py` - both experiments (inference-only loop, and trained through the loop),
  writes `results.json`.
- `results.json`, `data.json` - the run these numbers come from.

Nothing here is wired into the product and nothing changes the shipped model.
