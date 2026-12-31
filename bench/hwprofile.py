#!/usr/bin/env python3
"""One definition of "what machine is this".

The bench prints it and the server serves it at GET /v1/profile, so the
chameleon's input has a single definition rather than two that drift apart.

Shape is deliberately flat and stable: the product reads these keys at startup
and picks a tier from them. Adding a key is fine; renaming one is a breaking
change for anything already reading it.
"""
import os
import platform


def _mem_total_gb():
    try:
        with open("/proc/meminfo") as f:
            for line in f:
                if line.startswith("MemTotal:"):
                    return round(int(line.split()[1]) / 1024 / 1024, 2)
    except OSError:
        pass
    return None


def _battery():
    """Battery presence is how a laptop or a phone is told apart from a server."""
    base = "/sys/class/power_supply"
    try:
        for name in os.listdir(base):
            try:
                with open(os.path.join(base, name, "type")) as f:
                    if f.read().strip() == "Battery":
                        return True
            except OSError:
                continue
    except OSError:
        pass
    return False


def _gpu():
    """Device nodes only. No driver queries: a number from a GPU we cannot use
    is worse than no number."""
    return {
        "nvidia_node": os.path.exists("/dev/nvidia0"),
        "dri_node": os.path.exists("/dev/dri"),
        "any": os.path.exists("/dev/nvidia0") or os.path.exists("/dev/dri"),
    }


# The floor Ahmed set. These are the numbers the verdict is judged against,
# not the numbers of whatever machine happens to be running the bench.
FLOOR_PHONE = {"cores": 4, "mem_gb": 3.0}
FLOOR_LAPTOP = {"cores": 2, "mem_gb": 4.0}


def tier(cores, mem_gb, battery):
    """Which of our tiers this machine sits in.

    floor   - at or below the weakest hardware we promise to be legendary on
    standard- a normal machine, still no GPU assumed
    above   - more than we design for; useful for headroom, not for verdicts
    """
    if cores is None or mem_gb is None:
        return "unknown"
    floor = FLOOR_PHONE if battery else FLOOR_LAPTOP
    if cores <= floor["cores"] and mem_gb <= floor["mem_gb"] + 0.5:
        return "floor"
    if cores <= 8 and mem_gb <= 16:
        return "standard"
    return "above"


def hardware_profile():
    cores = os.cpu_count()
    mem = _mem_total_gb()
    bat = _battery()
    return {
        "cores": cores,
        "mem_total_gb": mem,
        "arch": platform.machine(),
        "os": platform.system(),
        "kernel": platform.release(),
        "battery": bat,
        "gpu": _gpu(),
        "tier": tier(cores, mem, bat),
        "floor_definition": {
            "phone": FLOOR_PHONE,
            "laptop": FLOOR_LAPTOP,
            "note": "the floor is what we design for; a faster machine does "
                    "not change the verdict",
        },
    }


if __name__ == "__main__":
    import json
    print(json.dumps(hardware_profile(), indent=1))
