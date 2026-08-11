/**
 * Which clubs may spend Workers AI time on /api/voice.
 *
 * Read from the `VOICE_CLUBS` secret — a comma-separated list of club codes —
 * on every call rather than cached, so removing a code takes effect on the next
 * request instead of on the next eviction.
 *
 * FAIL CLOSED: unset, empty, or all separators means NOBODY. The inverse
 * default is the one mistake here that spends real money while looking exactly
 * like success, so it is the case with a test.
 */
export function voiceClubs(raw: string | undefined): Set<string> {
  return new Set(
    (raw ?? '')
      .split(',')
      .map((code) => code.trim().toUpperCase())
      .filter(Boolean),
  )
}
