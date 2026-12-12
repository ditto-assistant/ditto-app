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
      // Decode the 2640×2112 sprite sheet off the main thread so the first
      // drawImage() when switching or creating an agent does not stall the UI.
      if (typeof createImageBitmap === "function") {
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

/**
 * Warms the Memory Orb sprite sheets so switching agents in the sidebar draws
 * frame 0 synchronously on mount without waiting on an image decode or microtask.
 */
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
  let idleCanvas: HTMLCanvasElement | undefined
  let recallCanvas: HTMLCanvasElement | undefined
  const [lit, setLit] = createSignal(false)
  const [held, setHeld] = createSignal(false)
  const [idleLoaded, setIdleLoaded] = createSignal(false)

  let idleImg: SpriteSource | null = null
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
      const applyIdle = (img: SpriteSource) => {
        if (disposed) return
        idleImg = img
        drawFrame(safeCtx(idleCanvas), idleImg, IDLE_SHEET, 0)
        setIdleLoaded(true)
      }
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

      const cachedIdle = resolvedImages.get(IDLE_SHEET.src)
      if (cachedIdle) {
        applyIdle(cachedIdle)
      } else {
        void loadSpriteImage(IDLE_SHEET.src).then((img) => {
          if (img) applyIdle(img)
        })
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
    () => [idleLoaded(), !!props.loopIdle, !!props.paused] as const,
    ([loaded, loopIdle, paused]) => {
      if (!loaded || !loopIdle || paused || reducedMotion() || !idleImg) return
      const ctx = safeCtx(idleCanvas)
      if (!ctx) return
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
          drawFrame(ctx, idleImg, IDLE_SHEET, frame)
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
      <canvas
        ref={idleCanvas}
        width={IDLE_SHEET.size}
        height={IDLE_SHEET.size}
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
