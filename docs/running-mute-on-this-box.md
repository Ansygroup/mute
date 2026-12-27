# Running Mute on this box

Three things that are not in the platform lane's sequence and cost an hour to find.

1. Xvfb will not start as a non-root user until its socket directory exists:
   `mkdir -p /tmp/.X11-unix && chmod 1777 /tmp/.X11-unix`
   Without it the server dies with `_XSERVTransmkdir: ERROR: euid != 0`.

2. The app hard-exits during startup without a reachable secret service, logging
   `Process exited. code=0 phase=starting stage=storage engine=not-ready` and
   `MUTE_KEY_STORE_UNAVAILABLE`. Launch it under a session bus with the keyring
   unlocked:
   `dbus-run-session -- bash -c 'echo -n mutepass | gnome-keyring-daemon --unlock --components=secrets; ./node_modules/.bin/electron . ...'`

3. Capture through the app's own DevTools, not the X display. Electron rejects
   the CDP websocket with 403 unless it is started with `--remote-allow-origins=*`;
   then `Page.captureScreenshot` returns the window at 1x with no window-manager
   chrome. An `ffmpeg -f x11grab` capture of :99 fails and would include the frame.

Everything, from Xvfb to the capture, must happen inside one call: background
children are killed when a call returns.

## Install

Do not work on /workspace, which is a network volume: 58 MB extracts in over 90
seconds there against 0.76 seconds on local disk, and a dependency tree is
hundreds of thousands of small files. Use local disk:

    mkdir -p /home/sandbox/w && cd /home/sandbox/w
    curl -sL -o mute.tar.gz https://codeload.github.com/Ansygroup/mute/tar.gz/refs/heads/main
    tar xzf mute.tar.gz && mv mute-main mute
    export PATH=/home/sandbox/node-v24.22.3-linux-x64/bin:$PATH   # engines wants >=24.21
    pnpm install --frozen-lockfile --prefer-offline              # 5.7s warm
    pnpm --dir desktop install --frozen-lockfile                 # 1.4s
    node desktop/scripts/build-ui.mjs
    node desktop/scripts/postgres-binaries.mjs
    desktop/node_modules/.bin/electron --version                 # triggers the binary download

## Two more, found after the first pass

4. `node desktop/scripts/build-ui.mjs` builds only the setup bundle. The app's
   own UI is `npx vite build` into `dist/web`, about 3.5 seconds. Until it
   exists the chat window loads nothing and `/payments/<id>` renders the
   not-found page.

5. The key store needs Electron's backend forced as well as a keyring:
   `XDG_CURRENT_DESKTOP=GNOME` in the environment and
   `--password-store=gnome-libsecret` on the command line. With those, setup
   gets past storage and the chat window opens.

## Open defect

On the welcome screen the mark and the headline are laid out and painted as
visible in the DOM (`.ob-welcome-content` at 334,286 501x433; the wordmark h1 at
508,286 155x48 with its glyph; computed colour rgb(245,246,248), opacity 1,
visibility visible, transform none, animation none) but they do not appear in a
CDP `Page.captureScreenshot`. Scrolling every element to zero and blurring the
focused button changes the capture by not one byte. Not yet explained.
