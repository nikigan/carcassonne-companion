# Voice mic button fails on LAN HTTP with a bare ⚠️

## Symptom
Testing on an iPhone at `http://192.168.0.113:5173` (`npm run dev:lan`), the
FAB mic button showed a warning triangle on tap and **no mic permission
prompt** ever appeared.

## Root cause
`navigator.mediaDevices` is exposed only in a secure context (https,
localhost, 127.0.0.1, *.localhost, file://). A private LAN IP is not one, so
the property is `undefined` in iOS Safari on that origin.

1. `src/useVoice.ts:121` — `navigator.mediaDevices.getUserMedia(...)` threw
   `TypeError`, before any permission was requested.
2. `src/useVoice.ts:149` — the bare `catch {` swallowed it, set `error='mic'`.
3. `src/components/VoiceButton.tsx:169` — `status==='error'` rendered `⚠️`.

Known at plan time (`docs/superpowers/plans/2026-08-10-voice-assistant.md:172`
says "served over HTTPS or `localhost`") but never reached the shipped docs or
the code.

## Changes
- [x] `src/useVoice.ts` — added `insecure` to `VoiceError`; `start()` now
      checks `window.isSecureContext` / `navigator.mediaDevices?.getUserMedia`
      up front and returns that distinct error instead of mislabelling it
      `mic`.
- [x] `src/useVoice.ts` — `start()` also clears `status` to `'idle'` alongside
      `setError(null)`, so a retry press doesn't leave a stale (or generic)
      message visible for the whole permission round-trip.
- [x] `src/i18n.ts` — `voiceInsecure` string, en + ru.
- [x] `src/components/VoiceButton.tsx` — `insecure` case in `errorLabel`; the
      failure reason now renders as a visible pill above the button
      (`aria-hidden`, `pointer-events-none`), since `title` never shows on
      touch. Not shown for the offline case by design.
- [x] `docs/voice.md` — secure-context section with the ngrok tunnel recipe
      for testing on a real phone; note on the visible error pill.
- [x] `vite.config.ts` — `server.allowedHosts: ['.ngrok-free.app']`. Vite
      rejects unrecognised `Host` headers (anti-DNS-rebinding), so a tunnel is
      blocked without it. Leading dot, not a pinned subdomain: free ngrok
      rotates the subdomain on every restart.
- [x] `PAPERCUTS.md` — logged the `dev:lan`-can't-do-voice friction.

## Follow-on: 502 {"error":"stt failed"} on the first live call
- [x] Instrumented both catches (they were bare `catch {}`, discarding the
      upstream message). Log line gave: `AiError: 5006: Error: required
      properties at '/audio' are 'body,contentType'`.
- [x] Root cause: `audio.body` must be a **ReadableStream**. The binding types
      it `body: object`, so `await audio.arrayBuffer()` type-checks and fails
      schema validation at runtime — reported as the property being *missing*
      rather than mistyped. Both providers now pass `audio.stream()`.
- [x] Ruled out with docs: `language: 'ru'` (Nova-3 supports it), `audio/mp4`
      (Deepgram lists M4A/AAC), timeout (502 not 504 ⇒ signal not aborted).
- [x] **Closed:** keyterm removed from the Nova-3 call. Live `AiError: 8007:
      The selected Nova-3 model does not support keyterm prompting` for
      `language: ru`; `keywords` is Nova-2-and-earlier only; and
      `keyterm?: string` can't express a list anyway (Deepgram repeats the
      param; a space means one multi-word phrase). Nova-3 therefore gets no
      vocabulary biasing at all.
- [x] **Decided: `VOICE_STT` → `whisper`, LLM → `@cf/openai/gpt-oss-20b`**
      with `reasoning_effort: 'low'`. Qwen3 took 9701ms vs a 10000ms timeout.
      The swap forced a real fix: gpt-oss is OpenAI-compatible, so
      `json_schema` is an envelope `{ name, schema }`, not the bare schema
      the legacy Workers AI JSON mode took — verified by reverting and
      watching `tsc` fail with TS2769.
- [x] **Answered: Cloudflare's binding DOES accept an array for `keyterm`**
      despite typing it `string` — the live failure was 8007 (Deepgram's
      keyterm refusal) and not 5006 (CF schema validation), so the array
      reached Deepgram intact. Only `language=ru` refuses it.
- [x] **Fixed: model emitted `count: 4` instead of `tiles: 4`.** The flat
      schema makes every kind's fields legal on every command, so the
      field-to-kind mapping is now stated in the prompt, generated from the
      same activeKinds/activeFields the schema uses.
- [ ] Superseded decision note (kept for history): flip `VOICE_STT` to Whisper? Whisper
      still gets the vocabulary via `initial_prompt`; Nova-3 no longer gets
      any. Against: Nova-3 keeps `numerals`, `smart_format`, and the per-word
      confidence that drives the confirm card's underlining. Unmeasured —
      the bench has no clips.
- [ ] **Open:** iOS `audio/mp4` path still unexercised — the first live calls
      came from a browser sending `audio/webm;codecs=opus`.
- [ ] **Open:** Qwen3 `<think>` leakage past `response_format`.

## Verification
- [x] `npm run build` clean
- [x] `npm run test:run` green
- [ ] Manual pass on the iPhone over an HTTPS tunnel (user)
