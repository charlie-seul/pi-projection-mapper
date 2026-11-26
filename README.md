# Pi Projection Mapper

> Derived from [jeffmealiffe/pi-projection-mapper](https://github.com/jeffmealiffe/pi-projection-mapper) (MIT, (c) 2026 Jeff Mealiffe). Added here: second HDMI output (port 2), Raspberry Pi status panel with reboot/shutdown, Pi OS Lite compositor setup (`scripts/setup-port2.sh`).

**Guide en français pour débutants en vidéo : [docs/MODE_EMPLOI.md](docs/MODE_EMPLOI.md)**
(first steps, aligning with the test patterns, two outputs, sound, troubleshooting).

Play several videos **independently** in specific regions of a projector's output, each with its own
**4-corner keystone**, source/playlist and playback controls — driven from a web UI on your LAN.
Built for Halloween rear-projection onto small windows, but works for any multi-surface projection.

- **Per-window keystone**: drag the four corners; the video is warped with a GPU homography (CSS `matrix3d`).
- **Sizing / placement**: drag to move, wheel or ± to scale, arrow-key nudging (Shift = 10 px), aspect presets.
- **Independent playback** per window: play/pause, restart, seek, prev/next, speed, volume/mute, loop
  (playlist / single clip / once), shuffle.
- **Independent sources**: each window has its own playlist of uploaded clips or `http(s)` video URLs.
- **Appearance**: fit (crop/letterbox/stretch), opacity, brightness, flip H/V, stacking order.
- **Scenes**: save every window's playlist, playback and appearance (and blackout) as a named scene, apply with one click or over HTTP. Geometry/keystone is never part of a scene, so switching scenes can't break alignment.
- **Alignment aids**: calibration grid, per-window outline, blackout.
- **Live preview** in the control page, multi-client safe (phone + laptop at once), state persists across restarts.

## How it works

```
 browser (any device) ──┐
                        ├── WebSocket ── Node server (state, media library) ── WebSocket ── Chromium kiosk
 browser (any device) ──┘                                                                (output.html → projector)
```

The Pi runs a small Node server and a fullscreen Chromium pointed at `/output.html`. Everything else is
configured from `http://<pi-hostname>.local:3000/`.

## Install on a fresh Raspberry Pi (this fork)

Raspberry Pi OS 64-bit (Debian 13 "Trixie"), **Lite or Desktop**. One script installs everything:

```bash
git clone https://github.com/charlie-seul/pi-projection-mapper.git   # private repo: `gh repo clone` or an access token
cd pi-projection-mapper
scripts/install.sh        # add --dry-run to see what it would do without changing anything
sudo reboot               # plug the HDMI display(s) in first
```

It installs Node.js, Chromium, ffmpeg and an audio server (PipeWire), runs the server and one Chromium per HDMI
output as systemd services, and on Lite sets up a minimal labwc session (no desktop needed). Re-running is safe
(do it after a `git pull`).

- Control UI: `http://<hostname>.local:3000/` (**PORT 1**). Flip **Port 2** there to start a second, independent
  output with its own page `http://<hostname>.local:3001/` (**PORT 2**). It stays off until you switch it on.
- **Photos:** JPG, PNG, WebP, GIF and AVIF can sit in any playlist next to videos, each shown for *Seconds per photo*
  (5 by default). Photos over ~2200 px are scaled to 1920 px at upload. They warp and loop like videos.
- **Simple player (no mapping):** the *Player* card plays a plain fullscreen video list (loop, shuffle, fit, volume) on
  an output; mapped windows are paused and hidden meanwhile. `GET/POST /api/player/on|off` switches it.
- **Experimental, off by default:** *Span* shows one wide canvas across both outputs (two identical projectors side by
  side) with a gamma-corrected blend, per-projector corner keystone and black-level lift. It costs nothing while off. See the guide, section 10.b.
- The *Raspberry Pi* card shows IP, temperature, load, HDMI connectors, each display's audio output (HAT, HDMI,
  or a Pi 4's jack), and Reboot / Shutdown buttons.
- A sound HAT without an EEPROM needs its `dtoverlay=` line in `/boot/firmware/config.txt`.
- A Pi 5 has no hardware H.264 decoder: pre-scale clips (see *Performance tips*).
- Developed and tested on a Raspberry Pi 5 with Trixie.

## Upstream installer (Pi OS desktop, single output)

Kept for reference; the section above supersedes it.

```bash
git clone https://github.com/jeffmealiffe/pi-projection-mapper.git
cd pi-projection-mapper
scripts/install-pi.sh
sudo reboot
```

This installs Node/Chromium/ffmpeg, runs the server as a systemd service (`projection-mapper`), and adds
`scripts/kiosk.sh` to the labwc autostart so the output page fills the projector on boot.

Then open `http://<pi-hostname>.local:3000/`, upload clips, **Add window**, and:

1. Turn on **Grid** and each window's **Outline**.
2. Set the canvas size to the projector's resolution (default 1920×1080).
3. Drag each window's corners until it lines up with its physical window.

### Running anywhere else (testing)

```bash
npm install
npm start          # control UI on :3000, output at /output.html
```

Environment: `PORT` (3000), `DATA_DIR` (`./data`, holds `state.json`), `MEDIA_DIR` (`./media`).

## Triggering scenes from other systems

Plain HTTP, GET or POST (so it works from HomeSeer, Home Assistant, a motion-sensor script, `curl`...), with the
password as HTTP Basic auth (any user name; see *Security*). A scene is
matched by id or case-insensitive name; applying it restarts its clips from the first item.

```bash
curl -u :projectionmapper http://pi.local:3000/api/scenes                  # list scenes
curl -u :projectionmapper http://pi.local:3000/api/scenes/Scary/apply      # apply a scene (URL-encode spaces: Jump%20Scare)
curl -u :projectionmapper http://pi.local:3000/api/blackout/on             # or /off
curl -u :projectionmapper http://pi.local:3000/api/pause                   # or /play (all windows)
```

## Performance tips for the Pi

Measured on a **Raspberry Pi 3B** (Pi OS Trixie, 64-bit, Chromium 156, software-composited because no display was
attached; real HDMI output may do better). Dropped frames, 30 fps H.264 clips:

| Playing | Dropped |
| --- | --- |
| one 640×360 | ~1% |
| two 640×360 | ~4% |
| two 640×360 + one 1280×720 | ~30% (on *every* window) |

Takeaway on a 3B: several small windows are fine, a single 720p clip drags all of them down. The control UI shows
live dropped-frame counts under the player so you can tune. Dropped frames are per-window in the status feed.

- **Pre-scale clips** to about the size the window occupies on the projector. A 4K clip in a 300 px window wastes decode time.
  `scripts/transcode.sh input.mov 960 30` makes a Pi-friendly H.264 MP4 in `media/`.
- Pi 4 has hardware H.264 decode; Pi 5 decodes H.264 in software (fine for several 720p clips, fewer at 1080p).
  Use H.264 MP4 or WebM VP9 at modest bitrates.
- Use `muted` windows unless you need audio (HDMI audio goes to the projector; `Mute` is on by default).

## Security

The control page, the API, the media and the WebSocket sit behind **one shared password** (HTTP Basic auth: the browser
asks once and remembers it; any user name works). The default is **`projectionmapper`**, so **change it**.

- It lives on the first line of `password.txt` in the project folder (created on first start, ignored by git). Edit the
  file and the change applies at once, no restart: `echo 'my new password' > ~/pi-projection-mapper/password.txt`.
  An empty first line turns the password off. The page shows a reminder until you change the default.
- Requests made from the Pi itself (the kiosk browsers) are never asked, so the projectors keep working.
- Scripts and home-automation systems send it with their request: `curl -u :projectionmapper http://pi.local:3000/...`,
  or `http://user:projectionmapper@pi.local:3000/...` in HomeSeer. (Do not open the *page* with the password in its
  address: use the browser's own prompt.)
- Ten wrong passwords in a minute lock that address out for a minute. A browser re-sends the remembered password with
  every request, so requests it marks as cross-site (an image or form on another website pointing at the Pi) and
  WebSocket connections from another origin are refused. Scripts and home automation are not affected.
- It is plain HTTP on a trusted network: anyone who can sniff the network can read the password. It keeps casual visitors
  and stray web pages out. Do not expose the Pi to the internet. Uploads accept video and image types only (images are
  checked), each file up to 2 GB (`MAX_UPLOAD_MB`).

## Layout

| Path | Purpose |
| --- | --- |
| `server/` | Express + WebSocket server, state validation, media API |
| `public/output.js` | Output renderer (video elements + homography warp) |
| `public/app.js` | Control UI (preview overlay, keystone handles, panels) |
| `public/homography.js` | Rect → quad matrix solver (unit-tested) |
| `scripts/`, `deploy/` | Pi install, kiosk launcher, transcoder, systemd unit |

## Roadmap ideas

HLS/RTSP sources, edge-blend/feather masks, scenes/presets with triggers (MQTT / HomeSeer / motion sensor),
curved (mesh) warp, per-window schedules.

## License

MIT
