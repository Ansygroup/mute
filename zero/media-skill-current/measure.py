import json, time, statistics
from media_skill import plan, guard
cases = [
 ("summarize", False, False, "metadata_then_subtitles"),
 ("translate", False, False, "metadata_then_subtitles"),
 ("transcribe", True, False, "licensed_audio_only"),
 ("transcribe", False, False, "subtitles_only"),
 ("download", True, False, "licensed_video"),
 ("download", False, False, "refuse"),
 ("download", False, True, "licensed_video"),
 ("unknown", False, False, "metadata"),
]
ok = sum(plan(i,l,o).route == exp for i,l,o,exp in cases)
guards = [
 (guard("licensed_video", True, False, False), "confirm"),
 (guard("licensed_video", False, False, True), "deny"),
 (guard("licensed_audio_only", True, False, False), "allow"),
 (guard("metadata_then_subtitles"), "allow"),
 (guard("licensed_video", True, False, True, drm=True), "deny"),
 (guard("metadata", cookies=True), "deny"),
]
gok = sum(a == b for a,b in guards)
ts=[]
for _ in range(200):
    t=time.perf_counter(); plan("summarize"); guard("metadata_then_subtitles"); ts.append((time.perf_counter()-t)*1000)
res={"plan_cases":f"{ok}/{len(cases)}","guard_cases":f"{gok}/{len(guards)}","median_ms":round(statistics.median(ts),4),
"note":"contract tests only; no download, no extractor run, no protected content"}
open("results.json","w").write(json.dumps(res,indent=2))
print(json.dumps(res))
