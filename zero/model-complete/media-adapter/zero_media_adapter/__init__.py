"""Zero media adapter contract (original, synthetic-only measurements)."""
from .consent import ConsentError, ConsentGate
from .contract import (
    AdapterDescriptor, Capability, CapabilityReport, MediaResult, Platform,
    ProbeResult, Selection, SyntheticAdapter, builtin_adapters,
    detect_capabilities, intake_file, run_speech_in, run_speech_out,
    run_vision, select_adapter,
)
from .formats import FORMATS, Detection, detect_format, plan_output
from .languages import (
    fallback_chain, language_match_score, normalize_language_tag,
    parse_language_tag,
)

__all__ = [
    "AdapterDescriptor", "Capability", "CapabilityReport", "ConsentError",
    "ConsentGate", "Detection", "FORMATS", "MediaResult", "Platform",
    "ProbeResult", "Selection", "SyntheticAdapter", "builtin_adapters",
    "detect_capabilities", "detect_format", "fallback_chain",
    "intake_file", "language_match_score", "normalize_language_tag",
    "parse_language_tag", "plan_output", "run_speech_in",
    "run_speech_out", "run_vision", "select_adapter",
]
