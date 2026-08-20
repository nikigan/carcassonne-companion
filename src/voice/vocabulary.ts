import { isCustomColor, type VoiceContext } from './context'
import { VOICE_KINDS, type VoiceKind } from './fields'
import { BASE_KINDS, COLOR_TERMS, FIELD_TERMS, KIND_TERMS, TOKEN_TERMS } from './terms'

/** Deepgram `keyterm` accepts up to 500 tokens across all terms. */
export const KEYTERM_BUDGET = 500
/** Whisper's prompt window is 224 tokens — and on overflow it keeps the TAIL. */
export const PROMPT_BUDGET = 224

export interface Vocabulary {
  /** Discrete terms, most valuable FIRST. Feeds Deepgram `keyterm`. */
  terms: string[]
  /** One natural sentence, most valuable tokens LAST. Feeds Whisper
   *  `initial_prompt`, which keeps only the trailing 224 tokens. */
  prompt: string
}

/**
 * No tokenizer is available at the edge, so approximate: Cyrillic runs about
 * 2.5 characters per token, Latin about 4. Deliberately over-counts so the
 * cap is never breached.
 */
export function estimateTokens(s: string): number {
  let cyrillic = 0
  for (const ch of s) if (ch >= 'Ѐ' && ch <= 'ӿ') cyrillic += 1
  const latin = s.length - cyrillic
  return Math.ceil(cyrillic / 2.5 + latin / 4)
}

const active = (ctx: VoiceContext, requires?: string) =>
  !requires || ctx.expansions.includes(requires as never)

/**
 * Terms in DESCENDING priority. Player names lead because they are arbitrary
 * proper nouns — the most likely to be misheard and the most damaging to get
 * wrong. Base-game nouns trail because the models already have strong priors
 * for them, so they are the cheapest thing to lose.
 */
function orderedTerms(ctx: VoiceContext): string[] {
  const { lang } = ctx
  const out: string[] = []
  const push = (t?: { en: string[]; ru: string[] }) => { if (t) out.push(...t[lang]) }

  // 1. Player names, verbatim.
  for (const p of ctx.players) out.push(p.name)

  // 2. Expansion-specific nouns — kinds, fields and token types, each gated.
  for (const [kind, spec] of Object.entries(VOICE_KINDS) as [VoiceKind, typeof VOICE_KINDS[VoiceKind]][]) {
    if (BASE_KINDS.includes(kind)) continue
    if (!active(ctx, spec.requires)) continue
    push(KIND_TERMS[kind])
  }
  for (const [kind, spec] of Object.entries(VOICE_KINDS) as [VoiceKind, typeof VOICE_KINDS[VoiceKind]][]) {
    if (!active(ctx, spec.requires)) continue
    for (const f of spec.fields) {
      if (!active(ctx, f.requires)) continue
      push(FIELD_TERMS[`${kind}.${f.key}`] ?? FIELD_TERMS[f.key])
      if (f.type === 'enum' && kind === 'token') {
        for (const o of f.options) {
          if (active(ctx, o.requires)) push(TOKEN_TERMS[String(o.value)])
        }
      }
    }
  }

  // 3. Color words of the colors actually in play. Only the swatches: a custom
  // color has no word here to push, because which word a player would use for
  // it is settled by the extraction model reading the hex, downstream of STT
  // and out of this table's reach. The cost is small — color words are common
  // vocabulary with strong priors, unlike the player names above, which is why
  // they already rank below names here.
  for (const p of ctx.players) {
    if (p.color && !isCustomColor(p.color)) push(COLOR_TERMS[p.color])
  }

  // 4. Base-game feature nouns — strong priors, dropped first.
  for (const kind of BASE_KINDS) push(KIND_TERMS[kind])

  return [...new Set(out)]
}

export function buildVocabulary(ctx: VoiceContext): Vocabulary {
  const ordered = orderedTerms(ctx)

  // `terms` keeps the head: drop the LOWEST-priority entries at the tail.
  const terms: string[] = []
  let used = 0
  for (const t of ordered) {
    const cost = estimateTokens(t) + 1
    if (used + cost > KEYTERM_BUDGET) break
    terms.push(t)
    used += cost
  }

  // `prompt` keeps the TAIL, because Whisper discards the head. So emit in
  // ASCENDING priority and trim from the front.
  const ascending = [...ordered].reverse()
  const sentence = (list: string[]) => `${list.join(', ')}.`
  let start = 0
  while (start < ascending.length && estimateTokens(sentence(ascending.slice(start))) > PROMPT_BUDGET) {
    start += 1
  }
  return { terms, prompt: sentence(ascending.slice(start)) }
}
