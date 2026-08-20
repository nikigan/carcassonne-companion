# Voice: custom colors resolve to the nearest palette color

## Problem

`buildVoiceContext` (`src/voice/context.ts`) resolved a player's hex to a
`ColorKey` by **exact** palette match only. A player on a custom hex got
`color: null`, which meant:

- `prompt.ts` listed them by name only (`p2 = Женя`), so the LLM had no color
  word for them;
- `vocabulary.ts` never pushed their color term, so STT was not biased toward
  the word a speaker would actually say.

Effect: "фиолетовый закрыл дорогу" could never resolve; a custom-color player
was addressable by name alone.

## Fix

1. `src/colors.ts` — new pure `nearestColorKey(hex)`: converts to **OKLab**
   and picks the closest palette entry, matching within the achromatic /
   chromatic band so a near-white lands on `gray` rather than on `yellow`.
2. `src/voice/context.ts` — color words are now assigned over the **whole
   roster**, not per player: exact palette matches claim their key first, a
   custom hex claims the nearest key only if it is still free, and any key two
   players would share is dropped from both (an ambiguous word is worse than
   no word).

## Status — done

- [x] `nearestColorKey` in `src/colors.ts` + new `src/colors.test.ts`
- [x] `colorWords` roster assignment in `src/voice/context.ts` + tests
- [x] docs: `docs/voice.md` (new *The color word* section, vocabulary line),
      `CLAUDE.md` (voice section + key-files list)
- [x] `npm run build` clean, `npm run test:run` 29 files / 426 tests green

## What the heuristic actually does

Two corrections were forced by probing real hexes, both recorded as named
constants with the wrong answer they prevent:

- **Neutral band** (`NEUTRAL_CHROMA = 0.04`). Nearest-across-the-whole-palette
  calls pure white `yellow` — white genuinely is nearer `#F2C037` than
  `#9AA0A6` in OKLab once lightness counts. Neutrals now compete only against
  `black`/`gray`.
- **`LIGHTNESS_WEIGHT = 0.5`.** Unweighted, `yellow` won every light color
  (it is the palette's lightest hue): pale pink and cyan both came out yellow.

Spot-checks now: orange/maroon/brown → red, purple/indigo/midnight → blue,
teal/turquoise/lawn green → green, gold/khaki → yellow, deep/pale pink → pink,
white/silver → gray, #444 → black.

## Not done / possible follow-ups

- The **spoken** word is still the palette word. A player on a purple is
  reachable as «синий», not «фиолетовый» — `COLOR_TERMS` has no synonyms for
  off-palette hues. Adding them would mean terms per *region*, not per key.
- Nothing here has been exercised against real speech; voice is still dark
  (`VOICE_CLUBS` unset). This is a pure-logic fix, covered by unit tests only.
