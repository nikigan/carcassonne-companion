# Meeple set card — progress

Branch: `nikigan/meeples-set`

## Goal

An info modal that shows which physical pieces each player takes, derived from
the expansions currently switched on. The app replaces the scoreboard, so
scoreboard-only figures must be called out as "leave in the box".

## Status: complete

- [x] Researched every expansion's Contents/Preparation via WikiCarpedia
      (browser automation — their Anubis anti-bot blocks plain fetches; drove
      Chrome and read through the wiki's own `api.php`)
- [x] `src/meepleSet.ts` — pure catalog + `computeMeepleSet(config, players)`
      returning `perPlayer` / `inTheBox` / `onTheTable`
- [x] `src/meepleSet.test.ts` — 17 tests, incl. the player-count tables
- [x] `src/i18n.ts` — `pieceNames` as `(n) => string` per piece (Russian
      declines the noun with the count), section headings, en + ru
- [x] `src/components/MeepleSetModal.tsx`
- [x] `src/App.tsx` — `🪆 Meeple set` menu item, outside the `started` block so
      it is reachable pre-game
- [x] `public/pieces/*.webp` — 25 figure renders from WikiCarpedia, 160px tall,
      ~134 KB total
- [x] `vite.config.ts` — added `webp` to the Workbox `globPatterns`, else the
      card's images are not precached and break offline
- [x] `docs/meeple-set.md`
- [x] `npm run build` clean, `npm run test:run` 384 passed
- [x] Verified in the browser: light + dark, 1-col phone and 2-col layouts

## Key decisions

- **Two figures go back in the box, not one.** The 8th follower (base
  scoreboard marker) *and* the messenger (The Messages puts it on space 0 too;
  `messageTrigger.ts` already simulates both). Shown as its own section with the
  reason, rather than silently subtracting.
- **Tower support.** Built while `tower` was still an id on another branch, so
  `PieceSource` was widened and `isActive` read a missing config key as off —
  the rows stayed dark and needed no follow-up edit. After the Tower landed on
  `main` this branch was rebased onto it and that scaffolding was retired:
  `PieceSource` is plain `'base' | ExpansionId` again and the test uses
  `on('tower')`. Verified in the browser: 3 players → ×9 этажей башни.
- **`PIECE_SCALE`.** Source images are all normalized to one height, which makes
  follower / abbot / large follower indistinguishable — the exact thing the card
  is for. Only that family is scaled; everything else fills its box.
- **Red artwork.** The wiki only carries a complete piece set in red, so the
  card is not player-colored. The images are HiG art with no license declared on
  the wiki file pages (noted in `docs/meeple-set.md`); user chose to commit them
  without an in-app attribution line.

## Follow-ups (not done, not blocking)

- A new expansion added to `EXPANSIONS` will **not** show its pieces until rows
  are added to `PIECES` — `PieceId` is exhaustive over `t.pieceNames`, so a
  missing name is a build failure, but a missing `public/pieces/<id>.webp` is
  not. Noted in CLAUDE.md's expansion checklist.
