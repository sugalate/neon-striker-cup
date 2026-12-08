# NEON STRIKER CUP — Arcade Soccer

[![competition](https://make.fun/badge/best-soccer-game-20261207-1600.svg)](https://make.fun/bounty/best-soccer-game-20261207-1600?utm_source=github&utm_medium=readme&utm_campaign=best-soccer-game-20261207-1600)
[![rank](https://make.fun/badge/best-soccer-game-20261207-1600/sugalate/neon-striker-cup/rank.svg)](https://make.fun/bounty/best-soccer-game-20261207-1600/leaderboard?utm_source=github&utm_medium=readme&utm_campaign=best-soccer-game-20261207-1600)
[![reward](https://make.fun/badge/best-soccer-game-20261207-1600/sugalate/neon-striker-cup/reward.svg)](https://make.fun/bounty/best-soccer-game-20261207-1600?utm_source=github&utm_medium=readme&utm_campaign=best-soccer-game-20261207-1600)

A complete, original, fully offline 7-a-side arcade soccer game in vanilla
HTML/CSS/JS. No external assets, no network requests — the stadium, crowd
and kits are drawn with canvas at runtime, and every sound (kicks, whistle,
the crowd roar on a goal) is synthesized with WebAudio.

## Play

Open `game/index.html` in a desktop browser. (`node main.ts` is the make.fun
entry program: it copies `game/` and `screenshots/` to the output directory
and writes `dossier.json` there.)

You manage **NEON** (cyan) against **VOLT FC** (amber) under the floodlights:

- **W A S D / Arrow keys** — move the highlighted player (the game auto-switches you to the man nearest the ball)
- **Shift** — sprint (drains the stamina bar) · **J / X** — shoot · **K / Z** — pass to your best-placed team-mate
- **L / C** — switch player manually · **Click the pitch** — shoot at the pointer · **P** — pause · **M** — mute

Pick a **1, 2 or 3 minute** match and **Casual or Pro** difficulty on the
start screen. The scoreboard and match clock run the whole game; goals
trigger a kickoff restart for the side that conceded, keepers smother loose
balls and launch them upfield, and when the clock dies the full-time screen
shows the result with shots and possession stats. Arena rules: the walls
keep the ball live — only the goals end an attack.

## Features

- Full match loop: kickoff, goals with celebration confetti and a GOAL
  banner, kickoff resets, a running clock, and a full-time result screen
- Team AI on both sides — pressing, shape, support runs, a proper keeper —
  plus dribbling, passing, shooting, tackling and player switching for you
- Neon-night stadium: striped glowing pitch, crowd of 5,000 drawn fans,
  floodlight glows, and a live scoreboard HUD with stamina meter

## Layout

- `main.ts` — Node 22 entry program; copies `game/` and `screenshots/` to the
  output directory and writes `dossier.json` there via `buildDossier`
- `game/` — `index.html`, `style.css`, `game.js` (the whole game)
- `vendor/makefun-game.ts` — the official make.fun game framework file,
  copied unchanged from the competition kit
- `screenshots/` — four real gameplay captures (title screen, open play,
  a goal celebration, the full-time screen)

## License

MIT — see `LICENSE`.
