# Mayor & Abbot — expansion scoring (log fidelity)

## Goal
Add two expansion toggles that produce distinct, correctly-labelled score-log
entries. No new scoring math — all reuse existing formulas.

- **The Abbot** (`abbot`) → **Garden** feature (monastery math: 1 + surrounding, max 9).
- **Abbey & Mayor** (`abbeyMayor`) → **Abbey** feature (monastery math) + **Barn**
  toggle on the Field form (4 × completed cities, same number as a pig).
- **Mayor / Wagon** skipped — they change majority/movement, never point totals.

## Plan / checklist
- [x] Brainstorm + design approved by user
- [x] `expansions.ts`: add `abbot`, `abbeyMayor` to `ExpansionId` + `EXPANSIONS`
- [x] `scoring.ts`: `FeatureType` += garden/abbey; `FEATURE_EMOJI` (🌷 / 🏛️);
      `BARN_EMOJI` (🚜); `scoreField` gains `barn` param
- [x] `types.ts`: `ScoreDescriptor` += `garden`, `abbey`; `field.barn`
- [x] `storage.ts`: migrate `field.barn` (backfill false, alongside castles)
- [x] `i18n.ts`: featureNames, expansion names/descriptions, gardenHint/abbeyHint/barn,
      fieldHint tweak, `formatEn`/`formatRu` cases (garden, abbey, field-barn)
- [x] `ScoreModal.tsx`: grid entries, `GardenForm`/`AbbeyForm`, Barn toggle on FieldForm
      (pig & barn mutually exclusive — different players scoring the same field)
- [x] `scoring.test.ts` (new): lock `scoreField` barn behaviour + monastery equivalence
- [x] `npm run build` clean
- [x] `npm run test:run` green (88 tests, 10 files)
- [x] Verify in the running app (both languages) — Garden/Abbey forms + log labels,
      Barn toggle + pig/barn mutual exclusivity, castle combo (🚜 Barn 3 cities + 2 🏯 = 14),
      live EN↔RU re-localization with correct RU pluralization. All confirmed via Chrome.
- [x] Update CLAUDE.md "Implemented expansion scoring" list
- [ ] Commit

## Done
Feature complete and verified. Two expansion toggles added:
- **The Abbot** → 🌷 Garden feature (monastery math)
- **Abbey & Mayor** → 🏛️ Abbey feature (monastery math) + Field **scoring mode**
  (farmer / barn / linked)

## Rules-verified follow-up (barn / pig / corner case)
Cross-checked the official Z-Man "Abbey & Mayor" rulebook (extracted the PDF text):
- Barn owner scores a flat **4/completed-city** at game end; the **pig never
  applies to the barn**.
- The pig is a **farmer** modifier only (3→4/city).
- **Corner case now covered:** when a barn's field is joined to a farmer's field,
  those farmers score a reduced **1/completed-city (2 with a pig)** — modeled as
  the `barnCut` ("Linked") field mode.

Refactored the field to a `FieldMode = 'farmer' | 'barn' | 'barnCut'` (replacing
the earlier `barn` boolean): a clean 3-way "Field scoring" control with the pig
as an independent modifier hidden in barn mode. `scoreField(cities, pig, castles,
mode)` computes the per-city rate. Migration maps any interim `barn:true` → mode
`'barn'`. Verified in-app (both languages): mode control, hint/amount/pig changes,
and all six field log labels EN + RU. Build clean, 90 tests green.

## Notes / decisions
- Garden & Abbey reuse `scoreCloister` (they *are* monastery scoring) — no dup fns.
- Barn = field toggle guaranteeing 4/city; logged as `🚜 Barn (...)`.
- Emojis: Garden 🌷, Abbey 🏛️, Barn 🚜.
- RU terms (Hobby World): Аббат, Сад, Аббатство, Амбар, Аббатство и мэр.
