"""Original streaming voice-activity detector (VAD) for Zero.

Written from scratch for this project. No third-party code, assets, or text.

Design (all decisions are this module's own):
  * Fixed 10 ms frames. Each frame is reduced to two features:
    RMS energy in dBFS and zero-crossing rate (ZCR).
  * A short calibration window estimates the ambient noise floor
    (median frame energy). Very loud frames bypass calibration so speech
    starting at t=0 is not swallowed when it is clearly speech-level.
  * Hysteresis: starting speech needs energy >= noise_floor + start_delta
    (and >= an absolute floor); continuing speech only needs
    energy >= noise_floor + end_delta. The gap stops threshold chatter.
  * A ZCR gate rejects broadband white-noise-like frames whose energy
    alone would look like speech. Loud high-ZCR frames may continue a
    confirmed segment for a bounded hold (fricative tails) but can
    never start or confirm one. Known cost: fricative-only speech
    (e.g. a sustained /s/-like sound with no voicing) is missed; this
    is measured in benchmark.py, not hidden.
  * Minimum speech duration: a candidate must stay active this long
    before a segment opens, so clicks and short bursts are suppressed.
  * Minimum silence (hangover): a segment only closes after this much
    continuous silence, so short internal pauses are bridged.
  * Maximum segment duration: a long segment is split at a frame
    boundary. If the split frame itself is speech, the new segment
    resumes on that exact frame, already confirmed -- it does not go
    back through candidate confirmation, the frame is counted exactly
    once, and the two segments are contiguous (no gap, no overlap).
    If silence arrives at the cap instead, no empty continuation
    segment is created.
  * Pre-roll: each emitted segment reports both its speech core
    (core_start_frame..core_end_frame) and a padded start that reaches
    pre_roll_ms earlier, so a downstream recogniser hears the onset.
    Pre-roll is clamped so it never overlaps the previous segment;
    continuation segments after a max-split get zero pre-roll because
    the previous segment already contains that audio.

The detector is language-agnostic by construction: it never sees text,
phonemes, or a language model, only energy and ZCR. That is a statement
about the mechanism, not a claim of measured accuracy on real Arabic
(or any real) speech -- see README.md limits.

State is O(1): a handful of scalars plus the calibration buffer
(fixed size). No audio is retained; the caller keeps its own ring
buffer if it wants the pre-roll samples.
"""

from __future__ import annotations

import math
from dataclasses import dataclass, field

__all__ = ["VadConfig", "VadSegment", "VoiceActivityDetector", "frame_features"]


@dataclass(frozen=True)
class VadConfig:
    frame_ms: int = 10
    sample_rate: int = 16_000

    # Calibration: frames used to estimate the noise floor at stream start.
    calibration_frames: int = 20          # 200 ms
    calibration_bypass_db: float = -40.0  # voiced & louder than this = speech now
    # (white-noise ambient cannot bypass: the ZCR gate still applies)

    # Hysteresis thresholds relative to the adaptive noise floor.
    start_delta_db: float = 10.0
    end_delta_db: float = 5.0
    # Absolute floors so a near-silent room does not make rustles "speech".
    start_min_db: float = -48.0
    end_min_db: float = -53.0
    # ZCR gate: frames above this look like broadband noise, not voicing.
    zcr_max: float = 0.40
    # Loud high-ZCR frames may *continue* a segment this long (fricative
    # tails like /s/ at a word end) but never start one. Bounded so a
    # noise burst after speech extends the segment by at most this much.
    fricative_hold_ms: int = 200

    min_speech_ms: int = 100
    min_silence_ms: int = 300
    max_segment_ms: int = 3_000
    pre_roll_ms: int = 200

    # Noise-floor adaptation while idle (exponential moving average).
    noise_ema_alpha: float = 0.02
    noise_floor_min_db: float = -80.0
    noise_floor_max_db: float = -20.0
    initial_noise_floor_db: float = -55.0

    def frames(self, ms: int) -> int:
        return max(1, round(ms / self.frame_ms))


