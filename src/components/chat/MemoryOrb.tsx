import { createEffect, createSignal, onCleanup } from "solid-js"
import "./MemoryOrb.css"

interface SpriteSheetSpec {
  src: string
  frames: number
  cols: number
  size: number
  fps: number
}

const IDLE_SHEET: SpriteSheetSpec = {
  src: "/assets/pixel/orb_idle_sheet.jpg",
  frames: 78,
  cols: 10,
  size: 264,
  fps: 30,
}

const idleRows = Math.ceil(IDLE_SHEET.frames / IDLE_SHEET.cols)

const RECALL_SHEET: SpriteSheetSpec = {
  src: "/assets/pixel/orb_recall_sheet.jpg",
  frames: 102,
  cols: 12,
  size: 264,
  fps: 30,
}

type SpriteSource = HTMLImageElement | ImageBitmap

const loadedImages = new Map<string, Promise<SpriteSource | null>>()
const resolvedImages = new Map<string, SpriteSource>()

function loadSpriteImage(src: string): Promise<SpriteSource | null> {
  if (typeof Image === "undefined") return Promise.resolve(null)
  const existing = loadedImages.get(src)
  if (existing) return existing
  const promise = new Promise<SpriteSource | null>((resolve) => {
    const img = new Image()
    img.onload = () => {
      const finish = (source: SpriteSource) => {
        resolvedImages.set(src, source)
        resolve(source)
      }
      // Only the recall overlay uses a canvas. The idle background can share
      // the browser's decoded image without retaining a second large bitmap.
      if (src === RECALL_SHEET.src && typeof createImageBitmap === "function") {
        void createImageBitmap(img).then(
          (bitmap) => finish(bitmap),
          () => finish(img)
        )
        return
      }
      if (typeof img.decode === "function") {
        void img.decode().then(
          () => finish(img),
          () => finish(img)
        )
        return
      }
      finish(img)
    }
    img.onerror = () => resolve(null)
    img.src = src
  })
  loadedImages.set(src, promise)
  return promise
}

/** Warm both sheets before the sidebar needs them. */
export function preloadMemoryOrbSprites(): void {
  if (typeof window === "undefined" || typeof Image === "undefined") return
  void loadSpriteImage(IDLE_SHEET.src)
  void loadSpriteImage(RECALL_SHEET.src)
}

function isSpriteReady(source: SpriteSource | null): source is SpriteSource {
  if (!source) return false
  if (typeof ImageBitmap !== "undefined" && source instanceof ImageBitmap) {
    return source.width > 0 && source.height > 0
  }
  const img = source as HTMLImageElement
  return img.complete && img.naturalWidth > 0
}

function drawFrame(
  ctx: CanvasRenderingContext2D | null,
  img: SpriteSource | null,
  sheet: SpriteSheetSpec,
  index: number
) {
  if (!ctx || !isSpriteReady(img)) return
  const clamped = Math.max(0, Math.min(sheet.frames - 1, index | 0))
  const sx = (clamped % sheet.cols) * sheet.size
  const sy = Math.floor(clamped / sheet.cols) * sheet.size
  // Both sprite sheets are opaque JPEGs, so drawImage covers every pixel.
  ctx.drawImage(
    img,
    sx,
    sy,
    sheet.size,
    sheet.size,
    0,
    0,
    sheet.size,
    sheet.size
  )
}

export interface MemoryOrbProps {
  size?: number
  /** Loop the ambient idle constellation continuously (e.g. header/rail orb). */
  loopIdle?: boolean
  /** Incrementing pulse counter or boolean to trigger the recall animation. */
  pulse?: number | boolean
  /** Keep the lit recall frame settled after playback (inline memory cards). */
  hold?: boolean
  /** Pause the continuous idle loop (e.g. while scrolled off-screen). */
  paused?: boolean
  /** Optional test id override (defaults to "memory-orb"). */
  testId?: string
  class?: string
}

/**
 * Animated Memory Orb from the Ditto chat redesign — renders the idle
 * constellation sprite sheet and overlays the bright recall pulse when
 * memories are remembered or saved.
 */
