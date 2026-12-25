import { createSignal, onSettled } from "solid-js"

/** Drag handle on the left edge of the docked side panel. */
export function PanelDivider(props: {
  label: string
  available: number
  resize: (width: number | undefined) => void
}) {
  const max = () => props.available - 380
  const resize = (width: number) =>
    props.resize(Math.round(Math.max(320, Math.min(max(), width))))
  let start = 0
  const [size, setSize] = createSignal(320)
  let handle: HTMLDivElement | undefined
  onSettled(() => {
    if (!handle?.parentElement || typeof ResizeObserver === "undefined") return
    const observer = new ResizeObserver((entries) => {
      if (entries[0]) setSize(Math.round(entries[0].contentRect.width))
    })
    observer.observe(handle.parentElement)
    return () => observer.disconnect()
  })
  return (
    <div
      ref={(el) => {
        handle = el
      }}
      role="separator"
      aria-orientation="vertical"
      aria-label={props.label}
      aria-valuemin={320}
      aria-valuemax={max()}
      aria-valuenow={size()}
      tabindex={0}
      class="details-divider"
      onPointerDown={(event) => {
        if (event.button !== 0) return
        event.currentTarget.setPointerCapture(event.pointerId)
        start = event.clientX + size()
      }}
      onPointerMove={(event) => {
        if (event.currentTarget.hasPointerCapture(event.pointerId))
          resize(start - event.clientX)
      }}
      onDblClick={() => props.resize(undefined)}
      onKeyDown={(event) => {
        if (event.key === "ArrowLeft" || event.key === "ArrowRight") {
          event.preventDefault()
          resize(size() + (event.key === "ArrowLeft" ? 24 : -24))
        }
        if (event.key === "Home") resize(320)
        if (event.key === "End") resize(max())
      }}
    />
  )
}