@dataclass(frozen=True)
class VadSegment:
    """One closed speech segment. Frame indices are [start, end)."""

    start_frame: int        # includes pre-roll
    core_start_frame: int   # first frame judged speech
    core_end_frame: int     # one past the last frame judged speech
    frame_ms: int
    reason: str             # "silence" | "max_split" | "flush"
    continued: bool = False  # True when resumed after a max-split

    @property
    def start_ms(self) -> int:
        return self.start_frame * self.frame_ms

    @property
    def core_start_ms(self) -> int:
        return self.core_start_frame * self.frame_ms

    @property
    def core_end_ms(self) -> int:
        return self.core_end_frame * self.frame_ms

    @property
    def pre_roll_frames(self) -> int:
        return self.core_start_frame - self.start_frame


def frame_features(samples) -> tuple[float, float]:
    """Return (rms_dbfs, zero_crossing_rate) for one frame of floats."""
    n = len(samples)
    if n == 0:
        return -120.0, 0.0
    energy = 0.0
    crossings = 0
    prev = samples[0]
    for x in samples:
        energy += x * x
        if (x >= 0.0) != (prev >= 0.0):
            crossings += 1
        prev = x
    rms = math.sqrt(energy / n)
    db = 20.0 * math.log10(rms) if rms > 0.0 else -120.0
    return db, crossings / n


# Internal states.
_CALIBRATING, _IDLE, _CANDIDATE, _SPEECH = range(4)


