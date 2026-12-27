import subprocess, json, re, os, statistics, hashlib
here = os.path.dirname(os.path.abspath(__file__))
runs = []
for rep in range(3):
    for mode in (["before","after"] if rep % 2 == 0 else ["after","before"]):
        p = subprocess.run(["/usr/bin/time","-v","./target/release/scout10-10000",mode,"../"],
                           cwd=here, capture_output=True, text=True)
        line = [l for l in p.stdout.splitlines() if l.startswith("{")][-1]
        r = json.loads(line)
        m = re.search(r"Maximum resident set size \(kbytes\): (\d+)", p.stderr)
        r["rss_kb"] = int(m.group(1)) if m else None
        r["rep"] = rep
        runs.append(r)
        print(mode, rep, r["ok"], round(r["task_ms"]), r["rss_kb"], r["ctx_total"])
json.dump(runs, open(os.path.join(here,"runs.json"),"w"), indent=1)
for mode in ["before","after"]:
    rs = [r for r in runs if r["mode"]==mode]
    print(mode, "median task_ms", statistics.median(r["task_ms"] for r in rs),
          "build_ms", statistics.median(r["build_ms"] for r in rs),
          "rss_kb", statistics.median(r["rss_kb"] for r in rs),
          "ok", [r["ok"] for r in rs])