export function MemoryOrb(props: MemoryOrbProps) {
  let idleLayer: HTMLSpanElement | undefined
  let recallCanvas: HTMLCanvasElement | undefined
  const [lit, setLit] = createSignal(false)
  const [held, setHeld] = createSignal(false)

  let recallImg: SpriteSource | null = null
  let idleElapsedMs = 0
  let recallRaf = 0
  let settleTimer: ReturnType<typeof setTimeout> | undefined
  let isPaused = false
  let pendingRecall = false
  let disposed = false

  const reducedMotion = () =>
    typeof window !== "undefined" &&
    window.matchMedia?.("(prefers-reduced-motion: reduce)").matches

  const safeCtx = (
    canvas: HTMLCanvasElement | undefined
  ): CanvasRenderingContext2D | null => {
    try {
      return canvas?.getContext?.("2d") ?? null
    } catch {
      return null
    }
  }

  const cancelRecall = () => {
    if (recallRaf) {
      cancelAnimationFrame(recallRaf)
      recallRaf = 0
    }
    if (settleTimer !== undefined) {
      clearTimeout(settleTimer)
      settleTimer = undefined
    }
  }

  const startRecall = () => {
    if (disposed) return
    cancelRecall()
    if (isPaused) {
      pendingRecall = true
      setLit(false)
      return
    }
    pendingRecall = false

    setLit(true)
    const ctx = safeCtx(recallCanvas)
    if (reducedMotion()) {
      drawFrame(ctx, recallImg, RECALL_SHEET, RECALL_SHEET.frames - 1)
      if (props.hold) setHeld(true)
      settleTimer = setTimeout(() => {
        settleTimer = undefined
        if (disposed) return
        setLit(false)
      }, 600)
      return
    }

    const t0 = performance.now()
    let lastFrame = -1
    const step = (now: number) => {
      if (disposed || isPaused) {
        recallRaf = 0
        return
      }
      const frame = Math.floor(((now - t0) / 1000) * RECALL_SHEET.fps)
      if (frame >= RECALL_SHEET.frames - 1) {
        if (lastFrame !== RECALL_SHEET.frames - 1) {
          drawFrame(ctx, recallImg, RECALL_SHEET, RECALL_SHEET.frames - 1)
        }
        recallRaf = 0
        settleTimer = setTimeout(() => {
          settleTimer = undefined
          if (disposed) return
          if (props.hold) setHeld(true)
          setLit(false)
        }, 240)
        return
      }
      if (frame !== lastFrame) {
        lastFrame = frame
        drawFrame(ctx, recallImg, RECALL_SHEET, frame)
      }
      recallRaf = requestAnimationFrame(step)
    }
    recallRaf = requestAnimationFrame(step)
  }

  createEffect(
    () => !!props.paused,
    (paused) => {
      isPaused = paused
      if (paused) {
        if (recallRaf || settleTimer !== undefined) {
          cancelRecall()
          setLit(false)
          if (props.hold) {
            drawFrame(
              safeCtx(recallCanvas),
              recallImg,
              RECALL_SHEET,
              RECALL_SHEET.frames - 1
            )
            setHeld(true)
          } else {
            pendingRecall = true
          }
        }
        return
      }
      if (pendingRecall && recallImg) {
        startRecall()
      }
    }
  )

  createEffect(
    () => props.pulse,
    (pulse) => {
      if (!pulse) return
      if (isPaused) {
        pendingRecall = true
        return
      }
      if (recallImg) startRecall()
      else pendingRecall = true
    }
  )

  createEffect(
    () => true,
    () => {
      const applyRecall = (img: SpriteSource) => {
        if (disposed) return
        recallImg = img
        if (pendingRecall) {
          startRecall()
        } else if (props.hold) {
          drawFrame(
            safeCtx(recallCanvas),
            recallImg,
            RECALL_SHEET,
            RECALL_SHEET.frames - 1
          )
          setHeld(true)
        }
      }

      const cachedRecall = resolvedImages.get(RECALL_SHEET.src)
      if (cachedRecall) {
        applyRecall(cachedRecall)
      } else {
        void loadSpriteImage(RECALL_SHEET.src).then((img) => {
          if (img) applyRecall(img)
        })
      }
    }
  )

  createEffect(
    () => [!!props.loopIdle, !!props.paused] as const,
    ([loopIdle, paused]) => {
      const layer = idleLayer
      if (!loopIdle || paused || reducedMotion() || !layer) return
      let raf = 0
      let lastFrame = 0
      const baseMs = idleElapsedMs
      const t0 = performance.now()
      const step = (now: number) => {
        if (disposed) return
        idleElapsedMs = baseMs + (now - t0)
        const frame =
          Math.floor((idleElapsedMs / 1000) * IDLE_SHEET.fps) %
          IDLE_SHEET.frames
        if (frame !== lastFrame) {
          lastFrame = frame
          // Background percentages are relative to the extra space beyond
          // one visible cell. The last column and row align at 100%.
          const x = ((frame % IDLE_SHEET.cols) * 100) / (IDLE_SHEET.cols - 1)
          const y = (Math.floor(frame / IDLE_SHEET.cols) * 100) / (idleRows - 1)
          layer.style.backgroundPosition = `${x}% ${y}%`
        }
        raf = requestAnimationFrame(step)
      }
      raf = requestAnimationFrame(step)
      return () => {
        if (raf) cancelAnimationFrame(raf)
      }
    }
  )

  onCleanup(() => {
    disposed = true
    cancelRecall()
  })

  const motionState = () =>
    props.loopIdle && !props.paused && !reducedMotion() ? "running" : "paused"

  return (
    <span
      class={`ditto-memory-orb ${lit() ? "is-lit" : ""} ${held() ? "is-held" : ""} ${props.class ?? ""}`}
      style={{ "--orb-size": `${props.size ?? 44}px` }}
      aria-hidden="true"
      data-testid={props.testId ?? "memory-orb"}
      data-motion={motionState()}
    >
      {/* A synchronous drawImage on each new canvas stalls agent switches. */}
      <span
        ref={idleLayer}
        class="ditto-memory-orb-idle"
        style={{
          "background-image": `url(${IDLE_SHEET.src})`,
          "background-size": `${IDLE_SHEET.cols * 100}% ${idleRows * 100}%`,
          "background-repeat": "no-repeat",
        }}
      />
      <canvas
        ref={recallCanvas}
        class="ditto-memory-orb-rec"
        width={RECALL_SHEET.size}
        height={RECALL_SHEET.size}
      />
    </span>
  )
}
