# Stand-in written from reading only; imports nothing from the project.
import re, json
from pathlib import Path
out=Path(__file__).parent; patched=out/'patched'
version_re=re.compile(r'^(0|[1-9]\d*)\.(0|[1-9]\d*)\.(0|[1-9]\d*)$')
def manual_url(v=None):
    return f'https://github.com/Ansygroup/mute/releases/tag/mute-v{v}' if isinstance(v,str) and version_re.match(v) else 'https://github.com/Ansygroup/mute/releases'
class ManualUpdater:
    ready=None
    def __init__(self,source,current): self.source,self.current=source,current
    def check(self):
        c=self.source(self.current)
        return {**c,'manual':True,'downloadUrl':manual_url(c['version'])} if c else None
    def restart(self): raise RuntimeError(f"Download Mute from {manual_url(self.current)}.")
checks=[]
def ok(name,cond): checks.append((name,bool(cond))); assert cond,name
ok('valid version pins mute-v tag',manual_url('0.10.29')=='https://github.com/Ansygroup/mute/releases/tag/mute-v0.10.29')
for bad in [None,'','latest','0.10','0.10.29/../x','nod-v0.10.29','https://example.invalid/x']:
    ok(f'invalid {bad!r} falls back to Mute releases',manual_url(bad)=='https://github.com/Ansygroup/mute/releases')
u=ManualUpdater(lambda cur:{'version':'0.10.29'},'0.10.27'); c=u.check()
ok('manual candidate flagged',c['manual'] and c['downloadUrl'].endswith('/tag/mute-v0.10.29'))
ok('manual ready stays empty (no restart offer)',u.ready is None)
try: u.restart(); ok('restart refuses',False)
except RuntimeError as e: ok('restart refuses with Mute URL','github.com/Ansygroup/mute' in str(e))
texts={str(p.relative_to(patched)):p.read_text() for p in patched.rglob('*') if p.is_file()}
ok('no old host anywhere patched',all('nod.n8n.io' not in t for t in texts.values()))
main=texts['desktop/main/main.mjs']; upd=texts['desktop/main/updates.mjs']
ok('manual download uses allowlist helper','shell.openExternal(downloadUrl)' in main and 'manualUpdateDownloadUrl(version)' in main)
ok('error dialog shows same Mute URL','${detail}\\n\\n${downloadUrl}' in main)
ok('source/manual updater instantiated when no self-updater','if (!updates && !testInstall' in main and 'createManualUpdater({' in main)
ok('manual path has no automatic checks','startDesktopUpdateChecks' not in main.split('createManualUpdater({')[1].split('nativeTheme')[0])
ok('manual candidate opens download, never restart','candidate.manual' in main and 'openUpdateDownload(candidate.version)' in main)
ok('toast fallback is Mute releases','href="https://github.com/Ansygroup/mute/releases"' in texts['src/web/components/desktop-update-toast.tsx'])
ok('exports present','export function manualUpdateDownloadUrl' in upd and 'export function createManualUpdater' in upd)
print(json.dumps({'passed':len(checks),'checks':[n for n,_ in checks]},ensure_ascii=False,indent=1))
