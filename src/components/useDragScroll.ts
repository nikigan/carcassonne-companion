import { useCallback, useRef } from 'react'

/**
 * Ref callback that makes a horizontally-overflowing element pannable on
 * desktop: click-and-drag with the mouse to pan, and a vertical mouse wheel
 * scrolls it sideways. Touch is left to the browser's native momentum
 * scrolling (we only hijack `pointerType === 'mouse'`). A small drag threshold
 * preserves clicks on child controls, so a real drag pans while a tap still
 * fires the child's onClick. At the row's extremes a vertical wheel is let
 * through so the page keeps scrolling.
 *
 * Uses a callback ref (not useEffect) so it (re)attaches exactly when the
 * element mounts/unmounts — the target is often conditionally rendered.
 */
export function useDragScroll<T extends HTMLElement>() {
  const cleanup = useRef<(() => void) | null>(null)

  return useCallback((el: T | null) => {
    cleanup.current?.()
    cleanup.current = null
    if (!el) return

    // Vertical wheel → horizontal scroll. Skip predominantly-horizontal
    // gestures (trackpads scroll the row natively) and release at the extremes
    // so the page can still scroll past the row.
    const onWheel = (e: WheelEvent) => {
      if (el.scrollWidth <= el.clientWidth) return
      if (Math.abs(e.deltaY) <= Math.abs(e.deltaX)) return
      const atStart = el.scrollLeft <= 0
      const atEnd = el.scrollLeft + el.clientWidth >= el.scrollWidth - 1
      if ((e.deltaY < 0 && atStart) || (e.deltaY > 0 && atEnd)) return
      el.scrollLeft += e.deltaY
      e.preventDefault()
    }

    let dragging = false
    let moved = false
    let startX = 0
    let startScroll = 0

    const onPointerDown = (e: PointerEvent) => {
      if (e.pointerType !== 'mouse' || e.button !== 0) return
      if (el.scrollWidth <= el.clientWidth) return
      dragging = true
      moved = false
      startX = e.clientX
      startScroll = el.scrollLeft
    }
    const onPointerMove = (e: PointerEvent) => {
      if (!dragging) return
      const dx = e.clientX - startX
      if (!moved && Math.abs(dx) > 5) {
        moved = true
        // Best-effort: keeps panning when the cursor leaves the row mid-drag.
        try { el.setPointerCapture(e.pointerId) } catch { /* ignore */ }
        el.style.cursor = 'grabbing'
      }
      if (moved) {
        el.scrollLeft = startScroll - dx
        e.preventDefault()
      }
    }
    const endDrag = (e: PointerEvent) => {
      if (!dragging) return
      dragging = false
      el.style.cursor = ''
      try { if (el.hasPointerCapture(e.pointerId)) el.releasePointerCapture(e.pointerId) } catch { /* ignore */ }
    }
    // Swallow the click that trails a real drag so a chip isn't added; capture
    // phase runs before the child's handler (and React's root listener).
    const onClickCapture = (e: MouseEvent) => {
      if (moved) {
        e.preventDefault()
        e.stopPropagation()
        moved = false
      }
    }

    el.addEventListener('wheel', onWheel, { passive: false })
    el.addEventListener('pointerdown', onPointerDown)
    el.addEventListener('pointermove', onPointerMove)
    el.addEventListener('pointerup', endDrag)
    el.addEventListener('pointercancel', endDrag)
    el.addEventListener('click', onClickCapture, true)

    cleanup.current = () => {
      el.removeEventListener('wheel', onWheel)
      el.removeEventListener('pointerdown', onPointerDown)
      el.removeEventListener('pointermove', onPointerMove)
      el.removeEventListener('pointerup', endDrag)
      el.removeEventListener('pointercancel', endDrag)
      el.removeEventListener('click', onClickCapture, true)
    }
  }, [])
}
