# neko viewer

An optional second view of the browser Mute drives: neko runs Chromium on a virtual display and
streams it over WebRTC, so a person can watch and take control instead of waiting for frames.

Mute's own frame stream (`src/server/browser-live.ts`) stays the default and keeps working on its
own. neko is only reachable when `MUTE_NEKO_URL` is set.

## Run it

```sh
export MUTE_NEKO_USER_PASSWORD=...   # at least 8 characters
export MUTE_NEKO_ADMIN_PASSWORD=...
docker compose -f deployment/neko/compose.yaml up -d
MUTE_NEKO_URL=http://127.0.0.1:8080 pnpm start
```

`GET /api/browser/neko` then returns `{ url, room, control, expiresAt }`:

- `room` is `mute-<browserId>`, one room per browser session.
- `control` is the viewer holding the control lease, or `null`.
- `POST /api/browser/neko/control` with `{ "viewer": "<id>" }` takes or renews the lease for 30
  seconds; a different viewer gets `409`. `DELETE` releases it.
- While a credential entry is open, `GET` and `POST` both answer `423` and the lease is revoked.

## Why the gate is here and not in neko

neko gives whoever reaches the room a raw input channel to the browser where the vault types
passwords. Mute cannot mask or pause a WebRTC stream the way it masks the frame stream, so the
room is only handed out through the gate, driving needs an exclusive lease, and opening a fill
revokes it. A stream that was already open cannot be cut by Mute: the client is expected to stop
on `423`, and the room is per browser session so a stale room does not outlive the session.

neko is Apache-2.0; see https://github.com/m1k1o/neko.
