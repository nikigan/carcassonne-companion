# Voice confirmation card: reuse the scoring sheet's controls

**Status:** designed 2026-08-10, approved for implementation.

## Problem

`VoiceConfirmModal` renders its own miniature editors — 20px stepper chips and
pill toggles — invented for that card alone. `ScoreModal` scores the *same*
features with full-width `NumberField` rows, switch `Toggle`s and segmented
selectors. A player who has learned one is confronted with the other, for
identical concepts, at the moment they are being asked to confirm a score.

Two smaller defects fall out of the same place:

- A **token row has no editor at all** (recorded as a known limitation in
  `docs/voice.md`): a mis-heard "Насте бочка вина" can only be deleted and
  re-said, never corrected.
- Every row is expanded at once, so a multi-command utterance produces a very
  tall card.

## Decision

Reuse `ScoreModal`'s *controls*, not its *forms*.

The forms (`RoadForm`, `CityForm`, …) each own their field state through
`useState(<hardcoded default>)` and end in their own `ApplyBar`. Reusing them
would mean giving all ~15 an `initial` descriptor plus an upward `onChange`,
concentrating fifteen new state-sync surfaces in the last gate before a score
changes. Rejected as risk without matching payoff.

Instead the controls are lifted into a shared module and the voice card drives
them from `activeFields(kind, expansions)` — the same table that already builds
the response schema and validates in `normalize.ts`. A field added to
`fields.ts` then reaches the voice editors for free, exactly as it already
reaches the schema.

## Components

### `src/components/ScoreFields.tsx` (new)

The shared control vocabulary, lifted out of `ScoreModal.tsx` (940 lines,
which loses ~130):

| Export | Origin |
| --- | --- |
| `NumberField` | moved verbatim |
| `Toggle` | moved verbatim |
| `SegmentedField` | new; `MagicControl`'s markup, parameterised by label + options |

`MagicControl` and `FieldModeControl` are byte-for-byte identical apart from
their label and their three options, so both become thin wrappers over
`SegmentedField` and stay private to `ScoreModal`. No form is otherwise
touched: the existing scoring path keeps its current code.

### `VoiceConfirmModal.tsx`

Keeps the transcript header with its unsure-word underlining, the player
swatch picker, per-row delete, the zero-row guard, and the single shared
Apply. What changes:

- **Accordion.** `openRow` state, first row open on mount. A collapsed row
  shows its emoji, `formatDescriptor` summary, player names and amount — 
  enough to check it without expanding.
- **Editors.** The `activeFields(kind, expansions)` loop is unchanged; only
  its rendering swaps: `int` → `NumberField`, `bool` → `Toggle`, `enum` →
  `SegmentedField`. Existing `fieldLabel`/`enumLabel` supply localized text.
- **Apply shows the running total**, summed over score rows only, since token
  rows move a counter and score nothing.

### Token rows

`VOICE_KINDS.token` already declares `token` (enum) and `count` (int), so
`activeFields('token', …)` yields precisely a good-selector and a stepper. The
generic loop above therefore handles token rows with **no special case** in the
rendering.

The one piece of new logic is that a token row stores a `TokenDelta`, not a
descriptor. Two pure helpers bridge it:

```ts
export function tokenEntry(delta: TokenDelta): { good: string; count: number }
export function tokenDelta(good: string, count: number): TokenDelta
```

These are the only part of this work that is unit-testable — the repo has no
DOM/component test setup, so everything else is verified by running the app.

## Accepted divergences

Consequences of choosing controls over forms. Named here so they are not
mistaken later for bugs:

1. **`RoadForm` hides `completed` unless an inn is set.** That rule lives in
   the form, not in `fields.ts`, so the voice card always shows `completed`.
   Deliberate: the model sets `completed` independently of `inn`, and the
   player must be able to see and correct what it chose.
2. **Per-form hint text** (`t.roadHint` and friends) is not inherited. The
   transcript above the rows already supplies context, and hints would push an
   accordion row taller for no gain.

## i18n

New keys, `en` + `ru` (TypeScript enforces completeness):

- `voiceTokenGood` — label for the good selector on a token row
- `voiceTokenCount` — label for its count stepper
- `voiceApplyTotal(n)` — Apply button with a running total

## Out of scope

- Refactoring the `ScoreModal` forms themselves.
- Any change to `normalize.ts`, the schema, the prompt, or the `/api/voice`
  contract. This is a rendering change; what a row *means* is untouched.
