import json, random, statistics, struct, subprocess, time
from pathlib import Path
from ear_engine import Ear, Vad, normalize
ear=Ear()
dialect=[("ابغى افتح الاعدادات","اريد"),("بغيت نمشي دابا","اريد"),("عايز اشوف الصور","اريد"),
("بدي اسمع الصوت","اريد"),("ودي اروح الحين","اريد"),("شو هذا","ماذا"),("شنو صار","ماذا"),
("ازاي افتحه","كيف"),("ليه ما رد","لماذا"),("ليش تأخر","لماذا"),("كده تمام","هكذا"),
("دلوقتي افتح","الان"),("هلق بلش","الان"),("هات الملف","اجلب"),("جيب الكتاب","اجلب"),
("كمان واحد","ايضا"),("برضو هذا","ايضا"),("ابي اشوفه","اريد"),("عاوز اخلص","اريد"),
("وش صار امس","ماذا"),("ايش تبغى","ماذا"),("خلاص انتهينا","انتهي"),("زين كذا","جيد"),
("كويس مره","جيد")]
d_ok=sum(1 for p,e in dialect if normalize(e) in normalize(ear.hear(p)["normalized"]))
d_miss=[p for p,e in dialect if normalize(e) not in normalize(ear.hear(p)["normalized"])]
addr=[("ميوت افتح الاعدادات",True),("يا ميوت اسمعني",True),("Mute open settings",True),
("MUTE شغل الصوت",True),("زيرو وريني الصور",True),("hey zero play music",True),
("ميوت رد علي",True),("اسمعني يا زيرو",True),
("امبارح كلمت ميوت",False),("سمعت عن زيرو",False),("قال ميوت كذا امس",False),
("انا رايح السوق",False),("كيف حالكم اليوم",False),("the meeting is tomorrow",False),
("خلينا ناكل بعدين",False),("yesterday i talked to mute",False),
("heard about zero yesterday",False),("الشغل بكره بدري",False),
("ميوت",True),("zero",True),("تكلم عن ميوت في الاجتماع",False),
("روح جيب الاكل",False),("open the door please",False),("شغل التلفزيون",False)]
a_ok=sum(1 for p,e in addr if ear.hear(p)["addressed"]==e)
a_miss=[p for p,e in addr if ear.hear(p)["addressed"]!=e]
def decode(path):
    out=subprocess.run(["ffmpeg","-v","error","-i",str(Path.home()/path),"-ac","1","-ar","16000","-f","s16le","-"],capture_output=True,check=True).stdout
    n=len(out)//2; return [s/32768 for s in struct.unpack(f"<{n}h",out[:n*2])]
clips={"ar_nabra":"workspace/tongue-voice-samples/3-nabra-saudi-hello.mp3",
"en_phonon":"workspace/tongue-voice-samples/2-phonon-13m-reuben.mp3",
"en_pokka":"workspace/zero-tongue-multilingual/samples/1-pokka-mini-en.mp3",
"ar_omnivoice":"workspace/zero-tongue-multilingual/samples/2-omnivoice-ar.mp3"}
vad=Vad(); cres={}
for name,path in clips.items():
    s=decode(path); t0=time.perf_counter(); segs=vad.segments(s); wall=(time.perf_counter()-t0)*1000
    dur=len(s)/16; speech=sum(x["core_end_ms"]-x["core_start_ms"] for x in segs)
    cres[name]={"duration_ms":round(dur),"segments":len(segs),
      "speech_ratio":round(speech/dur,3) if dur else 0,
      "first_onset_ms":segs[0]["core_start_ms"] if segs else None,
      "realtime_factor":round(dur/wall) if wall else None}
rng=random.Random(7)
controls={"silence_2s":len(vad.segments([0.0]*32000)),
"white_noise_2s_synthetic":len(vad.segments([rng.uniform(-0.3,0.3) for _ in range(32000)]))}
ts=[]
for _ in range(2000):
    t0=time.perf_counter(); ear.hear("ميوت ابغى افتح الاعدادات دلوقتي"); ts.append((time.perf_counter()-t0)*1000)
locked,events=ear.stream_events(["ميوت","ميوت افتح","ميوت افتح الاعدادات"])
res={"dialect":{"ok":d_ok,"total":len(dialect),"misses":d_miss},
"addressed":{"ok":a_ok,"total":len(addr),"misses":a_miss},
"vad_clips":cres,"controls_segments":controls,
"ear_text_latency_ms":{"p50":round(statistics.median(ts),4),"p95":round(sorted(ts)[1899],4)},
"streaming":{"locked":locked,"events":events},
"asr":{"engine":None,"wer":"not measured - no ASR weights bundled"}}
Path(__file__).with_name("results.json").write_text(json.dumps(res,ensure_ascii=False,indent=1),encoding="utf-8")
print(json.dumps(res,ensure_ascii=False,indent=1))
