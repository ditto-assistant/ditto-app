import { createEffect, createMemo, createSignal, Show } from "solid-js"
import { useT } from "@/i18n"

export interface DocumentToolbarScrollbarProps {
  target: HTMLElement
  controlsId: string
}

/** An always-visible desktop scrollbar, independent of OS overlay-scrollbar settings. */
export default function DocumentToolbarScrollbar(
  props: DocumentToolbarScrollbarProps
) {
  const t = useT()
  const [track, setTrack] = createSignal<HTMLDivElement>()
  const [trackWidth, setTrackWidth] = createSignal(0)
  const [viewportWidth, setViewportWidth] = createSignal(0)
  const [contentWidth, setContentWidth] = createSignal(0)
  const [offset, setOffset] = createSignal(0)
  const [dragging, setDragging] = createSignal(false)
  const maxOffset = createMemo(() =>
    Math.max(0, contentWidth() - viewportWidth())
  )
  const thumbWidth = createMemo(() =>
    Math.min(
      trackWidth(),
      Math.max(32, (trackWidth() * viewportWidth()) / (contentWidth() || 1))
    )
  )
  const thumbTravel = createMemo(() => Math.max(0, trackWidth() - thumbWidth()))
  const thumbOffset = createMemo(() =>
    maxOffset() > 0 ? (offset() / maxOffset()) * thumbTravel() : 0
  )
  let dragPointer: number | undefined
  let grabOffset = 0

  createEffect(
    () => props.target,
    (target) => {
      let frame = 0
      const measure = () => {
        frame = 0
        setViewportWidth(target.clientWidth)
        setContentWidth(target.scrollWidth)
        setOffset(
          Math.max(
            0,
            Math.min(target.scrollLeft, target.scrollWidth - target.clientWidth)
          )
        )
      }
      const scheduleMeasure = () => {
        if (!frame) frame = requestAnimationFrame(measure)
      }
      const observer =
        typeof ResizeObserver === "undefined"
          ? undefined
          : new ResizeObserver(scheduleMeasure)
      const observedChildren = new Set<Element>()
      const observeChildren = () => {
        for (const child of observedChildren) {
          if (child.parentElement !== target) {
            observer?.unobserve(child)
            observedChildren.delete(child)
          }
        }
        for (const child of target.children) {
          if (!observedChildren.has(child)) {
            observer?.observe(child)
            observedChildren.add(child)
          }
        }
        scheduleMeasure()
      }
      observer?.observe(target)
      observeChildren()
      // Conditional table controls can add/remove groups without resizing the viewport.
      const mutations = new MutationObserver(observeChildren)
      mutations.observe(target, { childList: true })
      target.addEventListener("scroll", scheduleMeasure, { passive: true })
      if (!observer) window.addEventListener("resize", scheduleMeasure)
      measure()
      return () => {
        cancelAnimationFrame(frame)
        observer?.disconnect()
        mutations.disconnect()
        target.removeEventListener("scroll", scheduleMeasure)
        if (!observer) window.removeEventListener("resize", scheduleMeasure)
      }
    }
  )

  createEffect(track, (element) => {
    if (!element) return
    const measure = () => setTrackWidth(element.clientWidth)
    const observer =
      typeof ResizeObserver === "undefined"
        ? undefined
        : new ResizeObserver(measure)
    observer?.observe(element)
    if (!observer) window.addEventListener("resize", measure)
    measure()
    return () => {
      observer?.disconnect()
      if (!observer) window.removeEventListener("resize", measure)
    }
  })

  function scrollTo(nextOffset: number): void {
    const bounded = Math.max(0, Math.min(maxOffset(), nextOffset))
    props.target.scrollLeft = bounded
    setOffset(bounded)
  }

  function scrollFromPointer(event: PointerEvent): void {
    const element = track()
    if (!element || thumbTravel() <= 0) return
    const nextThumbOffset =
      event.clientX - element.getBoundingClientRect().left - grabOffset
    scrollTo((nextThumbOffset / thumbTravel()) * maxOffset())
  }

  function handlePointerDown(event: PointerEvent): void {
    if (event.button !== 0 || dragPointer !== undefined) return
    const element = track()
    if (!element) return
    // Keep the editor's current selection while moving only the toolbar viewport.
    event.preventDefault()
    const isThumb =
      event.target instanceof Element &&
      !!event.target.closest(".v2-doc-toolbar-scrollbar-thumb")
    grabOffset = isThumb
      ? event.clientX - element.getBoundingClientRect().left - thumbOffset()
      : thumbWidth() / 2
    dragPointer = event.pointerId
    element.setPointerCapture(event.pointerId)
    setDragging(true)
    if (!isThumb) scrollFromPointer(event)
  }

  function handlePointerMove(event: PointerEvent): void {
    if (event.pointerId !== dragPointer) return
    event.preventDefault()
    scrollFromPointer(event)
  }

  function finishDrag(event: PointerEvent): void {
    if (event.pointerId !== dragPointer) return
    dragPointer = undefined
    setDragging(false)
    const element = track()
    if (element?.hasPointerCapture(event.pointerId)) {
      element.releasePointerCapture(event.pointerId)
    }
  }

  function handleKeyDown(event: KeyboardEvent): void {
    const page = Math.max(80, viewportWidth() * 0.8)
    let next: number
    switch (event.key) {
      case "ArrowLeft":
        next = offset() - 48
        break
      case "ArrowRight":
        next = offset() + 48
        break
      case "PageUp":
        next = offset() - page
        break
      case "PageDown":
        next = offset() + page
        break
      case "Home":
        next = 0
        break
      case "End":
        next = Math.max(0, props.target.scrollWidth - props.target.clientWidth)
        break
      default:
        return
    }
    event.preventDefault()
    event.stopPropagation()
    scrollTo(next)
  }

  return (
    <Show when={maxOffset() > 1}>
      <div
        ref={setTrack}
        class={["v2-doc-toolbar-scrollbar", { "is-dragging": dragging() }]}
        role="scrollbar"
        tabindex={0}
        aria-label={t("Scroll formatting tools")}
        aria-orientation="horizontal"
        aria-controls={props.controlsId}
        aria-valuemin={0}
        aria-valuemax={Math.round(maxOffset())}
        aria-valuenow={Math.round(offset())}
        onPointerDown={handlePointerDown}
        onPointerMove={handlePointerMove}
        onPointerUp={finishDrag}
        onPointerCancel={finishDrag}
        onLostPointerCapture={finishDrag}
        onKeyDown={handleKeyDown}
      >
        <div
          class="v2-doc-toolbar-scrollbar-thumb"
          aria-hidden="true"
          style={{
            width: `${thumbWidth()}px`,
            transform: `translateX(${thumbOffset()}px)`,
          }}
        />
      </div>
    </Show>
  )
}
