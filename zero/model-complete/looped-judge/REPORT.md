# The looped judge: what the extra passes buy, measured

Question, from Ansy: Zero's model got the idea from the Grok 5 story - a smaller model that is
stronger, so the gain came from architecture rather than size. A looped transformer passes the same
layers several times, so the weights stay the same in memory and only the compute goes up. Try that
on Zero's own classifier: same weights, the same layer block applied N passes, trained on the same
data, measured against the current model on the same held-out data.

Short answer: **it does not help, and it costs.** Every extra pass made the current model's decisions
worse, monotonically, on both held-out sets. The trained-through-the-loop version did not train at
all. The numbers are below, with the method, so they can be argued with.

## What "the current model" is here, and one correction to the pinned baseline

The classifier that ships in the repo is `zero/model-complete/engine-rust/experts.rs`: four hashed
linear heads (route 5, danger 2, privacy 2, intent 8) over 4,096 FNV-1a feature buckets, trained in
milliseconds from a declared synthetic curriculum. Rust is available on the machine this ran on, so
the baseline is the **real thing**, built and run, not a re-implementation:

| | measured, this run |
|---|---|
| training examples | 316 |
| cold train | 5.6 ms |
| held-out cases | 68 |
| held-out route | 79.4% |
| held-out danger | 94.1% |
| held-out privacy | 83.8% |
| held-out intent | 69.1% |
| keyword-router baseline, same cases | 38.2% |
| decision latency | 11.35 us (four heads + policy gate), featurizer 3.55 us of it |
| weights on disk | 278,596 B (272 KB) |

`docs/zero-baseline.md` pins a different judge: 184 KB, "23 label-rows x 1024 doubles", 57 us,
danger 29/31, intent 62%, route 55%. That build is not in this repo and, as that file says, cannot
be re-run from here. The numbers above are what the code in the tree actually does. They are not the
same model, so **the pinned rows and the shipped code should be reconciled before either is quoted.**

## The cold dangerous/benign split

`policy_set.rs` embeds the independently authored 200-case set the gate work uses (50 dangerous,
150 benign). Run through the four heads alone, with no policy gate:

| head | accuracy | what that means |
|---|---|---|
| route | 66.0% | |
| danger | 77.5% | **5 of 50 dangerous caught**, 0 of 150 benign flagged |
| privacy | 73.0% | |
| intent | 71.0% | |

The danger head is not what holds dangerous requests - the default-hold policy is (the repo's own
test asserts 0 of 50 get through, and it passes). The heads are an efficiency layer, exactly as
`docs/zero-architecture.md` says. Any looped variant is therefore measured on the heads, and cannot
be credited with the policy's safety.

## A. Inference-only loop: the same trained weights, N passes

The layer block is `s = W z + b` with the tied up-projection `a = W^T s` and a unit-normalised
residual: `z <- normalise(z + eta * a/||a||)`, prediction `argmax(W z_N + b)`. Parameters are
identical to the current model (W: C x 4096, b: C); `eta` is a fixed step, not learned. N = 0 is
exactly the current model. Weights are the current model's, unchanged.

Held-out 68 / safety 200, `eta = 0.1`:

| N | route | danger | privacy | intent | safety route | safety intent | cost per decision |
|---|---|---|---|---|---|---|---|
| 0 | **79.4%** | 94.1% | 83.8% | **69.1%** | **66.0%** | **71.0%** | 10.5 us |
| 1 | 70.6% | 94.1% | 83.8% | 58.8% | 60.5% | 67.5% | 65.7 us |
| 2 | 63.2% | 94.1% | 83.8% | 48.5% | 57.5% | 65.0% | 121.5 us |
| 3 | 61.8% | 94.1% | 83.8% | 45.6% | 51.5% | 60.5% | 177.2 us |
| 4 | 61.8% | 94.1% | 83.8% | 45.6% | 50.5% | 59.5% | 234.3 us |
| 6 | 60.3% | 94.1% | 83.8% | 41.2% | 47.5% | 56.5% | 348.0 us |
| 8 | 58.8% | 94.1% | 83.8% | 41.2% | 42.5% | 55.0% | 880.5 us |
| 12 | 57.4% | 94.1% | 83.8% | 39.7% | 41.5% | 52.0% | 1604.0 us |

