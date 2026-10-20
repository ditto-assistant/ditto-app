import { createEffect, createSignal, on, onCleanup, Show } from "solid-js"
import {
  drawImageEdit,
  type ImageCrop,
  type ImageEditRecipe,
} from "@/lib/studioImageEdits"

export default function V2StudioImageCanvas(props: {
  blob: Blob
  recipe: ImageEditRecipe
  cropping: boolean
  viewPosition?: { x: number; y: number }
  title: string
  onCrop: (crop: ImageCrop, complete: boolean) => void
  onReady: (ready: boolean) => void
  onDimensions?: (width: number, height: number) => void
}) {
  const canvasRef = { current: null as HTMLCanvasElement | null }
  let bitmap: ImageBitmap | null = null
  let epoch = 0
  let dragStart: { x: number; y: number } | null = null
  const [ready, setReady] = createSignal(false)
  const point = (event: PointerEvent) => {
    const rect = canvasRef.current!.getBoundingClientRect()
    return {
      x: Math.max(0, Math.min(1, (event.clientX - rect.left) / rect.width)),
      y: Math.max(0, Math.min(1, (event.clientY - rect.top) / rect.height)),
    }
  }
  const drag = (event: PointerEvent, complete: boolean) => {
    if (!dragStart) return
    const end = point(event)
    const x = Math.min(dragStart.x, end.x)
    const y = Math.min(dragStart.y, end.y)
    const width = Math.abs(end.x - dragStart.x)
    const height = Math.abs(end.y - dragStart.y)
    if (width > 0.01 && height > 0.01)
      props.onCrop({ x, y, width, height }, complete)
    if (complete) dragStart = null
  }

  createEffect(
    on(
      () => props.blob,
      async (blob) => {
        const nextEpoch = ++epoch
        bitmap?.close()
        bitmap = null
        setReady(false)
        props.onReady(false)
        try {
          const next = await createImageBitmap(blob)
          if (nextEpoch !== epoch) {
            next.close()
            return
          }
          bitmap = next
          props.onDimensions?.(next.width, next.height)
          setReady(true)
          props.onReady(true)
        } catch {
          if (nextEpoch === epoch) props.onReady(false)
        }
      }
    )
  )
  createEffect(() => {
    const recipe = props.recipe
    if (ready() && bitmap && canvasRef.current)
      drawImageEdit(bitmap, recipe, canvasRef.current, 1800)
  })
  onCleanup(() => {
    epoch++
    bitmap?.close()
  })

  return (
    <div class="v2-studio-image-canvas-wrap">
      <canvas
        ref={(element) => {
          canvasRef.current = element
        }}
        role="img"
        aria-label={props.title}
        classList={{ "is-cropping": props.cropping }}
        style={{
          "object-position": `${props.viewPosition?.x ?? 50}% ${props.viewPosition?.y ?? 50}%`,
        }}
        onPointerDown={(event) => {
          if (!props.cropping || !ready()) return
          dragStart = point(event)
          event.currentTarget.setPointerCapture(event.pointerId)
        }}
        onPointerMove={(event) => drag(event, false)}
        onPointerUp={(event) => drag(event, true)}
        onPointerCancel={() => {
          dragStart = null
        }}
      />
      <Show when={props.cropping && ready()}>
        <div
          class="v2-studio-image-crop-outline"
          style={{
            left: `${props.recipe.crop.x * 100}%`,
            top: `${props.recipe.crop.y * 100}%`,
            width: `${props.recipe.crop.width * 100}%`,
            height: `${props.recipe.crop.height * 100}%`,
          }}
          aria-hidden="true"
        />
      </Show>
    </div>
  )
}
