# Senders: Roon and Music Assistant over AirPlay

What Roon and Music Assistant (MA) report, compared with what the speaker
reports, while they play to the speaker over AirPlay. Recorded on 2026-12-14
with the recorders in `../capture/senders/` (see "How these were recorded").
Every fact below names the recording and the time it is seen at. Facts not in
a recording are marked **unverified**.

Setup: KEF LSX II LT (firmware as in `quirks.md`), Roon Core 2.75 (build
1727), Music Assistant 2.10.16 (schema 65), both sending AirPlay to the
speaker. Roon zone "Filip", MA player `up8417150a062b` (its queue has the
same id).

Recordings (`../capture/senders/recordings/`, one JSON object per line:
`{t, src, kind, data}`, `t` in ms since the epoch):

| File | What |
|---|---|
| `2026-12-14-roon-filip.jsonl` | Roon zone messages (raw MOO bodies), 15:40–15:55 |
| `2026-12-14-ma-kef.jsonl` | MA WebSocket events and the speaker's event queue, same window |
| `2026-12-14-ma-resume-experiment.jsonl` | the same, while `try-ma-resume.mjs` ran (15:51–15:52) |

`timeline.py` prints them, together with KEF Now's own log, in time order.

## The speaker does not follow a sender's state

**S1. While Roon plays over AirPlay, the speaker's `player:player/data` does not
change when Roon pauses or resumes.** No `player/data` event from 15:40:28 until
KEF Now's own `stop` at 15:41:38, across three Roon pauses and resumes. It
stays `playing`. (`roon-filip`, `ma-kef`)

**S2. The speaker's title does not change when Roon changes track in the same
stream.** It still said "Alone In A Crowd" while Roon played "Jag vet en dejlig
rosa" (15:40:25 onward).

**S3. `player:player/data/playTime` does follow the stream.** It stops on a
pause (no ticks 15:40:37–47 and 15:41:20–38), restarts at 0 on a new track
(1800 at 15:40:28), and jumps on a seek (83800 at 15:40:33). It is the only
speaker value seen to follow Roon.

