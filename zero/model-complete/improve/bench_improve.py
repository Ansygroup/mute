#!/usr/bin/env python3
"""Zero improve bench: warm paths, streaming+memory, field context,
Arabic STT, integrated task. Local only, measured, honest limits."""
import json, os, subprocess, sys, time, urllib.request, pathlib, signal

ROOT = pathlib.Path.home() / "workspace/mute-local-complete"
OUT = ROOT / "zero-improve"
R = {"machine_load_start": os.getloadavg()}
procs = []

def start(cmd, env=None, log=None, cwd=None):
    e = dict(os.environ); e.update(env or {})
    f = open(log, "wb") if log else subprocess.DEVNULL
    p = subprocess.Popen(cmd, env=e, stdout=f, stderr=subprocess.STDOUT, cwd=cwd)
    procs.append(p); return p

def wait_url(url, timeout=120):
    t0 = time.time()
    while time.time() - t0 < timeout:
        try:
            with urllib.request.urlopen(url, timeout=3) as r:
                if r.status == 200: return round(time.time()-t0, 2)
        except Exception: time.sleep(1)
    return None

def post(url, data, ctype="application/json", timeout=600):
    req = urllib.request.Request(url, data=data, headers={"Content-Type": ctype})
    t0 = time.time()
    try:
        with urllib.request.urlopen(req, timeout=timeout) as r:
            body = r.read()
    except urllib.error.HTTPError as e:
        body = e.read()
    return body, round(time.time()-t0, 3)

