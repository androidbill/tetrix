# Tetrix

A falling-block puzzle game for the phone, built as a faithful reconstruction of
the rules of the classic NES original with a modern mobile-first interface.

**Play it: https://androidbill.github.io/tetrix/**

Install it from the browser menu and it runs offline as a standalone app.

## What makes it feel like the cartridge

The presentation is new. The rules underneath are the 1989 ones, and each of
these was verified by stepping the simulation one frame at a time rather than by
eye:

| Behaviour | Implementation |
|---|---|
| Rotation | Nintendo Rotation System — **no wall kicks**, ever |
| Gravity | The NTSC table: 48 frames per row at level 0, down to 1 at level 29+ |
| Delayed auto shift | 16 frames to charge, 6 between repeats, charge kept against a wall |
| Soft drop | 2 frames per row, 1 point per row, forfeited if you release early |
| Entry delay | 10–18 frames, scaled by how low the piece locked |
| Line clear | The 20-frame wipe, peeling from the middle outwards |
| Scoring | 40 / 100 / 300 / 1200 × (level + 1) |
| Randomiser | The two-roll shuffle — repeat rate 1/28, not 1/7 |
| Colours | Ten palettes, cycling every ten levels |
| Modes | A-Type endless, and B-Type: 25 lines off a garbage stack |

Ghost piece and hard drop exist, but ship **off** — they weren't in the original.
Settings labels that group "off = 1985".

## Controls

Drag anywhere on the board to steer, one column per cell of travel. Tap to
rotate. Drag down to soft drop. There's a button pad too, and either scheme can
be switched off on its own.

## Music

Three selectable tracks, in the same slots the original used:

- **A** — *Korobeiniki*, Russian folk song, 1860s
- **B** — *Bradinsky*, Russian folk song, traditional
- **C** — *Menuet*, J. S. Bach, French Suite No. 3, BWV 814

All three compositions are in the public domain — that is why the original could
use them, and why this can too. **These are original arrangements of those
melodies, written for this project.** No audio was taken from any other game and
no other arrangement was transcribed.

## Build

There isn't one. Plain static files, no dependencies, no bundler, no network
calls at runtime. Serve the directory and it works:

```bash
python -m http.server 5207
```

Every graphic is drawn in code and every sound is synthesised at runtime —
no bitmaps, no audio files, no fonts to fetch.

| File | Contains |
|---|---|
| `pieces.js` | Tetromino geometry, timing tables, colour cycle |
| `game.js` | The 60 Hz simulation, rendering, input, UI |
| `audio.js` | Sound effects and the three music tracks |
| `sw.js` | Offline cache |

`APP_VERSION` in `game.js` and `VERSION` in `sw.js` must be bumped together.

## Note

An independent implementation, written from scratch. Not affiliated with,
endorsed by, or connected to Nintendo or Tetris Holding LLC.