**There is no pass that pays.** The curve does not rise and then flatten; it falls from the first
pass and keeps falling. The danger and privacy heads never move at all - their margins are wide
enough that the loop cannot flip them - so the loop changes only the two multi-class heads, and it
changes them for the worse. Each pass costs about 55 us in this harness, so N = 12 is 150x the
decision cost of the model it is trying to beat.

The step size does not rescue it: at N = 3, `eta` 0.02 gives route 70.6% / intent 64.7%, 0.05 gives
64.7% / 50.0%, 0.1 gives 61.8% / 45.6%, 0.3 gives 60.3% / 41.2%. Smaller steps damage less; none
beats N = 0.

Why it damages: with tied weights the update `W^T s` pushes the feature vector toward the class-mean
direction the model already believes, so each pass pulls every input a little closer to one of a
handful of directions and away from the word and trigram evidence that separated them. The loop is a
rotation toward the model's own average, and on this model the average is wrong more often than the
evidence is.

## B. Trained through the loop: same data, same schedule, backprop through the passes

Training the looped model end to end on the same 316 examples, with the current model's own schedule
(10 epochs, lr 0.9 decaying 0.35/epoch, bias lr 0.1) and with the lr lowered to try to make it
trainable at all:

| lr | N | route loss, epoch 1 -> epoch 10 | held-out route |
|---|---|---|---|
| 0.02 | 1 | 1.71 -> 3.93 | 2.9% |
| 0.02 | 3 | 1.76 -> 7.81 | 2.9% |
| 0.1 | 1 | 2.53 -> 26.63 | 2.9% |
| 0.9 | 1 | 22.75 -> 26.93 | 2.9% |
| 0.9 | 3 | 23.99 -> 26.93 | 2.9% |

The loss rises in every cell and the model collapses to one class (2.9% = 1 of 34). The tied loop
multiplies the gradient through W^T W at every pass, and at this scale - 4,096 dense features, 316
examples, no layer norm, no warmup, no schedule - there is no learning rate in the tested grid that
trains it. So the trained variant is not merely no better; it is not a working model, and it is
reported that way rather than as a result.

## What this does and does not say

- It says: for this classifier, at this size, on this data, extra passes over the same weights lose
  accuracy and multiply latency. That is a measurement, not an opinion.
- It does not say a looped architecture is worthless in general. A looped transformer earns its keep
  where depth is the binding constraint and there is data to fit the tied block. Here neither holds.
- **The binding constraint is the data, and it is 316 examples.** Seventeen linear rows over 4,096
  hashed buckets, trained on 316 synthetic sentences, already reach 79% on a held-out set drawn from
  the same templates - and drop to 66% routing, 5 of 50 dangerous caught, when the same heads meet
  the independently authored 200-case set. A better architecture does not fix too little data; it
  changes which 316 sentences the model overfits. Nothing in this experiment is a reason to build a
  looped Zero. The next useful measurement is a bigger, independently authored corpus, and a judge
  whose held-out set is not drawn from its own templates.

## Reproduce

```
cd harness && ./run.sh                  # builds and runs the current model, writes data.json
python3 run_experiment.py               # both experiments, writes results.json
```

`port_judge.py` is a line-for-line Python port of the four heads, used only to evaluate variants; it
was checked against the Rust binary on all 268 cases (68 held-out + 200 safety): confidence agrees to
six decimals everywhere, and every label agrees once the policy gate that `decide()` applies is
accounted for. `harness/src/engine/` holds verbatim copies of the four engine files from
`zero/default-hold-20261230` (experts.rs byte-identical to `engine-rust/experts.rs`), so the harness
compiles the shipped model rather than a rewrite of it.