**S4. For a stream from MA, the speaker's metadata is a placeholder.** Each new
stream starts `transitioning` → `playing` with no title, then about 1.5 s later
the title `cliairplay` (the name of MA's AirPlay sender program). The real
title arrives only at the next track change (15:46:33). After a resume it never
arrived before the next pause (15:46:17, 15:47:03).

**S5. When MA pauses, the speaker reports `paused` and then `stopped` about
45 ms later, and drops the track (title, cover).** (15:45:59.306/.353,
15:46:44.822/.858)

So the speaker's own `player/data` cannot tell what a sender is doing: not
whether it plays, and not which track. The speaker reports that an AirPlay
session exists, and (S3) where its audio is.

## Roon

**R1. Zone events are complete and fast.** Every transport command is followed
by `zones_changed` 0.3–0.5 s later, with `state`, `now_playing` (title in
`three_line.line1`, `seek_position`), and `is_play_allowed` /
`is_pause_allowed` / `is_next_allowed` / `is_previous_allowed`. (e.g.
15:41:19.755 command → 15:41:20.161 `paused`)

**R2. A track change passes through `loading`.** `loading` with `seek_position`
absent, then `playing` with `seek_position: 0` about 0.5 s later (15:40:25.590
→ 15:40:26.107, 15:42:05.525 → 15:42:05.998).

**R3. Position comes as `zones_seek_changed` about once a second while playing,
and stops while paused.**

## Music Assistant

**M1. MA has no `paused` state for this player. A pause sets the player and its
queue to `idle`.** The queue keeps `current_item` (name, media item, image,
duration) and `elapsed_time`. (15:45:59.613 player `idle`, 15:46:00.093 queue
`idle`, item kept; again 15:46:45, and after each `player_queues/pause` in the
experiment)

**M2. A resume starts a new AirPlay stream from `elapsed_time`.** Queue and
player go `idle` → `playing` with the same elapsed time, then the speaker goes
`transitioning` → `playing` (S4) 0.7–1 s later. (15:46:14.851 → 15:46:15.631)

**M3. Audio starts about 5 s after a resume.** In each 8 s window of the
experiment, `elapsed_time` moved about 3 s (62→65, 65→68, 68→71). The owner
heard about 2 s of audio each time.

**M4. On a pause, the speaker reports first; on a play, MA reports first.**
Speaker `stopped` 0.1–0.4 s before MA `idle` (15:45:59.306 vs .613; 15:51:48.916
vs 15:51:49.167). MA `playing` 0.3–1 s before the speaker's `transitioning`
(15:46:14.851 vs 15:46:15.631).

**M5. The queue's `current_item` is always the true track, and changes arrive
as events at once** (`queue_updated` with a new `current_index`, 15:46:31.945),
1.4 s before the speaker's metadata (15:46:33.314).

**M6. `player_queues/play_pause`, `player_queues/resume` and
`player_queues/play` all resume an `idle` queue.** Each returned HTTP 200 with
body `null`, and the queue was `playing` about 0.3 s later. (experiment,
15:51:40, 15:51:53, 15:52:07)

**M9. Over MA's AirPlay stream the speaker often gives no cover (`icon`),
even with real title, artist and album.** MA's player has the cover in
`current_media.image_url`, a URL on MA's image proxy
(`http://<ma>:8095/imageproxy/<id>?size=512&fmt=jpg`) that answers without a
token. (2026-12-17, 10:40–10:52: "The Everglades (For Leonard)", "Goodbye
Albert", Blur, no `icon`; a proxy URL from 2026-12-14 answered `200 image/jpeg`)

**M10. The image proxy can answer 404.** For "Goodbye Albert" (2026-12-17,
10:49) the proxy URL gave HTTP 404 with an empty body. For "Far Away Island"
(10:52) the queue item's own image (`current_item.image.path`, on
theaudiodb.com) also gave HTTP 404, so the proxy probably failed because its
source image is gone. **Unverified:** the 10:49 track's source URL was not
read.

**M7. `player_queues/pause` stops the stream:** speaker `stopped` 0.1–0.4 s
later, MA `idle` 0.3 s later (M1, S5).

**M8. The WebSocket (`ws://<ma>:8095/ws`) pushes `player_updated`,
`queue_updated` and `queue_time_updated` without being asked.** Authenticate
with `{"message_id", "command": "auth", "args": {"token"}}` as the first
message; every request carries a `message_id`. `player_config_updated` also
arrives with each player change; it is configuration, not playback.

## Wrong assumptions this replaces

These were in KEF Now's code on 2026-12-14, and the recordings show them
wrong:

- "MA's player (or queue) reports `paused` after a pause": it reports `idle`
  (M1). Code that resumes only a `paused` player never resumes.
- "The speaker's state and title tell what the sender does": they do not
  (S1, S2, S4).
- "A speaker title equal to the Roon zone's title means the stream is Roon's":
  the speaker's title is stale after a Roon track change (S2), so the titles
  differ while it is still Roon's stream.
- "Ask MA at the moment the speaker stops": the speaker reports the stop before
  MA does (M4).

## Not yet recorded

- A stop (not pause) in MA, and the end of MA's queue: does the queue keep
  `current_item`, and can `idle` after a stop be told from `idle` after a
  pause? **Unverified.** Fields to compare: `current_item`, `elapsed_time`,
  `ended`.
- A change of sender (Roon playing, then MA starts, and back): what the
  speaker and the losing sender report.
- Roon's `stop`, and Roon's grouped zones.
- Google Cast and Spotify Connect, which report `controls` to the speaker.

## How these were recorded

- `capture-ma-kef.mjs`: subscribes to the speaker's event queue and connects to
  MA's WebSocket; records every message with a timestamp. Read-only. The MA
  token comes from the environment and is removed from the output.
- `capture-roon.py`: reuses the Omarchy plugin's Roon helper and records Roon's
  raw MOO messages. Registers as its own extension ("KEF Now (capture)"), which
  must be enabled once in Roon → Settings → Extensions. Read-only. The pairing
  token is removed from the output.
- `try-ma-resume.mjs`: the experiment for M6. **Not read-only**: it resumes and
  pauses the queue.
- `trim.py`: keeps one Roon zone and one MA player, drops MA's
  `player_config_updated` (it can hold AirPlay pairing data) and full player
  lists, and removes tokens. The files in `recordings/` went through it.
