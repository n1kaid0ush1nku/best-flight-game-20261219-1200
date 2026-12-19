# Skyward Rings

[![make.fun · best-flight-game-20261219-1200](https://make.fun/badge/best-flight-game-20261219-1200.svg)](https://make.fun/bounty/best-flight-game-20261219-1200?utm_source=github&utm_medium=readme&utm_campaign=best-flight-game-20261219-1200)
[![rank](https://make.fun/badge/best-flight-game-20261219-1200/n1kaid0ush1nku/best-flight-game-20261219-1200/rank.svg)](https://make.fun/bounty/best-flight-game-20261219-1200/leaderboard?utm_source=github&utm_medium=readme&utm_campaign=best-flight-game-20261219-1200)
[![reward](https://make.fun/badge/best-flight-game-20261219-1200/n1kaid0ush1nku/best-flight-game-20261219-1200/reward.svg)](https://make.fun/bounty/best-flight-game-20261219-1200?utm_source=github&utm_medium=readme&utm_campaign=best-flight-game-20261219-1200)

A complete little flight game in one canvas file — no libraries, no
assets, no build step.

You fly a red propeller plane over a green valley in chase view:
snow-capped mountains on the horizon, checkerboard fields, a river,
farmhouses, pine trees and drifting clouds. Thread all **14 golden
rings** in order — the next one carries a light beacon, a distance
readout and an off-screen arrow — then come home and land gently on
the runway to finish the run.

## Instruments

The cockpit is always lit: altitude, airspeed and throttle gauges, a
heading readout, an artificial horizon that banks and pitches with
you, and a minimap showing the runway, every ring and your plane.
Fly too slowly and the stall warning sounds while the nose drops.

## Controls

| Input | Action |
| --- | --- |
| W / S | throttle up / down |
| Arrow Up / Down | climb / descend |
| Arrow Left / Right or A / D | bank and turn |
| Shift | boost |
| Space | air brake |
| Mouse drag | steer |
| P | pause |
| Enter / click | start and restart |

Take off from the runway (throttle up, then pull up past ~120 km/h),
follow the beacon from ring to ring, and land wings-level with a
gentle sink rate once the course is done. Centre hits on a ring score
more; a quick clean run earns a time bonus, and your best time is
kept between visits.

## Run it

```sh
node serve.ts          # then open http://localhost:8080
```

Or just open `game/index.html` in a browser. Screenshot presets live
at `?shot=title|flight|rings|landing&seed=1` (see `shots.json`).

## Layout

- `game/index.html` — page shell
- `game/src/main.js` — the whole game: world, physics, projection
  renderer, instruments and overlays
- `main.ts` — hand-in program that copies the game out and writes
  the dossier
- `serve.ts` — local static server
- `screenshots/` — title, flight, rings and final-approach shots

MIT licensed.
