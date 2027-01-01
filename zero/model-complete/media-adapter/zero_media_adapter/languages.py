"""Original BCP-47-style language tag handling (subset, no copied tables).

Global by construction: any well-formed primary language subtag is
accepted, not a fixed allow-list. This validates tag *shape* and builds
fallback chains; it does not claim a speech/vision model exists for
every tag -- adapter descriptors declare what they actually support.
"""
from __future__ import annotations

import re
from dataclasses import dataclass

_TAG = re.compile(
    r"^(?P<lang>[A-Za-z]{2,3})"
    r"(?:-(?P<script>[A-Za-z]{4}))?"
    r"(?:-(?P<region>[A-Za-z]{2}|[0-9]{3}))?"
    r"(?P<variants>(?:-[A-Za-z0-9]{5,8})*)$"
)

# Primary subtags conventionally written right-to-left. Small factual set.
_RTL_PRIMARY = {"ar", "he", "fa", "ur", "ps", "dv", "yi", "ckb", "sd"}


@dataclass(frozen=True)
class LanguageTag:
    primary: str
    script: str | None
    region: str | None
    variants: tuple[str, ...]

    def __str__(self) -> str:
        parts = [self.primary]
        if self.script:
            parts.append(self.script)
        if self.region:
            parts.append(self.region)
        parts.extend(self.variants)
        return "-".join(parts)

    @property
    def is_rtl(self) -> bool:
        return self.primary in _RTL_PRIMARY


def parse_language_tag(tag: str) -> LanguageTag:
    if not isinstance(tag, str) or not tag.strip():
        raise ValueError("language tag must be a non-empty string")
    cleaned = tag.strip().replace("_", "-")
    if cleaned.lower() == "und":
        return LanguageTag("und", None, None, ())
    m = _TAG.match(cleaned)
    if not m:
        raise ValueError(f"malformed language tag: {tag!r}")
    variants = tuple(
        v.lower() for v in m.group("variants").split("-") if v
    )
    return LanguageTag(
        primary=m.group("lang").lower(),
        script=m.group("script").title() if m.group("script") else None,
        region=m.group("region").upper() if m.group("region") else None,
        variants=variants,
    )


def normalize_language_tag(tag: str) -> str:
    return str(parse_language_tag(tag))


def fallback_chain(tag: str, default: str = "en") -> tuple[str, ...]:
    """Most-specific to least: zh-Hant-TW -> zh-Hant -> zh -> <default>."""
    parsed = parse_language_tag(tag)
    chain: list[str] = [str(parsed)]
    if parsed.variants:
        chain.append(str(LanguageTag(parsed.primary, parsed.script,
                                     parsed.region, ())))
    if parsed.region and parsed.script:
        chain.append(f"{parsed.primary}-{parsed.script}")
    if parsed.region or parsed.script:
        chain.append(parsed.primary)
    default_norm = normalize_language_tag(default)
    if default_norm not in chain:
        chain.append(default_norm)
    # De-duplicate, keep order.
    seen: set[str] = set()
    out: list[str] = []
    for item in chain:
        if item not in seen:
            seen.add(item)
            out.append(item)
    return tuple(out)


def language_match_score(wanted: str, offered: tuple[str, ...]) -> int:
    """20 exact, 12 same primary+script, 8 same primary, 0 no match."""
    try:
        want = parse_language_tag(wanted)
    except ValueError:
        return 0
    best = 0
    for raw in offered:
        try:
            have = parse_language_tag(raw)
        except ValueError:
            continue
        if str(have) == str(want):
            return 20
        if have.primary == want.primary:
            if want.script and have.script == want.script:
                best = max(best, 12)
            else:
                best = max(best, 8)
    return best
