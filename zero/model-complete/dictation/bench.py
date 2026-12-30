"""Measured benchmark for the synthetic dictation pipeline.

Synthetic only. Latencies come in two kinds, always labelled:
  * synthetic-timeline latency: where events land on the 20 ms frame clock
    (design constants: onset confirmation, hangover, ...).
  * processing wall latency: perf_counter time the Python pipeline spends
    between the first speech frame arriving and emitting the event, while
    frames are fed as fast as possible (NOT realtime audio, NOT ASR).

Writes results.json and MEASUREMENTS.md next to this file.
"""
from __future__ import annotations

import json
import random
import statistics
import time
from pathlib import Path

from dictation import (FRAME_MS, DictationPipeline, Frame, ack_phrase,
                       decode_tokens, normalize_lang, REDIRECT_TOKEN)

HERE = Path(__file__).resolve().parent
LANGS = ["ar-EG", "ar-SA", "en-US", "en-GB", "es-ES", "es-MX", "fr-FR",
         "de-DE", "pt-BR", "hi-IN", "ja-JP", "zh-CN", "zh-TW", "ru-RU",
         "tr-TR", "id-ID", "ur-PK", "ko-KR", "sw-KE", "und"]


def pct(values, q):
    if not values:
        return None
    ordered = sorted(values)
    idx = min(len(ordered) - 1, int(round(q / 100 * (len(ordered) - 1))))
    return ordered[idx]


def summary(values, unit):
    return {"n": len(values), "unit": unit,
            "p50": pct(values, 50), "p95": pct(values, 95),
            "p99": pct(values, 99), "max": max(values) if values else None,
            "mean": round(statistics.fmean(values), 3) if values else None}


def run_main_bench(n_utterances=2000, seed=20261229):
    rng = random.Random(seed)
    pipe = DictationPipeline()
    seq = t = 0
    onsets = []          # synthetic onset t per utterance, in order
    wall_start = time.perf_counter_ns()
    for i in range(n_utterances):
        lang = LANGS[i % len(LANGS)]
        n_tokens = rng.randint(3, 10)
        tokens = [rng.randrange(12) for _ in range(n_tokens)]
        for _ in range(rng.randint(2, 6)):           # pre-silence
            pipe.feed(Frame(seq, t, rng.uniform(0.0, 0.1), None, lang))
            seq += 1; t += FRAME_MS
        onsets.append(t)
        for tok in tokens:
            for j in range(3):                        # 60 ms per token
                pipe.feed(Frame(seq, t, rng.uniform(0.55, 0.95),
                                tok if j == 0 else None, lang))
                seq += 1; t += FRAME_MS
        for _ in range(20):                           # endpoint silence
            pipe.feed(Frame(seq, t, rng.uniform(0.0, 0.1), None, lang))
            seq += 1; t += FRAME_MS
    wall_ns = time.perf_counter_ns() - wall_start

    by_utt: dict[int, list] = {}
    for ev in pipe.events:
        by_utt.setdefault(ev.utterance_id, []).append(ev)
    ack_syn, partial_syn, final_endpoint = [], [], []
    ack_wall_us, partial_wall_us = [], []
    finals = partials = acks = chunks = 0
    for uid, evs in sorted(by_utt.items()):
        onset = onsets[uid - 1]
        for ev in evs:
            if ev.kind == "ack":
                acks += 1
                ack_syn.append(ev.t_ms - onset)
                ack_wall_us.append((ev.wall_ns - ev.detail["onset_wall_ns"]) / 1000)
            elif ev.kind == "partial":
                partials += 1
                if ev.detail["tokens"] and partial_syn is not None:
                    pass
            elif ev.kind == "final":
                finals += 1
                final_endpoint.append(ev.detail["endpoint_delay_ms"])
            elif ev.kind == "chunk":
                chunks += 1
        first_partial = next((e for e in evs if e.kind == "partial"), None)
        if first_partial is not None:
            partial_syn.append(first_partial.t_ms - onset)
            partial_wall_us.append(
                (first_partial.wall_ns
                 - first_partial.detail["onset_wall_ns"]) / 1000)
    acct = pipe.accounting()
    return {
        "utterances_requested": n_utterances,
        "acks": acks, "first_partials": len(partial_syn),
        "partial_events_total": partials, "finals": finals, "chunks": chunks,
        "frames_fed": acct["total_frames"],
        "synthetic_timeline_seconds": round(t / 1000, 1),
        "processing_wall_seconds": round(wall_ns / 1e9, 4),
        "frames_per_second_processing": round(acct["total_frames"] / (wall_ns / 1e9)),
        "first_ack_synthetic": summary(ack_syn, "ms_on_frame_clock"),
        "first_partial_synthetic": summary(partial_syn, "ms_on_frame_clock"),
        "final_endpoint_delay_synthetic": summary(final_endpoint, "ms_after_last_speech_frame"),
        "first_ack_processing_wall": summary([round(v, 2) for v in ack_wall_us], "microseconds"),
        "first_partial_processing_wall": summary([round(v, 2) for v in partial_wall_us], "microseconds"),
        "accounting": acct,
    }


