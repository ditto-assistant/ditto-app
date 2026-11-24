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

const loadedImages = new Map<string, Promise<HTMLImageElement | null>>()

function loadSpriteImage(src: string): Promise<HTMLImageElement | null> {
  if (typeof Image === "undefined") return Promise.resolve(null)
  const existing = loadedImages.get(src)
  if (existing) return existing
  const promise = new Promise<HTMLImageElement | null>((resolve) => {
    const img = new Image()
    img.onload = () => resolve(img)
    img.onerror = () => resolve(null)
    img.src = src
  })
  loadedImages.set(src, promise)
  return promise
}

function drawFrame(
  ctx: CanvasRenderingContext2D | null,
  img: HTMLImageElement | null,
  sheet: SpriteSheetSpec,
  index: number
) {
  if (!ctx || !img || !img.complete || img.naturalWidth === 0) return
  const clamped = Math.max(0, Math.min(sheet.frames - 1, index | 0))
  const sx = (clamped % sheet.cols) * sheet.size
  const sy = Math.floor(clamped / sheet.cols) * sheet.size
  ctx.clearRect(0, 0, sheet.size, sheet.size)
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

  let idleImg: HTMLImageElement | null = null
  let recallImg: HTMLImageElement | null = null
  let idleElapsedMs = 0
  let recallRaf = 0
  let settleTimer: ReturnType<typeof setTimeout> | undefined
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

  const startRecall = () => {
    if (disposed) return
    if (recallRaf) cancelAnimationFrame(recallRaf)
    if (settleTimer !== undefined) clearTimeout(settleTimer)

    setLit(true)
    const ctx = safeCtx(recallCanvas)
    if (reducedMotion()) {
      drawFrame(ctx, recallImg, RECALL_SHEET, RECALL_SHEET.frames - 1)
      if (props.hold) setHeld(true)
      settleTimer = setTimeout(() => setLit(false), 600)
      return
    }

    const t0 = performance.now()
    const step = (now: number) => {
      if (disposed) return
      const frame = Math.floor(((now - t0) / 1000) * RECALL_SHEET.fps)
      if (frame >= RECALL_SHEET.frames - 1) {
        drawFrame(ctx, recallImg, RECALL_SHEET, RECALL_SHEET.frames - 1)
        recallRaf = 0
        settleTimer = setTimeout(() => {
          if (disposed) return
          if (props.hold) setHeld(true)
          setLit(false)
        }, 240)
        return
      }
      drawFrame(ctx, recallImg, RECALL_SHEET, frame)
      recallRaf = requestAnimationFrame(step)
    }
    recallRaf = requestAnimationFrame(step)
  }

  createEffect(
    () => true,
    () => {
      void loadSpriteImage(IDLE_SHEET.src).then((img) => {
        if (disposed || !img) return
        idleImg = img
        drawFrame(safeCtx(idleCanvas), idleImg, IDLE_SHEET, 0)
        setIdleLoaded(true)
      })
      void loadSpriteImage(RECALL_SHEET.src).then((img) => {
        if (disposed || !img) return
        recallImg = img
        if (props.pulse) {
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
      })
    }
  )

  createEffect(
    () => [idleLoaded(), !!props.loopIdle, !!props.paused] as const,
    ([loaded, loopIdle, paused]) => {
      if (!loaded || !loopIdle || paused || reducedMotion() || !idleImg) return
      const ctx = safeCtx(idleCanvas)
      if (!ctx) return
      let raf = 0
      const baseMs = idleElapsedMs
      const t0 = performance.now()
      const step = (now: number) => {
        if (disposed) return
        idleElapsedMs = baseMs + (now - t0)
        const frame =
          Math.floor((idleElapsedMs / 1000) * IDLE_SHEET.fps) %
          IDLE_SHEET.frames
        drawFrame(ctx, idleImg, IDLE_SHEET, frame)
        raf = requestAnimationFrame(step)
      }
      raf = requestAnimationFrame(step)
      return () => {
        if (raf) cancelAnimationFrame(raf)
      }
    }
  )

  createEffect(
    () => props.pulse,
    (pulse) => {
      if (!pulse) return
      if (recallImg) startRecall()
    }
  )

  onCleanup(() => {
    disposed = true
    if (recallRaf) cancelAnimationFrame(recallRaf)
    if (settleTimer !== undefined) clearTimeout(settleTimer)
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
