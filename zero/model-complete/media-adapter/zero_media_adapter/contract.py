"""Original vision/speech adapter contract for Zero (piece 6/7).

Idea-level inspiration only: a platform media abstraction in the spirit
of "native ML services behind one contract". No code, assets, or text
were copied from any project. This module is the *contract*: capability
detection, adapter selection, consent-gated capture entry points, and
honest degradation. It contains no vision model, no speech model, and
fabricates no OCR/transcript/labels -- a real backend plugs in behind
`AdapterDescriptor` + `probe`/`run` and supplies those.

Environment input is an injected synthetic dict. Nothing here probes
the host OS, devices, or filesystem, so tests never touch system paths.
"""
from __future__ import annotations

import time
from dataclasses import dataclass, field
from enum import Enum

from .consent import ConsentError, ConsentGate
from .formats import FORMATS, Detection, detect_format, plan_output
from .languages import language_match_score, normalize_language_tag


class Platform(str, Enum):
    APPLE = "apple"       # Apple Vision / Speech services
    ANDROID = "android"   # Android on-device vision / speech services
    WINDOWS = "windows"   # Windows vision / speech services
    LINUX = "linux"       # local runtime placeholder, model plugs in
    WEB = "web"           # browser speech/capture services
    UNKNOWN = "unknown"


class Capability(str, Enum):
    VISION_OCR = "vision_ocr"
    VISION_LABEL = "vision_label"
    SPEECH_IN = "speech_in"       # recognition
    SPEECH_OUT = "speech_out"     # synthesis
    CAMERA = "camera"
    MIC = "mic"
    FILE_INTAKE = "file_intake"
    FILE_OUTPUT = "file_output"
    REALTIME = "realtime"


@dataclass(frozen=True)
class AdapterDescriptor:
    name: str
    platform: Platform
    capabilities: frozenset[Capability]
    languages: tuple[str, ...] = ("en",)
    formats_in: tuple[str, ...] = FORMATS
    formats_out: tuple[str, ...] = FORMATS
    on_device: bool = True
    backend_label: str = "contract_only_no_model_bundled"

    def __post_init__(self) -> None:
        bad_in = [f for f in self.formats_in if f not in FORMATS]
        bad_out = [f for f in self.formats_out if f not in FORMATS]
        if bad_in or bad_out:
            raise ValueError(f"unknown formats: in={bad_in} out={bad_out}")
        # Normalize declared languages once; malformed tags fail fast.
        object.__setattr__(
            self, "languages",
            tuple(normalize_language_tag(t) for t in self.languages))


@dataclass(frozen=True)
class ProbeResult:
    adapter: str
    available: bool
    reason: str
    capabilities: frozenset[Capability]


@dataclass(frozen=True)
class CapabilityReport:
    platform: Platform
    capabilities: frozenset[Capability]
    missing: frozenset[Capability]
    notes: tuple[str, ...]


# Injected-env keys -> capability. File intake/output are pure contract
# functions, so they are always present; everything sensory must be
# explicitly declared by the (synthetic) environment.
_ENV_KEYS: dict[str, Capability] = {
    "vision_ocr": Capability.VISION_OCR,
    "vision_label": Capability.VISION_LABEL,
    "speech_in": Capability.SPEECH_IN,
    "speech_out": Capability.SPEECH_OUT,
    "camera": Capability.CAMERA,
    "mic": Capability.MIC,
    "realtime": Capability.REALTIME,
}


def detect_capabilities(env: dict) -> CapabilityReport:
    """Capability detection from an injected environment description."""
    raw_platform = str(env.get("platform", "unknown")).lower()
    try:
        platform = Platform(raw_platform)
    except ValueError:
        platform = Platform.UNKNOWN
    caps: set[Capability] = {Capability.FILE_INTAKE, Capability.FILE_OUTPUT}
    notes: list[str] = []
    for key, cap in _ENV_KEYS.items():
        if env.get(key) is True:
            caps.add(cap)
    if platform is Platform.UNKNOWN:
        notes.append("platform_unknown_sensory_capabilities_untrusted")
        caps -= {Capability.VISION_OCR, Capability.VISION_LABEL,
                 Capability.SPEECH_IN, Capability.SPEECH_OUT,
                 Capability.REALTIME}
    if Capability.CAMERA in caps or Capability.MIC in caps:
        notes.append("capture_capability_present_consent_still_required")
    missing = frozenset(set(Capability) - caps)
    return CapabilityReport(platform, frozenset(caps), missing,
                            tuple(notes))


