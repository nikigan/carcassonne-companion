import { useCallback, useLayoutEffect, useRef } from 'react'

const DURATION = 350
const EASE = 'cubic-bezier(0.2, 0, 0, 1)'

const prefersReducedMotion = () =>
  typeof window !== 'undefined' &&
  window.matchMedia?.('(prefers-reduced-motion: reduce)').matches

/**
 * FLIP for a keyed list: whenever `ids` changes, every registered element that
 * moved slides from where it was to where it now is, and every element seen
 * for the first time fades in from just above its resting place.
 *
 * Shared by the scoreboard's player cards — which reorder on a debounced
 * re-rank — and its score log, which gains a row at the top on every score.
 * Those were the same twenty-odd lines written once for the cards; a second
 * copy in the same file would have been the worse outcome.
 *
 * The first run paints the list as-is. Without that, every row of a restored
 * game would fly in on load.
 */
export function useFlipList(ids: string[]) {
  const els = useRef<Map<string, HTMLElement>>(new Map())
  const prevTops = useRef<Map<string, number>>(new Map())
  const primed = useRef(false)

  // Keyed on the joined ids, not the array: callers build a fresh array every
  // render, which would otherwise re-run this effect on every render.
  const key = ids.join('|')

  useLayoutEffect(() => {
    const nextTops = new Map<string, number>()
    els.current.forEach((el, id) => nextTops.set(id, el.getBoundingClientRect().top))

    // rAF never fires while the document is hidden, and the invert above is only
    // undone from inside a rAF callback — so animating a hidden page can strand a
    // row at opacity 0 (invisible) until a callback that a frozen page may never
    // deliver. There is nothing to animate for someone who isn't looking: skip
    // straight to the bookkeeping and let the next visible change animate.
    const hidden = typeof document !== 'undefined' && document.visibilityState === 'hidden'

    if (primed.current && !hidden && !prefersReducedMotion()) {
      els.current.forEach((el, id) => {
        const next = nextTops.get(id)
        if (next == null) return
        const prev = prevTops.current.get(id)
        if (prev == null) {
          // New to the list: fade in from slightly above rather than pop.
          el.style.transition = 'none'
          el.style.opacity = '0'
          el.style.transform = 'translateY(-8px)'
          requestAnimationFrame(() => {
            el.style.transition = `transform ${DURATION}ms ${EASE}, opacity ${DURATION}ms ${EASE}`
            el.style.opacity = ''
            el.style.transform = ''
          })
          return
        }
        if (prev === next) return
        // Invert: jump back to the old spot with no transition…
        el.style.transition = 'none'
        el.style.transform = `translateY(${prev - next}px)`
        // …then play: animate to the natural position on the next frame.
        requestAnimationFrame(() => {
          el.style.transition = `transform ${DURATION}ms ${EASE}`
          el.style.transform = ''
        })
      })
    }

    primed.current = true
    prevTops.current = nextTops
  }, [key])

  /** Ref callback factory. Returns undefined on purpose — React 19 treats a
   *  value returned from a ref callback as a cleanup function. */
  const register = useCallback(
    (id: string) => (el: HTMLElement | null) => {
      if (el) els.current.set(id, el)
      else els.current.delete(id)
    },
    [],
  )

  return { register }
}
