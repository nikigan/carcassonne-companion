import type { VoiceContext } from './context'
import { COLOR_TERMS } from './terms'

/**
 * The system prompt. It carries only what the schema cannot express: who the
 * players are, how to read the endgame default, and the two arity rules. Every
 * structural constraint — which kinds exist, which fields they carry, which
 * players may be named — lives in the generated schema instead, where
 * constrained decoding makes it a guarantee rather than a request.
 */
export function buildSystemPrompt(ctx: VoiceContext): string {
  const roster = ctx.players
    .map((p) => (p.color ? `${p.ref} = ${p.name} (${COLOR_TERMS[p.color][ctx.lang][0]})` : `${p.ref} = ${p.name}`))
    .join('\n')

  return [
    'You turn a spoken Carcassonne scoring event into structured commands.',
    'Reply with JSON matching the provided schema. Do not compute points — the app does that.',
    '',
    'Players (refer to them only by these refs):',
    roster,
    '',
    'Rules:',
    '- One utterance may contain several commands. Emit one array entry per command.',
    '- A feature scored by several players at once is ONE command listing all of them.',
    '- A command carries one token type only. "grain and cloth" is two commands.',
    ctx.endgame
      ? '- This is scoring at the end of the game: assume a feature is NOT completed unless the speaker says it is.'
      : '- This is mid-game scoring: assume a feature IS completed unless the speaker says otherwise.',
    '- If the utterance names nothing scoreable, return an empty commands array.',
  ].join('\n')
}