@dataclass
class SyntheticAdapter:
    """A contract-conforming adapter double.

    `available`/`live_capabilities` come from the injected environment,
    so selection/fallback logic can be measured without any real
    platform service. `run` returns contract metadata only.
    """
    descriptor: AdapterDescriptor
    available: bool = True
    live_capabilities: frozenset[Capability] | None = None
    unavailable_reason: str = "platform_service_missing"

    def probe(self) -> ProbeResult:
        caps = (self.descriptor.capabilities if self.live_capabilities
                is None else self.live_capabilities)
        if not self.available:
            return ProbeResult(self.descriptor.name, False,
                               self.unavailable_reason, frozenset())
        return ProbeResult(self.descriptor.name, True, "ok",
                           frozenset(caps) & self.descriptor.capabilities)


def _descriptor(name: str, platform: Platform, label: str,
                languages: tuple[str, ...]) -> AdapterDescriptor:
    return AdapterDescriptor(
        name=name, platform=platform,
        capabilities=frozenset(Capability),
        languages=languages, backend_label=label)


def builtin_adapters(env: dict) -> list[SyntheticAdapter]:
    """One descriptor per platform plus the always-present fallback.

    Only the adapter matching env['platform'] is marked available, and
    only with the capabilities the env declares. The fallback is text/
    file only and never pretends to see or hear.
    """
    report = detect_capabilities(env)
    langs = tuple(env.get("languages", ("en",)))
    specs = [
        ("apple-vision-speech", Platform.APPLE,
         "apple_vision_and_speech_services"),
        ("android-vision-speech", Platform.ANDROID,
         "android_on_device_vision_and_speech_services"),
        ("windows-vision-speech", Platform.WINDOWS,
         "windows_vision_and_speech_services"),
        ("linux-local-runtime", Platform.LINUX,
         "linux_local_runtime_model_plugs_in"),
        ("web-speech-capture", Platform.WEB,
         "browser_speech_and_capture_services"),
    ]
    adapters: list[SyntheticAdapter] = []
    for name, platform, label in specs:
        match = platform is report.platform
        adapters.append(SyntheticAdapter(
            descriptor=_descriptor(name, platform, label, langs),
            available=match,
            live_capabilities=report.capabilities if match else frozenset(),
        ))
    adapters.append(SyntheticAdapter(
        descriptor=AdapterDescriptor(
            name="fallback-text-file", platform=Platform.UNKNOWN,
            capabilities=frozenset({Capability.FILE_INTAKE,
                                    Capability.FILE_OUTPUT}),
            languages=langs,
            formats_in=("txt", "json", "csv", "code"),
            formats_out=("txt", "json", "csv", "code"),
            backend_label="honest_text_only_fallback"),
        available=True,
    ))
    return adapters


@dataclass(frozen=True)
class Selection:
    adapter: SyntheticAdapter | None
    score: int
    satisfied: frozenset[Capability]
    missing: frozenset[Capability]
    fallback_used: bool
    reasons: tuple[str, ...]


def select_adapter(adapters: list[SyntheticAdapter], *,
                   platform: Platform,
                   required: frozenset[Capability] = frozenset(),
                   language: str = "en",
                   format_in: str | None = None,
                   format_out: str | None = None) -> Selection:
    """Pick the best available adapter; degrade honestly, never fake.

    Scoring: platform match 100, each required capability 10, language
    exact/primary 20/8, format in/out 5 each, on-device 3. An adapter
    missing a required capability can still win only as a declared
    fallback, with `missing` naming exactly what it cannot do.
    """
    best: Selection | None = None
    for adapter in adapters:
        probe = adapter.probe()
        if not probe.available:
            continue
        desc = adapter.descriptor
        reasons: list[str] = []
        score = 0
        if desc.platform is platform and platform is not Platform.UNKNOWN:
            score += 100
            reasons.append("platform_match")
        satisfied = frozenset(required & probe.capabilities)
        missing = frozenset(required - probe.capabilities)
        score += 10 * len(satisfied) - 25 * len(missing)
        if satisfied:
            reasons.append(f"required_satisfied={len(satisfied)}")
        if missing:
            reasons.append("missing=" + ",".join(sorted(
                c.value for c in missing)))
        lang_score = language_match_score(language, desc.languages)
        score += lang_score
        if lang_score:
            reasons.append(f"language_score={lang_score}")
        if format_in and format_in in desc.formats_in:
            score += 5
            reasons.append("format_in_supported")
        if format_out and format_out in desc.formats_out:
            score += 5
            reasons.append("format_out_supported")
        if desc.on_device:
            score += 3
        is_fallback = desc.platform is Platform.UNKNOWN
        candidate = Selection(adapter, score, satisfied, missing,
                              is_fallback or bool(missing),
                              tuple(reasons))
        if best is None or candidate.score > best.score:
            best = candidate
    if best is None:
        return Selection(None, 0, frozenset(), frozenset(required), True,
                         ("no_adapter_available",))
    return best


