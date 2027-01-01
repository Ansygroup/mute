#!/usr/bin/env python3
"""One-shot baseline: fresh interpreter + fresh pipeline per request.

This is the old sidecar shape whose ~82-162 ms spawn cost motivated
the resident service. Reads one JSON decide payload on stdin (same
validation as the resident service), prints the trace JSON on stdout.
Used only by bench.py for an honest same-machine comparison.
"""
import json
import sys

from zero_resident import parse_body, validate_decide_payload
from zero_pipeline import ZeroPipeline


def main():
    kwargs = validate_decide_payload(parse_body(sys.stdin.buffer.read()))
    pipeline = ZeroPipeline()
    try:
        trace = pipeline.decide(**kwargs)
    finally:
        pipeline.close()
    json.dump(trace, sys.stdout, allow_nan=False)
    sys.stdout.write("\n")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
