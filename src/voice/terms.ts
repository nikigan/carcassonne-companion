import type { Lang } from '../lang'
import type { ColorKey } from '../colors'
import type { VoiceKind } from './fields'

/**
 * Spoken terms for the STT vocabulary. Deliberately SEPARATE from the display
 * strings in `i18n.ts`: the UI needs exactly one canonical term per concept,
 * whereas speech needs every synonym a player might actually use ("таверна"
 * and "трактир", "герб" and "щит"). Reusing the display strings would quietly
 * narrow what the models can hear.
 *
 * This module must stay free of value imports from `i18n.ts` — that file pulls
 * in React, which the Worker cannot load.
 */

type Terms = Record<Lang, string[]>

/** Kinds that are always available — the base game. */
export const BASE_KINDS: VoiceKind[] = ['road', 'city', 'cloister', 'field', 'manual', 'token']

export const COLOR_TERMS: Record<ColorKey, Terms> = {
  red: { ru: ['красный'], en: ['red'] },
  blue: { ru: ['синий', 'голубой'], en: ['blue'] },
  yellow: { ru: ['жёлтый', 'желтый'], en: ['yellow'] },
  green: { ru: ['зелёный', 'зеленый'], en: ['green'] },
  black: { ru: ['чёрный', 'черный'], en: ['black'] },
  pink: { ru: ['розовый'], en: ['pink'] },
  gray: { ru: ['серый'], en: ['gray', 'grey'] },
}

export const KIND_TERMS: Partial<Record<VoiceKind, Terms>> = {
  road: { ru: ['дорога'], en: ['road'] },
  city: { ru: ['город'], en: ['city'] },
  cloister: { ru: ['монастырь'], en: ['monastery', 'cloister'] },
  field: { ru: ['поле', 'крестьянин', 'фермер'], en: ['field', 'farmer'] },
  garden: { ru: ['сад'], en: ['garden'] },
  abbey: { ru: ['аббатство'], en: ['abbey'] },
  castle: { ru: ['замок'], en: ['castle'] },
  message: { ru: ['послание', 'письмо'], en: ['message'] },
  circus: { ru: ['шапито', 'цирк'], en: ['big top', 'circus'] },
  acrobats: { ru: ['акробаты', 'канатоходцы'], en: ['acrobats'] },
  ringmaster: { ru: ['директор', 'шпрехшталмейстер', 'конферансье'], en: ['ringmaster'] },
  fairy: { ru: ['фея'], en: ['fairy'] },
  // A buy-back is named by the ACT, not by a piece — so these are verbs and the
  // words around them ("выкупил", "забрал пленника") rather than "башня",
  // which a player is at least as likely to say while placing a tower floor,
  // an event that scores nothing at all.
  ransom: {
    ru: ['выкупил', 'выкуп', 'выкупить', 'пленник', 'пленника'],
    en: ['ransom', 'ransomed', 'buy back', 'bought back', 'prisoner'],
  },
}

/** Terms for modifier FIELDS, keyed `<kind>.<field>` or `<field>` when shared. */
export const FIELD_TERMS: Record<string, Terms> = {
  'city.pennants': { ru: ['щит', 'герб'], en: ['coat of arms', 'pennant', 'shield'] },
  'road.inn': { ru: ['трактир', 'таверна'], en: ['inn', 'tavern'] },
  'city.cathedral': { ru: ['собор'], en: ['cathedral'] },
  'field.pig': { ru: ['свинья'], en: ['pig'] },
  'field.mode': { ru: ['амбар'], en: ['barn'] },
  magic: { ru: ['маг', 'волшебник', 'ведьма'], en: ['mage', 'witch'] },
  // `ransom.captor` deliberately has NO entry. What marks it in speech is a
  // preposition — «у Кристины», "from Kristina" — and this table feeds the STT
  // vocabulary, where a function word buys nothing (the models have every
  // prior for "у" already) and costs budget that player names need. The
  // preposition is taught in `FIELD_HINTS`, which the LLM reads and STT
  // never sees.
  completed: { ru: ['закрыл', 'закрыт', 'достроил'], en: ['completed', 'finished', 'closed'] },
}

export const TOKEN_TERMS: Record<string, Terms> = {
  wine: { ru: ['вино', 'бочка'], en: ['wine', 'barrel'] },
  grain: { ru: ['зерно', 'пшеница'], en: ['grain', 'wheat'] },
  cloth: { ru: ['ткань', 'сукно'], en: ['cloth'] },
  gold: { ru: ['золото', 'слиток'], en: ['gold', 'ingot'] },
}
