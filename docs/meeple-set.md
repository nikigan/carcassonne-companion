# The meeple set card

A reference card that answers one setup question: **given the expansions we
switched on, what does each player actually take out of the box?**

Reached from the header menu (`🪆 Набор миплов` / `Meeple set`) both before and
during a game — handing out pieces is a setup job, so it can't live behind
`state.started`.

## Why it exists

Carcassonne hands you more wooden figures than you play with, and the surplus is
not obvious. Two of them are *scoreboard* figures:

- **The 8th follower.** The base game gives each color 8 followers and tells you
  to put one on space 0 of the scoring track. Seven go in your supply.
- **The messenger** (The Messages). Its Preparation step reads: *"Each player
  places the messenger of their color on the 0 space on the scoreboard. Each
  player should now have one meeple and one messenger on the scoreboard."*

This app **is** the scoreboard — `messageTrigger.ts` even simulates the
messenger's `÷5 → messenger, rest → meeple` routing — so both figures are
redundant here. Left in the pile they get played onto the map by mistake, so the
card names them in their own `Leave in the box` section rather than silently
subtracting them.

## Where the numbers come from

Every count is the Contents or Preparation section of the official rules, read
from [WikiCarpedia](https://wikicarpedia.com). Per player:

| Piece | Expansion | Count |
| --- | --- | --- |
| Follower | base game | 7 (of the 8 in the box) |
| Abbot | The Abbot | 1 |
| Large follower | Inns & Cathedrals | 1 |
| Builder, pig | Traders & Builders | 1 each |
| Mayor, wagon, barn, abbey tile | Abbey & Mayor | 1 each |
| Ringmaster | Under the Big Top | 1 |
| Messenger | The Messages | 1 — **boxed**, see above |
| Bridges, castle tokens | Bridges, Castles & Bazaars | ×3 at 2–4 players, ×2 at 5–6 |
| Tower floors | The Tower | 2p ×10 · 3p ×9 · 4p ×7 · 5p ×6 · 6p ×5 |

Shared pools: 20 goods tokens (9 wine / 6 grain / 5 cloth), the dragon and
fairy, the mage and witch, the big top and its 16 animal tokens, 16 gold
ingots, 8 message tiles.

Bridges, castle tokens and tower floors come from one neutral pool rather than
in a player's color — `NEUTRAL_PIECES` marks them so the card can say so, since
every other per-player row is color-coded by owner.


## The artwork

`public/pieces/*.webp`, one per `PieceId`, sourced from WikiCarpedia's figure
renders (`Figure_<Type>_red.png` for player figures — red is the only color the
wiki carries for all ten types — plus the neutral `Figure_`/`Token_` images for
shared pieces). Each was downscaled to 160px tall and re-encoded as WebP:
~134 KB for all 25, precached by the service worker (`webp` is in the Workbox
`globPatterns` in `vite.config.ts`) so the card works offline with the rest of
solo play.

The images are Hans im Glück's game art. They carry no license declaration on
the wiki's file pages — worth knowing before reusing them anywhere else.

`PIECE_SCALE` exists because every source image is normalized to the same
height, which is wrong for the follower / abbot / large follower family: those
are one silhouette at three heights, and drawn to a common box they become
impossible to tell apart — precisely the question this card exists to answer.
