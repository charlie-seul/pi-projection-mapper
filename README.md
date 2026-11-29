# Pi Projection Mapper

> Derived from [jeffmealiffe/pi-projection-mapper](https://github.com/jeffmealiffe/pi-projection-mapper) (MIT, (c) 2026 Jeff Mealiffe), whose idea and core (per-window keystone, scenes, output page) this builds on. Added here: two independent HDMI outputs, a Raspberry Pi panel (status, reboot/shutdown, Wi-Fi), photos in playlists, a plain fullscreen player, aspect-ratio lock, a shared password, a one-shot installer for a fresh Pi (Lite or Desktop), and an experimental two-projector *Span* mode.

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
- **Tabs**: the side panel shows one section at a time (Scenes & windows, Simple mode, Media, Raspberry, Experimental) so the map stays in view, and the map itself stays pinned while the panel scrolls. A *Simple mode* switch (the fullscreen player, no mapping) sits under the preview next to the zoom.
- **View zoom**: a *Zoom* slider under the preview (also Ctrl + wheel or a trackpad pinch) magnifies the preview up to 8x to place corners precisely, without changing any window. Hold H (or Space) and drag, switch on *✋ Move*, or drag with the middle button to move the zoomed view; *Fit* goes back.
- **Masks**: cut a window's picture to a polygon (rectangle, ellipse, triangle or your own points, up to 64) so it does not spill outside the surface. The shape follows the keystone; *Invert* hides the inside instead.
- **Master / follower (experimental, off by default)**: a window can wait and start from its first clip when another window reaches a given time (for instance 9:24 of the master's clip). Its own loop mode says whether it then plays once, loops the clip or the list; an optional *Stop at* ends it by time. Same output only. Switch it on in the *Master / follower* card; while it is off nothing changes.
- **Scenes**: save every window's playlist, playback and appearance (and blackout) as a named scene, apply with one click or over HTTP. Geometry/keystone is never part of a scene, so switching scenes can't break alignment.
- **Alignment aids**: test patterns per window or for all (grid, grid + circle, colour bars, checkerboard), per-window outline, blackout. A *Ratio* lock keeps the picture's proportions while you pull corners in perspective; *Precision* mode (Cmd/Ctrl) makes drags about 7 times finer; *Reset window* goes back to a flat, centred rectangle in the video's format.
- **Portrait videos and photos**: a window follows the format of the first clip added (portrait stays portrait); JPG/PNG/WebP/GIF/AVIF sit in playlists next to videos.
- **Two outputs, one Pi**: independent PORT 1 / PORT 2 pages and Chromium kiosks, per-display audio output, a fullscreen *Player* mode with no mapping.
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
git clone https://github.com/charlie-seul/pi-projection-mapper.git
cd pi-projection-mapper
scripts/install.sh        # add --dry-run to see what it would do without changing anything
sudo reboot               # plug the HDMI display(s) in first
```

It installs Node.js, Chromium, ffmpeg and an audio server (PipeWire), runs the server and one Chromium per HDMI
output as systemd services, and on Lite sets up a minimal labwc session (no desktop needed). Re-running is safe
(do it after a `git pull`).

For a Pi that only projects, `sudo scripts/optimize.sh` (optional, `--dry-run` to preview) turns off what it never uses:
Samba, Bluetooth, the automatic apt update timers and Wi-Fi power saving. The CPU is already on the `performance` governor.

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
- A Pi 5 has no hardware H.264 decoder: pre-scale clips (see *Performance* and *Video and photo formats*).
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

## Performance (Raspberry Pi 5)

Measured on a **Raspberry Pi 5 (8 GB)**, Pi OS Lite (Debian 13 "Trixie", 64-bit), Chromium 156, CPU governor `performance`,
two HDMI outputs plugged in (a 2560×1080 projector and a 1920×1080 TV), the Pi controlled over Wi-Fi.

| Playing at the same time | Result over 10 s of live status |
| --- | --- |
| PORT 1: three mapped windows with 1280×720 H.264 clips (25 and 29.97 fps) plus one window cycling four photos<br>PORT 2: two mapped windows with 1280×720 H.264 clips | **0 dropped frames** on all five videos, full frame rate |
| Whole Pi during that run | CPU about **31 to 34 %** of the four cores (roughly 1.3 cores), **1.4 GB** of 8 GB RAM, no swap, **62 °C**, no throttling (`throttled=0x0`) |

What this does and does not tell you:

- The Pi 5 has **no hardware H.264 decoder** that Chromium can use, so decoding is done in software. Five 720p clips
  at once leave about two thirds of the CPU free. **Not measured:** 1080p or 4K clips, 60 fps, HEVC, more than five
  videos, runs of several hours (a memory-leak soak test is still to do), or the Span mode on real projectors.
- Each window's video is decoded at its own resolution, so a clip much larger than the window it fills wastes CPU.
  Pre-scale clips to about the size they occupy on the projector (`scripts/transcode.sh`).
- The control UI shows live dropped-frame counts under the player; the status feed reports them per window.
- Photos cost almost nothing once displayed. Large photos are scaled down at upload (below).
- Use muted windows unless you need sound (`Mute` is on by default for windows; the fullscreen player is not muted).

Older measurement from the upstream project, **Raspberry Pi 3B** (software-composited, no display attached), 30 fps H.264:
one 640×360 clip dropped about 1 %, two about 4 %, two plus one 1280×720 about 30 % on every window. On a 3B several
small windows are fine and a single 720p clip drags the others down; a Pi 4 has hardware H.264 decode.

## Video and photo formats

- **Safe choice for videos: MP4, H.264 (Main or High profile), `yuv420p`, AAC stereo audio.** The files used for the
  measurements above are exactly that: H.264 Main, 1280×720, 25 or 29.97 fps, 0.3 to 1.4 Mbit/s video, AAC-LC 128 kbit/s.
- The library accepts `.mp4 .m4v .webm .mov .mkv .ogv .ogg`; what plays is whatever Chromium can decode (H.264, VP8,
  VP9, AV1 in the right container). When a file will not play the output reports `cannot play <file>` in the status feed.
- To convert a clip to a Pi-friendly file: `scripts/transcode.sh input.mov 1280 30` (width and frame rate are optional;
  writes an H.264 MP4 with `faststart` into `media/`). Equivalent ffmpeg command:
  `ffmpeg -i in.mov -vf "scale=1280:-2,fps=30" -c:v libx264 -profile:v high -pix_fmt yuv420p -crf 23 -preset slow -c:a aac -b:a 128k -movflags +faststart out.mp4`
- **Photos:** `.jpg .jpeg .png .webp .gif .avif`. Each stays on screen for *Seconds per photo* (5 by default, 1 to 3600, set
  per window and for the player). Photos over about 2200 px on the long side are scaled to 1920 px at upload with ffmpeg
  (animated GIFs are left alone; if ffmpeg cannot decode a format such as AVIF, the original is kept). The first bytes of
  every image are checked against its extension and rejected otherwise.
- Uploads are limited to 2 GB per file (`MAX_UPLOAD_MB`). There is no crossfade between two photos yet.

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

## Span (experimental): status and to do

*Span* shows **one wide canvas across both HDMI outputs** (two identical projectors side by side, with an optional blended
overlap). It is **off by default and costs nothing while off** (no process, no timer, no extra rendering). Turn it on from the
*Span · 2 projectors* card on PORT 1; the guide describes the alignment steps (section 10.b).

**Done**

- [x] One canvas of `2 × width − overlap` pixels, each output shows its own half; windows and videos can cross the join
- [x] Gamma-corrected blend in the overlap (the light of both projectors adds up to a constant; unit-tested)
- [x] 4-corner keystone for each projector's whole picture, edited on the preview
- [x] Black-level lift outside the overlap, so a single projector's black matches the lifted black of the overlap
- [x] Right output follows the left one's clock for videos on both halves (about 20 ms apart in tests, under one frame at 25 fps); one sound, from the left
- [x] Videos off a projector's half are paused there; PORT 2 goes back to its previous state when Span is turned off
- [x] Switching only through `POST /api/span` (it restarts both displays); a client message cannot toggle it

**To do**

- [ ] **Test on two real projectors.** Everything so far ran with simulated outputs; the real hand-over of both kiosks, the blend and the black lift are unverified on hardware
- [ ] Soak test: hours of playback across the join (memory, drift of the follower)
- [ ] A dedicated alignment pattern for the overlap (today: a window across both projectors with the *Grid only* test pattern)
- [ ] Colour matching: the black lift is one grey level set by eye; no per-channel correction, no match for two projectors that differ in brightness or colour
- [ ] Adjustable blend curve (fixed at gamma 2.2) and a guided black-level calibration
- [ ] Outputs with different resolutions (both are assumed to be `Projector width` wide) and non-1080p heights
- [ ] More than two projectors, or a vertical or 2×2 layout
- [ ] Decode a video once instead of twice when it spans both halves (cost today: two decodes, in software)
- [ ] Frame-accurate sync (shared clock) for 60 fps content; photos are only index-synced
- [ ] Fullscreen player and Span together (the player is disabled while Span is on)

## Layout

| Path | Purpose |
| --- | --- |
| `server/index.js` | Express + WebSocket server, media API, system/Wi-Fi/audio/Span/player endpoints |
| `server/state.js` | State model and validation (windows, scenes, player, span) |
| `server/auth.js` | Shared password, rate limit, cross-site request guard, WebSocket origin check |
| `public/output.js` | Output renderer (video and photo elements, homography warp, player, span views) |
| `public/app.js`, `public/index.html`, `public/app.css` | Control UI |
| `public/homography.js` | Rect → quad matrix solver, aspect-ratio lock maths (unit-tested) |
| `public/span.js` | Span helpers: views, blend curve, follower sync (unit-tested) |
| `scripts/`, `deploy/` | Pi installer, kiosk launcher, transcoder, labwc and polkit config, systemd units |
| `test/` | `npm test`: state, geometry, span maths, and tests that start the real server (password, WebSocket, uploads) |
| `docs/MODE_EMPLOI.md` | User guide in French for people new to video mapping |

## Roadmap ideas

HLS/RTSP sources, MQTT triggers, crossfade between photos and clips, curved (mesh) warp, per-window schedules,
export/import of a whole project (state and media), a hardware-decode path for Chromium if one becomes available.

## License

MIT