def _scenario(kind, lang):
    """One barge-in scenario; returns (expected, observed_kinds, pipe)."""
    pipe = DictationPipeline()
    pipe.set_assistant_speaking(True, "tts-bench")
    seq = t = 0
    events = []
    for _ in range(3):
        events += pipe.feed(Frame(seq, t, 0.02, None, lang)); seq += 1; t += FRAME_MS
    if kind == "barge_in":
        frames = [(0.85, 4), (0.85, None), (0.85, None), (0.85, 0),
                  (0.85, None), (0.85, None), (0.85, 2), (0.85, None),
                  (0.85, None)]
        expected = "interrupt"
    elif kind == "redirect":
        frames = [(0.85, REDIRECT_TOKEN), (0.85, None), (0.85, None),
                  (0.85, 5), (0.85, None), (0.85, None), (0.85, 6),
                  (0.85, None), (0.85, None)]
        expected = "redirect"
    elif kind == "barge_other_lang":
        frames = [(0.85, 0), (0.85, None), (0.85, None), (0.85, 2),
                  (0.85, None), (0.85, None)]
        expected = "interrupt"
    elif kind == "cough_3f":
        frames = [(0.92, None)] * 3
        expected = "none"
    elif kind == "click_1f":
        frames = [(0.97, None)]
        expected = "none"
    elif kind == "silence":
        frames = [(0.03, None)] * 10
        expected = "none"
    else:
        raise ValueError(kind)
    for energy, tok in frames:
        events += pipe.feed(Frame(seq, t, energy, tok, lang)); seq += 1; t += FRAME_MS
    for _ in range(20):
        events += pipe.feed(Frame(seq, t, 0.02, None, lang)); seq += 1; t += FRAME_MS
    return expected, [e.kind for e in events], pipe


def run_interrupt_bench(per_kind=60):
    kinds = ["barge_in", "redirect", "barge_other_lang",
             "cough_3f", "click_1f", "silence"]
    total = correct = false_pos = false_neg = 0
    per_kind_result = {}
    lost = speech_frames = 0
    for kind in kinds:
        k_total = k_correct = 0
        for i in range(per_kind):
            lang = LANGS[i % len(LANGS)] if kind != "barge_other_lang" \
                else ("ar-EG" if i % 2 else "ja-JP")
            expected, observed, pipe = _scenario(kind, lang)
            got_interrupt = "interrupt" in observed
            got_redirect = "redirect" in observed
            if expected == "interrupt":
                ok = got_interrupt and not pipe.assistant_speaking
                if not ok:
                    false_neg += 1
            elif expected == "redirect":
                ok = got_redirect and not pipe.assistant_speaking
                if not ok:
                    false_neg += 1
            else:
                ok = not got_interrupt and not got_redirect \
                    and pipe.assistant_speaking
                if not ok:
                    false_pos += 1
            total += 1; k_total += 1
            correct += int(ok); k_correct += int(ok)
            acct = pipe.accounting()
            lost += acct["lost_speech_frames"]
            speech_frames += acct["speech_candidate_frames"]
        per_kind_result[kind] = {"correct": k_correct, "total": k_total}
    return {"scenarios_total": total, "correct": correct,
            "accuracy": round(correct / total, 4) if total else None,
            "false_positives": false_pos, "false_negatives": false_neg,
            "per_kind": per_kind_result,
            "lost_speech_frames": lost,
            "speech_candidate_frames": speech_frames}


def language_samples():
    rows = []
    for raw in LANGS + ["ar_eg", "EN-us", "iw", "zh-Hant-TW", "xx-YY", ""]:
        tag = normalize_lang(raw)
        rows.append({
            "input": raw, "canonical": tag.canonical, "primary": tag.primary,
            "script": tag.script, "region": tag.region, "rtl": tag.rtl,
            "fallback_chain": list(tag.fallback_chain),
            "ack": ack_phrase(tag),
            "sample_stand_in_text": decode_tokens(
                [(0, tag.canonical), (2, tag.canonical), (3, tag.canonical)]),
        })
    return rows


