import { useCallback, useEffect, useRef, useState } from 'react'
import type { GameState } from './types'
import type { Lang } from './lang'
import { buildVoiceContext } from './voice/context'
import { normalizeCommands, type NormalizeResult } from './voice/normalize'

export type VoiceStatus = 'idle' | 'recording' | 'uploading' | 'thinking' | 'confirming' | 'error'
export type VoiceError = 'mic' | 'insecure' | 'offline' | 'rate' | 'unauthorized' | 'locked' | 'upstream' | 'generic'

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
export function useVoice({ getState, lang, credential }: {
  getState: () => GameState
  lang: Lang
  credential: () => { code: string; token: string } | null
}) {
  const [status, setStatus] = useState<VoiceStatus>('idle')
  const [error, setError] = useState<VoiceError | null>(null)
  const [proposal, setProposal] = useState<VoiceProposal | null>(null)

  const recorder = useRef<MediaRecorder | null>(null)
  const chunks = useRef<Blob[]>([])
  const startedAt = useRef(0)
  const cancelled = useRef(false)
  /** Set by stop() the instant it's called, independent of recorder state —
   *  the persistent signal that survives a stop() that arrived before the
   *  recorder existed (mic permission still pending). Reset at the top of
   *  every start(). */
  const stopRequested = useRef(false)
  /** Synchronous re-entrancy lock over the getUserMedia/MediaRecorder setup
   *  window. `status` can't do this job alone: it stays 'idle' for the whole
   *  pending-permission stretch (nothing sets 'recording' until after the
   *  await), so two overlapping start() calls in that window would both read
   *  the same stale 'idle' and both proceed. */
  const starting = useRef(false)
  const timer = useRef<number | null>(null)
  /** Bumped on every start()/cancel()/dismiss()/unmount. send() captures this
   *  at dispatch and only applies its result if it still matches — the thing
   *  that makes a late or out-of-order /api/voice response provably inert,
   *  whether or not the abort below actually wins the race in time. */
  const generation = useRef(0)
  const controller = useRef<AbortController | null>(null)
  /** Always the latest getState, even mid-recording. send() runs from an
   *  onstop handler closed over whatever getState the start() call that
   *  created it captured, which can be seconds stale (a room sync, a
   *  clubmate scoring) by the time the transcript comes back. Player refs
   *  are positional (p1…pN), so stale state here can resolve a command onto
   *  the wrong player. */
  const getStateRef = useRef(getState)
  getStateRef.current = getState
  /** Mirrored for the same reason as getState above: `send` runs from an
   *  onstop handler closed over an older render, and a token rotated in the
   *  meantime is a guaranteed 401. */
  const credentialRef = useRef(credential)
  credentialRef.current = credential

  const cleanup = useCallback(() => {
    if (timer.current !== null) { clearTimeout(timer.current); timer.current = null }
    recorder.current?.stream.getTracks().forEach((t) => t.stop())
    recorder.current = null
    chunks.current = []
  }, [])

  const send = useCallback(async (blob: Blob) => {
    const gen = generation.current
    const state = getStateRef.current()
    // No credential means no club, or a club without voice. The button is
    // hidden in that case, so this is the belt to that braces — and it fails
    // without spending a request.
    const cred = credentialRef.current()
    if (!cred) { setError('unauthorized'); setStatus('error'); return }
    const form = new FormData()
    form.append('audio', blob)
    form.append('context', JSON.stringify(buildVoiceContext(state, lang)))
    const ac = new AbortController()
    controller.current = ac
    setStatus('thinking')
    try {
      // The club code rides in the query and the token in a header, matching
      // what the Worker checks before it buffers the body — so an unauthorized
      // clip is refused rather than uploaded. No Content-Type: FormData sets
      // its own multipart boundary.
      const res = await fetch(`/api/voice?club=${encodeURIComponent(cred.code)}`, {
        method: 'POST',
        headers: { Authorization: `Bearer ${cred.token}` },
        body: form,
        signal: ac.signal,
      })
      // A newer session (start/cancel/dismiss/unmount) may have moved on
      // while this was in flight — an abort that lost the race, or a request
      // that was never aborted because it had already left, must not
      // resurrect a dismissed proposal or clobber a fresher one.
      if (gen !== generation.current) return
      if (res.status === 429) { setError('rate'); setStatus('error'); return }
      if (res.status === 401) { setError('unauthorized'); setStatus('error'); return }
      if (res.status === 403) { setError('locked'); setStatus('error'); return }
      if (!res.ok) { setError('upstream'); setStatus('error'); return }
      const data = (await res.json()) as { transcript: string; unsure?: string[]; commands: unknown }
      if (gen !== generation.current) return
      const result = normalizeCommands({ commands: data.commands }, state)
      setProposal({ transcript: data.transcript, unsure: data.unsure ?? [], ...result })
      setStatus('confirming')
    } catch {
      if (gen !== generation.current) return
      setError(navigator.onLine ? 'generic' : 'offline')
      setStatus('error')
    }
  }, [lang])

  const start = useCallback(async () => {
    if (status !== 'idle' && status !== 'error') return
    if (starting.current) return
    starting.current = true
    // A new attempt supersedes whatever the previous one left in flight, even
    // if this attempt itself goes on to fail below.
    generation.current++
    try {
      if (!navigator.onLine) { setError('offline'); setStatus('error'); return }
      // `navigator.mediaDevices` exists ONLY in a secure context — https,
      // localhost, 127.0.0.1, *.localhost or file://. A LAN IP is NOT one, so
      // a phone pointed at `npm run dev:lan` (http://192.168.x.x:5173) has no
      // mic API at all and the getUserMedia below would throw a bare
      // TypeError. Caught by the generic handler that would report 'mic',
      // which is actively wrong advice: it sends the player to un-block a
      // permission the browser never asked for, because it never got as far
      // as asking. Name the real cause instead.
      if (!window.isSecureContext || !navigator.mediaDevices?.getUserMedia) {
        setError('insecure'); setStatus('error'); return
      }
      // Clear the previous failure NOW, not on success: the button renders a
      // visible message for as long as status is 'error', and a retry press
      // that left it set would flash the stale message (or, with error
      // already null, fall through to the generic one) for the whole
      // permission round-trip.
      setError(null)
      setStatus('idle')
      cancelled.current = false
      stopRequested.current = false
      let stream: MediaStream | null = null
      try {
        stream = await navigator.mediaDevices.getUserMedia({ audio: true })
        // cancel() or stop() may have already run while permission was
        // pending — mic prompts don't block the page, so a release can beat
        // the grant back. Bail here instead of arming the recorder: a
        // cancelled press must never leave a live mic behind, and a plain
        // release must never turn into an upload nothing asked for.
        if (cancelled.current || stopRequested.current) {
          stream.getTracks().forEach((t) => t.stop())
          setStatus('idle')
          return
        }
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
    } finally {
      starting.current = false
    }
  }, [cleanup, send, status])

  const stop = useCallback(() => {
    stopRequested.current = true
    if (recorder.current?.state === 'recording') recorder.current.stop()
  }, [])

  const cancel = useCallback(() => {
    cancelled.current = true
    generation.current++
    controller.current?.abort()
    stop()
    setStatus('idle')
  }, [stop])

  const dismiss = useCallback(() => {
    generation.current++
    controller.current?.abort()
    setProposal(null); setError(null); setStatus('idle')
  }, [])

  // Unmount teardown: refs and window.setTimeout don't stop just because the
  // component that created them is gone. Without this, unmounting mid-record
  // or mid-upload leaves the mic live, the 15s auto-stop still armed, and the
  // /api/voice request still running.
  useEffect(() => {
    return () => {
      cancelled.current = true
      generation.current++
      if (timer.current !== null) { clearTimeout(timer.current); timer.current = null }
      recorder.current?.stream.getTracks().forEach((t) => t.stop())
      controller.current?.abort()
    }
  }, [])

  return { status, error, proposal, start, stop, cancel, dismiss }
}