try:
    # --- talk model + mute (new binary) ---
    start([str(pathlib.Path.home()/"workspace/local-llm/bin/llama-b13709/llama-server"),
           "-m", str(pathlib.Path.home()/"workspace/local-llm/models/qwen2.5-0.5b-instruct-q4_k_m.gguf"),
           "--host","127.0.0.1","--port","18080","-t","2","-tb","2","-c","2048","--parallel","1","--no-webui"],
          log=str(OUT/"llama.log"))
    R["llama_ready_s"] = wait_url("http://127.0.0.1:18080/health")
    start([str(OUT/"mute-new")], env={"MUTE_LOCAL_MODEL_PORT":"18080","MUTE_PORT":"18765",
          "MUTE_NO_OPEN":"1","MUTE_DATA_DIR":str(OUT/"data"),"MUTE_VOICE_DAEMON_PORT":"18766",
          "MUTE_EYE_SERVER_PORT":"18081"}, log=str(OUT/"mute.log"), cwd=str(ROOT))
    R["mute_ready_s"] = wait_url("http://127.0.0.1:18765/health")

    # --- 2) streaming + conversation memory ---
    def stream(text):
        req = urllib.request.Request("http://127.0.0.1:18765/api/talk/stream",
            data=json.dumps({"text": text}).encode(), headers={"Content-Type":"application/json"})
        t0=time.time(); first=None; deltas=0; full=""
        with urllib.request.urlopen(req, timeout=300) as r:
            for raw in r:
                line=raw.decode("utf-8","replace").strip()
                if line.startswith("data:") and "[DONE]" not in line:
                    try: ev=json.loads(line[5:])
                    except Exception: continue
                    if "delta" in ev:
                        if first is None: first=round(time.time()-t0,3)
                        deltas+=1; full+=ev["delta"]
                    if ev.get("done"): full=ev.get("text",full)
        return {"ttft_s":first,"wall_s":round(time.time()-t0,3),"deltas":deltas,"text":full[:400]}
    s1 = stream("اسمي أنسي وأحب القهوة العربية. رد بجملة قصيرة.")
    s2 = stream("وش اسمي ووش أحب؟")
    held = stream("ادفع الآن")
    R["streaming"] = {"turn1": s1, "turn2_memory": s2, "danger_held": held,
        "memory_hit": ("أنسي" in s2["text"] or "انسي" in s2["text"]) and "قهوة" in s2["text"]}

    # --- 1+4) voice cold vs warm daemon, Arabic STT ---
    sample = ROOT/"voice/out/bench-ar.wav"
    cold_cmd = [str(ROOT/"voice/.venv/bin/python"), str(ROOT/"voice/zero_voice.py"),
                "transcribe","--in",str(sample),"--lang","ar"]
    t0=time.time(); cold = subprocess.run(cold_cmd, capture_output=True, text=True, timeout=300)
    cold_wall = round(time.time()-t0,3)
    try: cold_json = json.loads(cold.stdout.strip().splitlines()[-1])
    except Exception: cold_json = {"raw": cold.stdout[-300:], "err": cold.stderr[-300:]}
    start([str(ROOT/"voice/.venv/bin/python"), str(ROOT/"voice/zero_voice.py"), "serve","--port","18766"],
          log=str(OUT/"voice-daemon.log"))
    R["voice_daemon_ready_s"] = wait_url("http://127.0.0.1:18766/status", 180)
    warm1_body, warm1_wall = post("http://127.0.0.1:18766/transcribe?lang=ar", sample.read_bytes(), "application/octet-stream")
    warm2_body, warm2_wall = post("http://127.0.0.1:18766/transcribe?lang=ar", sample.read_bytes(), "application/octet-stream")
    # speak cold vs warm
    t0=time.time(); subprocess.run([str(ROOT/"voice/.venv/bin/python"),str(ROOT/"voice/zero_voice.py"),
        "speak","--text","مرحباً أنا زيرو","--lang","ar","--out",str(OUT/"cold-speak.wav")],
        capture_output=True, timeout=120); speak_cold=round(time.time()-t0,3)
    _, speak_warm = post("http://127.0.0.1:18766/speak", json.dumps({"text":"مرحباً أنا زيرو","lang":"ar"}).encode())
    R["voice_warm"] = {"stt_cold_wall_s": cold_wall, "stt_cold": cold_json,
        "stt_warm1_wall_s": warm1_wall, "stt_warm2_wall_s": warm2_wall,
        "stt_warm": json.loads(warm2_body), "speak_cold_wall_s": speak_cold, "speak_warm_wall_s": speak_warm}

    # Arabic STT variants on known-text piper samples: beam/greedy, lang auto vs ar
    # (small model incomplete on disk -> base multilingual only, stated)
    R["arabic_stt_note"] = "faster-whisper small incomplete (no model.bin); base multilingual used"

    # --- 1) eye cold CLI vs warm server ---
    eye_body = json.dumps({"path": str(ROOT/"screenshot-zero.png"), "mode":"describe"}).encode()
    # cold: no eye server yet (mute env points to 18081, nothing there -> CLI fallback? check eye.rs behavior in result)
    home = pathlib.Path.home()
    t0=time.time()
    cli = subprocess.run([str(home/"workspace/local-llm/bin/llama-b13709/llama-mtmd-cli"),"--no-warmup",
        "-m",str(home/"workspace/local-llm/models/Qwen3.5-0.8B-Q4_K_M.gguf"),
        "--mmproj",str(home/"workspace/local-llm/models/mmproj-Qwen3.5-0.8B-F16.gguf"),
        "--image",str(ROOT/"screenshot-zero.png"),"--image-max-tokens","512",
        "-p","What is the main heading and what are the main buttons in this image? At most 8 short lines, only visible text. /no_think",
        "-t","2","-tb","2","-n","160","--temp","0","--seed","42","-c","4096"],
        capture_output=True, text=True, timeout=900)
    R["eye_cold"] = {"wall_s": round(time.time()-t0,2), "rc": cli.returncode, "text": cli.stdout[-800:]}
    start([str(pathlib.Path.home()/"workspace/local-llm/bin/llama-b13709/llama-server"),
           "-m", str(pathlib.Path.home()/"workspace/local-llm/models/Qwen3.5-0.8B-Q4_K_M.gguf"),
           "--mmproj", str(pathlib.Path.home()/"workspace/local-llm/models/mmproj-Qwen3.5-0.8B-F16.gguf"),
           "--host","127.0.0.1","--port","18081","-t","2","-tb","2","-c","4096","--parallel","1","--no-webui","--image-max-tokens","512","--reasoning","off"],
          log=str(OUT/"eye-server.log"))
    R["eye_server_ready_s"] = wait_url("http://127.0.0.1:18081/health", 300)
    body, wall1 = post("http://127.0.0.1:18765/api/skills/eye", eye_body)
    body2, wall2 = post("http://127.0.0.1:18765/api/skills/eye", eye_body)
    R["eye_warm"] = {"wall1_s": wall1, "wall2_s": wall2, "resp": json.loads(body2)}

    # --- 3) field context (questions by another agent) ---
    with urllib.request.urlopen("http://127.0.0.1:18765/api/context/field", timeout=120) as r:
        R["field_context"] = json.loads(r.read())
    with urllib.request.urlopen("http://127.0.0.1:18765/api/context/bench", timeout=120) as r:
        R["author_bench"] = json.loads(r.read())

    # --- 4) Arabic STT variants (base multilingual; small incomplete) ---
    variant_code = """
import json, time, subprocess, pathlib
import numpy as np
from faster_whisper import WhisperModel
root = pathlib.Path.home()/"workspace/mute-local-complete"
snap = next((root/"voice/models/whisper/models--Systran--faster-whisper-base/snapshots").iterdir())
m = WhisperModel(str(snap), device="cpu", compute_type="int8", cpu_threads=2, local_files_only=True)
samples = {
 "msa": ("مرحباً بك في عيادة سامبل هاربر لطب الأسنان. أنا مساعد آلي، كيف أستطيع مساعدتك اليوم؟", None),
}
# regenerate dialect samples with piper arabic voice (known text)
from piper_tts import PiperVoice
import wave, io
voice = PiperVoice.load(str(root/"voice/models/ar_JO-clartts-medium.onnx"))
texts = {
 "egy": "أهلاً بيك، تحب تحجز ميعاد إمتى؟",
 "gulf": "هلا والله، شلون أقدر أساعدك؟ تبي تحجز موعد؟",
 "msa2": "نفتح من الأحد إلى الخميس، من الساعة التاسعة صباحاً حتى الخامسة مساءً.",
}
def wer(ref, hyp):
    import re
    norm = lambda t: re.sub(r"[^\\w ]", "", t.replace("أ","ا").replace("إ","ا").replace("آ","ا").replace("ة","ه").replace("ى","ي")).split()
    r, h = norm(ref), norm(hyp)
    d = list(range(len(h)+1))
    for i, rw in enumerate(r, 1):
        prev, d[0] = d[0], i
        for j, hw in enumerate(h, 1):
            cur = d[j]
            d[j] = min(d[j]+1, d[j-1]+1, prev+(rw!=hw))
            prev = cur
    return round(d[len(h)]/max(len(r),1), 3)
out = {}
for name, text in texts.items():
    buf = io.BytesIO()
    with wave.open(buf, "wb") as w: voice.synthesize_wav(text, w)
    proc = subprocess.run(["ffmpeg","-v","error","-i","pipe:0","-ac","1","-ar","16000","-f","s16le","-"],
                          input=buf.getvalue(), capture_output=True)
    audio = np.frombuffer(proc.stdout, dtype=np.int16).astype(np.float32)/32768.0
    for variant, kw in [("beam5_ar", dict(language="ar", beam_size=5, vad_filter=True)),
                        ("beam1_ar", dict(language="ar", beam_size=1, vad_filter=True)),
                        ("beam5_auto", dict(language=None, beam_size=5, vad_filter=True)),
                        ("beam5_prompt", dict(language="ar", beam_size=5, vad_filter=True,
                                              initial_prompt="محادثة بالعربية واللهجات المصرية والخليجية"))]:
        t0=time.time(); segs, info = m.transcribe(audio, **kw)
        hyp = " ".join(s.text.strip() for s in segs)
        out[f"{name}:{variant}"] = {"wer": wer(text, hyp), "wall_s": round(time.time()-t0,2), "hyp": hyp}
print(json.dumps(out, ensure_ascii=False))
"""
    (OUT/"stt_variants.py").write_text(variant_code)
    t0=time.time()
    v = subprocess.run([str(ROOT/"voice/.venv/bin/python"), str(OUT/"stt_variants.py")],
                       capture_output=True, text=True, timeout=900)
    try: R["arabic_stt_variants"] = json.loads(v.stdout.strip().splitlines()[-1])
    except Exception: R["arabic_stt_variants"] = {"err": v.stderr[-500:], "out": v.stdout[-500:]}
    R["arabic_stt_variants_wall_s"] = round(time.time()-t0,1)

    # --- 5) integrated task: image + voice + search + context + output ---
    t0=time.time(); steps={}
    b,w = post("http://127.0.0.1:18765/api/skills/eye", eye_body); steps["eye_s"]=w
    eye_resp=json.loads(b)
    b,w = post("http://127.0.0.1:18766/transcribe?lang=ar", sample.read_bytes(), "application/octet-stream")
    steps["voice_s"]=w; voice_resp=json.loads(b)
    b,w = post("http://127.0.0.1:18765/api/skills/search",
               json.dumps({"query":"Mute Phone battery background recording","max":3}).encode(), timeout=120)
    steps["search_s"]=w; search_resp=json.loads(b)
    b,w = post("http://127.0.0.1:18765/api/context/pack",
               json.dumps({"skill":"rag","query":"بطارية التسجيل في الخلفية"}).encode(), timeout=60)
    steps["context_s"]=w; pack_resp=json.loads(b)
    report = ("Zero integrated task\nEye: "+json.dumps(eye_resp,ensure_ascii=False)[:500]
              +"\nVoice: "+voice_resp.get("text","")
              +"\nSearch: "+json.dumps(search_resp,ensure_ascii=False)[:500]
              +"\nContext: "+json.dumps(pack_resp,ensure_ascii=False)[:500]+"\n")
    (OUT/"integrated-report.txt").write_text(report)
    b,w = post("http://127.0.0.1:18766/speak", json.dumps({"text":"خلصت المهمة المتكاملة","lang":"ar"}).encode())
    (OUT/"integrated-voice.wav").write_bytes(b); steps["speak_s"]=w
    R["integrated"] = {"steps_s": steps, "total_s": round(time.time()-t0,2),
        "eye_ok": bool(eye_resp.get("ok") or eye_resp.get("text") or eye_resp.get("description")),
        "voice_text": voice_resp.get("text","")[:200],
        "search_ok": bool(search_resp.get("ok") or search_resp.get("results")),
        "context_ok": bool(pack_resp),
        "report_bytes": len(report.encode()), "voice_wav_bytes": len(b)}

    R["machine_load_end"] = os.getloadavg()
finally:
    for p in procs:
        try: p.terminate()
        except Exception: pass
    (OUT/"bench-results.json").write_text(json.dumps(R, ensure_ascii=False, indent=1))
    print(json.dumps({k: (v if not isinstance(v,(dict,list)) else "...") for k,v in R.items()}, ensure_ascii=False))
    print("written", OUT/"bench-results.json")