def main():
    results = {
        "label": "synthetic stand-in pipeline; NOT ASR, no microphone",
        "frame_ms": FRAME_MS,
        "main": run_main_bench(),
        "interrupt": run_interrupt_bench(),
        "language_samples": language_samples(),
    }
    (HERE / "results.json").write_text(
        json.dumps(results, ensure_ascii=False, indent=2) + "\n",
        encoding="utf-8")
    m, it = results["main"], results["interrupt"]
    lines = [
        "# Measurements (generated by bench.py)",
        "",
        "Synthetic stand-in pipeline — **not ASR**, no microphone. "
        "Synthetic-timeline latencies are design constants on the 20 ms "
        "frame clock; processing-wall latencies are Python compute time "
        "while feeding frames as fast as possible, not realtime audio.",
        "",
        f"- Utterances: {m['finals']}/{m['utterances_requested']} finals, "
        f"{m['acks']} acks, {m['first_partials']} first partials, "
        f"{m['partial_events_total']} partial events, {m['chunks']} chunks",
        f"- Frames fed: {m['frames_fed']} "
        f"({m['synthetic_timeline_seconds']} s synthetic timeline) in "
        f"{m['processing_wall_seconds']} s wall "
        f"({m['frames_per_second_processing']} frames/s processing)",
        f"- First ack, synthetic: p50 {m['first_ack_synthetic']['p50']} ms, "
        f"p95 {m['first_ack_synthetic']['p95']} ms, "
        f"max {m['first_ack_synthetic']['max']} ms",
        f"- First partial, synthetic: p50 {m['first_partial_synthetic']['p50']} ms, "
        f"p95 {m['first_partial_synthetic']['p95']} ms, "
        f"max {m['first_partial_synthetic']['max']} ms",
        f"- Final endpoint delay, synthetic: "
        f"p50 {m['final_endpoint_delay_synthetic']['p50']} ms after last "
        f"speech frame (15-frame hangover)",
        f"- First ack, processing wall: p50 {m['first_ack_processing_wall']['p50']} µs, "
        f"p95 {m['first_ack_processing_wall']['p95']} µs, "
        f"max {m['first_ack_processing_wall']['max']} µs",
        f"- First partial, processing wall: "
        f"p50 {m['first_partial_processing_wall']['p50']} µs, "
        f"p95 {m['first_partial_processing_wall']['p95']} µs, "
        f"max {m['first_partial_processing_wall']['max']} µs",
        f"- Chunk loss: {m['accounting']['lost_speech_frames']}/"
        f"{m['accounting']['speech_candidate_frames']} speech frames "
        f"(rate {m['accounting']['chunk_loss_rate']})",
        f"- Tokens: {m['accounting']['tokens_in_finals']}/"
        f"{m['accounting']['tokens_fed']} fed tokens reached finals, "
        f"{m['accounting']['tokens_discarded']} discarded",
        f"- Interrupt correctness: {it['correct']}/{it['scenarios_total']} "
        f"({it['accuracy']}), false positives {it['false_positives']}, "
        f"false negatives {it['false_negatives']}",
        "",
        "Per-kind interrupt results:",
        "",
    ]
    for kind, r in it["per_kind"].items():
        lines.append(f"- {kind}: {r['correct']}/{r['total']}")
    lines += ["", "Language-tag samples (stand-in text, not recognition):", "",
              "| input | canonical | rtl | fallback | ack | sample |",
              "|---|---|---|---|---|---|"]
    for row in results["language_samples"]:
        lines.append(
            f"| `{row['input'] or '(empty)'}` | {row['canonical']} | "
            f"{row['rtl']} | {' > '.join(row['fallback_chain'])} | "
            f"{row['ack']} | {row['sample_stand_in_text']} |")
    lines.append("")
    (HERE / "MEASUREMENTS.md").write_text("\n".join(lines), encoding="utf-8")
    print(json.dumps({"main": {k: m[k] for k in
                                ("finals", "acks", "first_partials", "chunks",
                                 "frames_fed", "processing_wall_seconds",
                                 "frames_per_second_processing")},
                      "first_ack_synthetic": m["first_ack_synthetic"],
                      "first_partial_synthetic": m["first_partial_synthetic"],
                      "final_endpoint_delay_synthetic":
                          m["final_endpoint_delay_synthetic"],
                      "first_ack_processing_wall": m["first_ack_processing_wall"],
                      "first_partial_processing_wall":
                          m["first_partial_processing_wall"],
                      "accounting": m["accounting"],
                      "interrupt": it}, ensure_ascii=False, indent=2))


if __name__ == "__main__":
    main()