@dataclass
class VoiceActivityDetector:
    config: VadConfig = field(default_factory=VadConfig)

    def __post_init__(self) -> None:
        cfg = self.config
        self._min_speech = cfg.frames(cfg.min_speech_ms)
        self._min_silence = cfg.frames(cfg.min_silence_ms)
        self._max_segment = cfg.frames(cfg.max_segment_ms)
        self._pre_roll = round(cfg.pre_roll_ms / cfg.frame_ms)
        self._fricative_hold = cfg.frames(cfg.fricative_hold_ms)
        self.reset()

    def reset(self) -> None:
        cfg = self.config
        self._state = _CALIBRATING if cfg.calibration_frames > 0 else _IDLE
        self._calib: list[float] = []
        self._noise_floor = cfg.initial_noise_floor_db
        self._frame_index = 0
        self._candidate_start = -1
        self._candidate_count = 0
        self._core_start = -1
        self._last_speech_frame = -1
        self._silence_count = 0
        self._continued = False
        self._fricative_run = 0
        self._prev_core_end = 0
        # Counters for honest reporting.
        self.frames_seen = 0
        self.candidates_rejected = 0
        self.segments_emitted = 0

    # -- thresholds -----------------------------------------------------
    @property
    def noise_floor_db(self) -> float:
        return self._noise_floor

    @property
    def start_threshold_db(self) -> float:
        cfg = self.config
        return max(cfg.start_min_db, self._noise_floor + cfg.start_delta_db)

    @property
    def end_threshold_db(self) -> float:
        cfg = self.config
        return max(cfg.end_min_db, self._noise_floor + cfg.end_delta_db)

    # -- input ----------------------------------------------------------
    def push_frame(self, samples) -> list[VadSegment]:
        """Feed one frame of float samples in [-1, 1]. Returns closed segments."""
        db, zcr = frame_features(samples)
        return self.push_feature(db, zcr)

    def push_feature(self, energy_db: float, zcr: float) -> list[VadSegment]:
        """Feed precomputed features (for a small on-device front end)."""
        cfg = self.config
        idx = self._frame_index
        self._frame_index += 1
        self.frames_seen += 1
        closed: list[VadSegment] = []

        if self._state == _CALIBRATING:
            if energy_db >= cfg.calibration_bypass_db and zcr <= cfg.zcr_max:
                # Clearly speech-level: finish calibration with what we
                # have (or the initial floor) and process this frame.
                self._finish_calibration()
            else:
                self._calib.append(energy_db)
                if len(self._calib) >= cfg.calibration_frames:
                    self._finish_calibration()
                return closed

        voiced = zcr <= cfg.zcr_max
        start_active = energy_db >= self.start_threshold_db and voiced
        # Continuation accepts loud unvoiced frames up to the hold limit.
        if energy_db >= self.end_threshold_db and not voiced:
            self._fricative_run += 1
        else:
            self._fricative_run = 0
        # Candidate confirmation requires voiced frames; the fricative
        # hold only continues already-confirmed speech. Otherwise one
        # chance low-ZCR noise frame could confirm a noise burst.
        candidate_active = energy_db >= self.end_threshold_db and voiced
        end_active = energy_db >= self.end_threshold_db and (
            voiced or self._fricative_run <= self._fricative_hold)

        if self._state == _IDLE:
            if start_active:
                self._state = _CANDIDATE
                self._candidate_start = idx
                self._candidate_count = 1
                if self._candidate_count >= self._min_speech:
                    self._confirm_candidate()
            else:
                self._adapt_noise_floor(energy_db)

        elif self._state == _CANDIDATE:
            if candidate_active:
                self._candidate_count += 1
                if self._candidate_count >= self._min_speech:
                    self._confirm_candidate()
                    self._last_speech_frame = idx
            else:
                # Too short / faded: suppressed false start.
                self.candidates_rejected += 1
                self._state = _IDLE
                self._candidate_count = 0
                self._adapt_noise_floor(energy_db)

        elif self._state == _SPEECH:
            if end_active and idx - self._core_start >= self._max_segment:
                # Resume-on-split-frame: close at the cap and reopen on
                # this exact speech frame, already confirmed. The frame
                # belongs to the new segment only -- counted once, no
                # gap, no re-confirmation delay.
                closed.append(self._close_segment(
                    core_end=self._core_start + self._max_segment,
                    reason="max_split"))
                self._core_start = idx
                self._continued = True
                self._last_speech_frame = idx
                self._silence_count = 0
            elif end_active:
                self._last_speech_frame = idx
                self._silence_count = 0
            else:
                self._silence_count += 1
                if self._silence_count >= self._min_silence:
                    closed.append(self._close_segment(
                        core_end=self._last_speech_frame + 1,
                        reason="silence"))
                    self._state = _IDLE
                    self._silence_count = 0
                    self._adapt_noise_floor(energy_db)
        return closed

    def flush(self) -> list[VadSegment]:
        """End of stream: close an open segment; drop an unconfirmed candidate."""
        closed: list[VadSegment] = []
        if self._state == _SPEECH:
            closed.append(self._close_segment(
                core_end=self._last_speech_frame + 1, reason="flush"))
        elif self._state == _CANDIDATE:
            self.candidates_rejected += 1
        self._state = _IDLE
        self._candidate_count = 0
        self._silence_count = 0
        return closed

    # -- internals --------------------------------------------------------
    def _finish_calibration(self) -> None:
        if self._calib:
            ordered = sorted(self._calib)
            median = ordered[len(ordered) // 2]
            cfg = self.config
            self._noise_floor = min(cfg.noise_floor_max_db,
                                    max(cfg.noise_floor_min_db, median))
            self._calib = []
        self._state = _IDLE

    def _adapt_noise_floor(self, energy_db: float) -> None:
        cfg = self.config
        # Only track frames below the start threshold; never chase speech.
        if energy_db < self.start_threshold_db:
            a = cfg.noise_ema_alpha
            updated = (1.0 - a) * self._noise_floor + a * energy_db
            self._noise_floor = min(cfg.noise_floor_max_db,
                                    max(cfg.noise_floor_min_db, updated))

    def _confirm_candidate(self) -> None:
        self._state = _SPEECH
        self._core_start = self._candidate_start
        self._last_speech_frame = self._candidate_start + self._candidate_count - 1
        self._silence_count = 0
        self._continued = False
        self._candidate_count = 0

    def _close_segment(self, core_end: int, reason: str) -> VadSegment:
        if self._continued:
            start = self._core_start  # previous segment holds the context
        else:
            start = max(self._prev_core_end, self._core_start - self._pre_roll, 0)
        segment = VadSegment(
            start_frame=start,
            core_start_frame=self._core_start,
            core_end_frame=core_end,
            frame_ms=self.config.frame_ms,
            reason=reason,
            continued=self._continued,
        )
        self._prev_core_end = core_end
        self.segments_emitted += 1
        return segment
