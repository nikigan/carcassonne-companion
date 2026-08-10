import { useCallback, useRef, useState } from 'react'
import type { GameState } from './types'
import type { Lang } from './lang'
import { buildVoiceContext } from './voice/context'
import { normalizeCommands, type NormalizeResult } from './voice/normalize'

export type VoiceStatus = 'idle' | 'recording' | 'uploading' | 'thinking' | 'confirming' | 'error'
export type VoiceError = 'mic' | 'offline' | 'rate' | 'upstream' | 'generic'

export interface VoiceProposal extends NormalizeResult {
  transcript: string
  /** Words the STT model was unsure of — the card underlines them. Empty for
   *  Whisper, which reports no per-word confidence. */
  unsure: string[]
}

/** Under this, a press is an accidental tap and no request is made. */
const MIN_MS = 400
/** Hard stop, matching the server's 1MB cap with room to spare. */
const MAX_MS = 15_000

const pickMime = (): string => {
  for (const m of ['audio/webm;codecs=opus', 'audio/mp4']) {
    if (MediaRecorder.isTypeSupported(m)) return m
  }
  return ''
}

/**
 * Owns the microphone and the /api/voice round-trip. Deliberately NOT composed
 * into useGame: it produces a proposal, it does not own game state. App.tsx
 * wires the accepted rows to game.addScore / game.recordTokens.
 */
export function useVoice({ getState, lang }: { getState: () => GameState; lang: Lang }) {
  const [status, setStatus] = useState<VoiceStatus>('idle')
  const [error, setError] = useState<VoiceError | null>(null)
  const [proposal, setProposal] = useState<VoiceProposal | null>(null)

  const recorder = useRef<MediaRecorder | null>(null)
  const chunks = useRef<Blob[]>([])
  const startedAt = useRef(0)
  const cancelled = useRef(false)
  const timer = useRef<number | null>(null)

  const cleanup = useCallback(() => {
    if (timer.current !== null) { clearTimeout(timer.current); timer.current = null }
    recorder.current?.stream.getTracks().forEach((t) => t.stop())
    recorder.current = null
    chunks.current = []
  }, [])

  const send = useCallback(async (blob: Blob) => {
    const state = getState()
    const form = new FormData()
    form.append('audio', blob)
    form.append('context', JSON.stringify(buildVoiceContext(state, lang)))
    setStatus('thinking')
    try {
      const res = await fetch('/api/voice', { method: 'POST', body: form })
      if (res.status === 429) { setError('rate'); setStatus('error'); return }
      if (!res.ok) { setError('upstream'); setStatus('error'); return }
      const data = (await res.json()) as { transcript: string; unsure?: string[]; commands: unknown }
      const result = normalizeCommands({ commands: data.commands }, state)
      setProposal({ transcript: data.transcript, unsure: data.unsure ?? [], ...result })
      setStatus('confirming')
    } catch {
      setError(navigator.onLine ? 'generic' : 'offline')
      setStatus('error')
    }
  }, [getState, lang])

  const start = useCallback(async () => {
    if (status !== 'idle' && status !== 'error') return
    if (!navigator.onLine) { setError('offline'); setStatus('error'); return }
    setError(null)
    cancelled.current = false
    let stream: MediaStream | null = null
    try {
      stream = await navigator.mediaDevices.getUserMedia({ audio: true })
      // `cancel()` may have already run while permission was pending (mic
      // prompts don't block the page, so a release can beat the grant back).
      // Bail here instead of arming the recorder, or a press the user already
      // let go of would silently start a live 15s recording nothing stops.
      if (cancelled.current) { stream.getTracks().forEach((t) => t.stop()); return }
      const mime = pickMime()
      const mr = new MediaRecorder(stream, mime ? { mimeType: mime } : undefined)
      chunks.current = []
      mr.ondataavailable = (e) => { if (e.data.size) chunks.current.push(e.data) }
      mr.onstop = () => {
        const blob = new Blob(chunks.current, { type: mr.mimeType })
        const heldLongEnough = Date.now() - startedAt.current >= MIN_MS
        cleanup()
        if (cancelled.current || !heldLongEnough || blob.size === 0) { setStatus('idle'); return }
        setStatus('uploading')
        void send(blob)
      }
      recorder.current = mr
      startedAt.current = Date.now()
      mr.start()
      setStatus('recording')
      timer.current = window.setTimeout(() => { if (recorder.current?.state === 'recording') recorder.current.stop() }, MAX_MS)
    } catch {
      // Covers both a getUserMedia rejection (stream is still null) and any
      // throw once we have a stream (e.g. the MediaRecorder constructor) —
      // either way the mic must not stay open with nothing left to stop it.
      cleanup()
      stream?.getTracks().forEach((t) => t.stop())
      setError('mic'); setStatus('error')
    }
  }, [cleanup, send, status])

  const stop = useCallback(() => {
    if (recorder.current?.state === 'recording') recorder.current.stop()
  }, [])

  const cancel = useCallback(() => {
    cancelled.current = true
    stop()
    setStatus('idle')
  }, [stop])

  const dismiss = useCallback(() => { setProposal(null); setError(null); setStatus('idle') }, [])

  return { status, error, proposal, start, stop, cancel, dismiss }
}
