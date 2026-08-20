# Voice: custom colors are spoken as the color they are

## Problem

`buildVoiceContext` (`src/voice/context.ts`) resolved a player's hex to a
`ColorKey` by **exact** palette match only. A player on a custom hex got
`color: null`, which meant:

- `prompt.ts` listed them by name only (`p2 = Женя`), so the LLM had no color
  word for them;
- `vocabulary.ts` never pushed their color term.

Effect: «фиолетовый закрыл дорогу» could never resolve.

## Approach (settled after one wrong turn)

**Send the hex; let the extraction model name it.** A palette pick is sent as
its `ColorKey` and printed as the spoken word for it (`p1 = Женя (синий)`); a
custom pick is sent as the raw lowercased `#rrggbb` and printed as-is
(`p2 = Ваня (#8000ff)`). A prompt rule — emitted **only** when a hex is on the
roster — tells the model to read the hex, match spoken color words against the
color it actually is (`#fc9803` is orange, `#8000ff` is purple), and treat the
words as exclusive.

**Rejected: naming custom colors locally by nearest palette color.** Built and
thrown away in this branch. Two fatal problems:

1. The palette has **no purple**, no orange, no brown. A custom purple names
   as "синий" — the word the palette-blue player owns — so the two collapse
   exactly when telling them apart matters. That is this task's whole goal.
2. Widening it into a full basic-color-term set with anchor hexes and OKLab
   distance needs a stack of tuned constants (a chroma band so white is not
   "yellow", a lightness weight so every light color is not "yellow") and
   still misnamed navy as black, lime as yellow, and CSS `pink` as white. It
   was standing in for something the model already knows cold.

## What changed

- `src/voice/context.ts` — new `VoiceColor = ColorKey | \`#${string}\`` and
  `isCustomColor`. `colorWords` now only decides **uniqueness**: two players on
  the same color are both blanked (a guess between them puts points on the
  wrong scoreboard); two different customs are left alone.
- `src/voice/prompt.ts` — roster prints a word or a hex; the conditional
  hex rule.
- `src/voice/vocabulary.ts` — pushes swatch words only; never the hex.
- `fixtures/voice/load.ts`, `src/voice/fixtures.test.ts` — a fixture color may
  now be a key or a hex.
- `src/colors.ts` — **unchanged** (the OKLab work was reverted).
- `fixtures/voice/expected.json` — new `ru-16`: «Фиолетовый закрыл дорогу на
  четыре клетки, а синий город на три» with Женя on the palette blue and Ваня
  on `#8000ff`. The one fixture a nearest-swatch rule cannot pass.

## Status

- [x] `npm run build` clean, `npm run test:run` 28 files / 420 tests green
- [x] docs: `docs/voice.md` *The color word*, `CLAUDE.md` voice section
- [x] prompt eyeballed with a mixed roster (blue swatch + custom purple +
      custom orange + pink swatch) — reads correctly

## Not verified / follow-ups

- **Nothing here has been run against a real model.** Voice is still dark
  (`VOICE_CLUBS` unset). Whether `gpt-oss-20b` reliably reads `#8000ff` as
  purple is the open question, and `ru-16` is the fixture that answers it —
  but only on a paid bench run, which has not happened.
- **STT gap:** a custom color contributes no keyterm, so «фиолетовый» rides on
  the model's own priors. Expected to be cheap (color words are common), but
  unmeasured. If it costs something, push the language's basic color terms
  whenever any custom color is in play — do NOT go back to naming hexes locally.
