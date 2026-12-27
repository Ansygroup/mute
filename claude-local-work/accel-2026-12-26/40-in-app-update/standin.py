# Own stand-in, written from reading only. Imports nothing from Mute repo.
# Loopback server only; no external network, no accounts, no install.
import json, threading, urllib.request
from http.server import BaseHTTPRequestHandler, HTTPServer

class H(BaseHTTPRequestHandler):
    def do_GET(self):
        body=b'{"tag":"mute-v0.10.29","version":"0.10.29"}'
        self.send_response(200); self.send_header('Content-Type','application/json'); self.send_header('Content-Length',str(len(body))); self.end_headers(); self.wfile.write(body)
    def log_message(self,*a): pass

srv=HTTPServer(('127.0.0.1',0),H); port=srv.server_address[1]
threading.Thread(target=srv.serve_forever,daemon=True).start()
loopback=json.load(urllib.request.urlopen(f'http://127.0.0.1:{port}/release.json',timeout=5))
srv.shutdown()

# Conditions transcribed from reading main.mjs:3790,3889-3924 and flatpak-update.mjs:64-66
def updater_created(packaged,platform,flatpak_id=None,flatpak_on=None,package=None):
    if packaged and platform in ('darwin','win32'): return 'desktop-updater'
    if packaged and platform=='linux' and flatpak_id=='io.mute.mute' and flatpak_on=='on': return 'flatpak-updater'
    if packaged and platform=='linux' and package=='rpm': return 'notice-only (dnf command, no self-install)'
    return None

cases={
 'local_copy_as_is_linux_unpackaged': updater_created(False,'linux'),
 'linux_packaged_plain': updater_created(True,'linux'),
 'linux_packaged_flatpak_gate_on': updater_created(True,'linux','io.mute.mute','on'),
 'linux_packaged_rpm': updater_created(True,'linux',package='rpm'),
 'mac_or_windows_packaged': updater_created(True,'darwin'),
}
result={
 'stand_in':'own code, loopback only, repo code not run',
 'loopback_manifest_received':loopback,
 'loopback_accepted_as_update_source':False,
 'why_loopback_rejected':'source requires https://github.com/Ansygroup/mute/releases/... and mute-vX.Y.Z tag (updates.mjs:4,109,131)',
 'cases':cases,
 'local_result':'no updater object created -> Check for Updates menu disabled (main.mjs:2820,3994); checkForUpdates returns early (2861)',
 'manual_download_destination':'https://nod.n8n.io/docs/get-started/install-desktop/ (main.mjs:2728)',
 'automatic_destination_if_packaged':'https://github.com/Ansygroup/mute/releases/download/mute-vX.Y.Z/... (updates.mjs:179)',
}
print(json.dumps(result,ensure_ascii=False,indent=2))
open('/home/hatch/workspace/accel-2026-12-26/40-in-app-update/results.json','w').write(json.dumps(result,ensure_ascii=False,indent=2)+'\n')