@dataclass(frozen=True)
class MediaResult:
    status: str            # ok | degraded | refused
    adapter: str | None
    capability: str
    detail: str
    detection: Detection | None = None
    metadata: dict = field(default_factory=dict)


def intake_file(data: bytes, filename_hint: str | None = None) -> MediaResult:
    """All-formats intake at contract level: detect + route, no decode."""
    det = detect_format(data, filename_hint)
    if det.format == "unknown":
        return MediaResult("degraded", None, "file_intake",
                           "unknown_format_not_routed", det)
    return MediaResult("ok", "contract", "file_intake",
                       f"routed_as_{det.media_kind}", det,
                       {"output_plan": plan_output(det.format).note})


def _capture(adapter: SyntheticAdapter, *, source: str, scope: str,
             capability: Capability, gate: ConsentGate | None,
             data: bytes, filename_hint: str | None,
             now: float | None) -> MediaResult:
    if source == scope:  # live camera/mic capture
        if gate is None:
            return MediaResult("refused", adapter.descriptor.name,
                               capability.value,
                               "consent_gate_required_for_live_capture")
        try:
            gate.require(scope, now=now)
        except ConsentError:
            return MediaResult("refused", adapter.descriptor.name,
                               capability.value, "consent_not_granted")
    elif source != "file":
        return MediaResult("refused", adapter.descriptor.name,
                           capability.value, f"unknown_source_{source}")
    probe = adapter.probe()
    if not probe.available or capability not in probe.capabilities:
        return MediaResult(
            "degraded", adapter.descriptor.name, capability.value,
            "capability_missing_no_result_fabricated",
            detect_format(data, filename_hint) if data else None)
    det = detect_format(data, filename_hint) if data else None
    return MediaResult(
        "ok", adapter.descriptor.name, capability.value,
        "contract_accepted_backend_supplies_content", det,
        {"backend": adapter.descriptor.backend_label,
         "content": None})  # content is the backend's, never invented here


def run_vision(adapter: SyntheticAdapter, data: bytes = b"", *,
               source: str = "file", gate: ConsentGate | None = None,
               filename_hint: str | None = None,
               now: float | None = None) -> MediaResult:
    return _capture(adapter, source=source, scope="camera",
                    capability=Capability.VISION_OCR, gate=gate,
                    data=data, filename_hint=filename_hint, now=now)


def run_speech_in(adapter: SyntheticAdapter, data: bytes = b"", *,
                  source: str = "file", gate: ConsentGate | None = None,
                  filename_hint: str | None = None,
                  now: float | None = None) -> MediaResult:
    return _capture(adapter, source=source, scope="mic",
                    capability=Capability.SPEECH_IN, gate=gate,
                    data=data, filename_hint=filename_hint, now=now)


def run_speech_out(adapter: SyntheticAdapter, text: str, *,
                   language: str = "en") -> MediaResult:
    if not text.strip():
        return MediaResult("refused", adapter.descriptor.name,
                           "speech_out", "empty_text")
    try:
        lang = normalize_language_tag(language)
    except ValueError:
        return MediaResult("refused", adapter.descriptor.name,
                           "speech_out", "malformed_language_tag")
    probe = adapter.probe()
    if not probe.available or Capability.SPEECH_OUT not in probe.capabilities:
        return MediaResult("degraded", adapter.descriptor.name,
                           "speech_out",
                           "capability_missing_no_audio_fabricated",
                           metadata={"language": lang})
    score = language_match_score(lang, adapter.descriptor.languages)
    return MediaResult(
        "ok" if score else "degraded", adapter.descriptor.name,
        "speech_out",
        "contract_accepted_backend_supplies_audio" if score
        else "language_not_declared_by_adapter",
        metadata={"language": lang, "language_score": score,
                  "chars": len(text), "audio": None})


def timed_select_and_detect(adapters: list[SyntheticAdapter], data: bytes,
                            **kwargs) -> tuple[Selection, Detection, float]:
    start = time.perf_counter()
    selection = select_adapter(adapters, **kwargs)
    detection = detect_format(data)
    return selection, detection, (time.perf_counter() - start) * 1000.0
