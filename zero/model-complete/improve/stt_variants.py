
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
    norm = lambda t: re.sub(r"[^\w ]", "", t.replace("أ","ا").replace("إ","ا").replace("آ","ا").replace("ة","ه").replace("ى","ي")).split()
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
