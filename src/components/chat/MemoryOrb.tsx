import { createEffect, createSignal, onCleanup } from "solid-js"
import { isCalm } from "@/components/pixel3d/calm"
import "./MemoryOrb.css"

interface SpriteSheetSpec {
  src: string
  frames: number
  cols: number
  size: number
  fps: number
}

// A sheet is held in memory at 4 bytes per pixel while an orb shows, whatever
// its file size. 144px frames cover the 44px orb (drawn at 1.1x) on a 3x
// screen; the 264px sheets before them took 52 MB instead of 16 MB.
const IDLE_SHEET: SpriteSheetSpec = {
  src: "/assets/pixel/orb_idle_sheet_144.jpg",
  frames: 78,
  cols: 10,
  size: 144,
  fps: 30,
}

const RECALL_SHEET: SpriteSheetSpec = {
  src: "/assets/pixel/orb_recall_sheet_144.jpg",
  frames: 102,
  cols: 12,
  size: 144,
  fps: 30,
}

type SpriteSource = HTMLImageElement | ImageBitmap

async function loadRecall(): Promise<SpriteSource | null> {
  if (typeof Image === "undefined") return null
  const img = new Image()
  const loaded = await new Promise<boolean>((resolve) => {
    img.onload = () => resolve(true)
    img.onerror = () => resolve(false)
    img.src = RECALL_SHEET.src
  })
  if (!loaded) return null
  if (typeof createImageBitmap !== "function") return img
  // Unpacked ahead of time, so drawing a frame never waits for it.
  return createImageBitmap(img).catch(() => img)
}

/** Wakes this long before a frame is due, so no screen refresh is missed. */
const EARLY_MS = 10

/** How long the sheet stays unpacked, so a run of replies unpacks it once. */
const LINGER_MS = 5000

/**
 * The unpacked recall sheet takes 9 MB, so orbs share one and it goes away
 * once none of them is about to draw. A finished orb keeps its last frame.
 */
const recallSheet = {
  borrowers: 0,
  source: undefined as Promise<SpriteSource | null> | undefined,
  timer: undefined as ReturnType<typeof setTimeout> | undefined,

  borrow() {
    this.borrowers++
    clearTimeout(this.timer)
    return (this.source ??= loadRecall())
  },
  giveBack() {
    if (--this.borrowers > 0) return
    clearTimeout(this.timer)
    this.timer = setTimeout(() => {
      const { source } = this
      this.source = undefined
      void source?.then((sheet) => {
        if (sheet && "close" in sheet) sheet.close()
      })
    }, LINGER_MS)
  },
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
  let recallCanvas: HTMLCanvasElement | undefined
  const [lit, setLit] = createSignal(false)
  const [held, setHeld] = createSignal(false)

  let recallImg: SpriteSource | null = null
  let recallRaf = 0
  let settleTimer: ReturnType<typeof setTimeout> | undefined
  let frameTimer: ReturnType<typeof setTimeout> | undefined
  let isPaused = false
  let pendingRecall = false
  let disposed = false
  let borrowed = false

  const giveBackSheet = () => {
    if (!borrowed) return
    borrowed = false
    recallImg = null
    recallSheet.giveBack()
  }

  /** Fetches the sheet, then plays or shows whatever is waiting for it. */
  const needSheet = () => {
    if (borrowed || disposed) return
    borrowed = true
    void recallSheet.borrow().then((img) => {
      if (disposed || !borrowed) return
      if (!img) return giveBackSheet()
      recallImg = img
      if (pendingRecall) startRecall()
      else if (props.hold) holdLastFrame()
    })
  }

  const holdLastFrame = () => {
    drawFrame(
      safeCtx(recallCanvas),
      recallImg,
      RECALL_SHEET,
      RECALL_SHEET.frames - 1
    )
    setHeld(true)
    giveBackSheet()
  }

  const reducedMotion = () =>
    isCalm() ||
    (typeof window !== "undefined" &&
      window.matchMedia?.("(prefers-reduced-motion: reduce)").matches)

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
    clearTimeout(frameTimer)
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
        giveBackSheet()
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
      // The device may run short of time while this plays: go to the end.
      const frame = isCalm()
        ? RECALL_SHEET.frames
        : Math.floor(((now - t0) / 1000) * RECALL_SHEET.fps)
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
          giveBackSheet()
        }, 240)
        return
      }
      if (frame !== lastFrame) {
        lastFrame = frame
        drawFrame(ctx, recallImg, RECALL_SHEET, frame)
      }
      // Asking for every screen refresh would have the page put together again
      // each time, with nothing new to show for most of them.
      const next = t0 + ((frame + 1) * 1000) / RECALL_SHEET.fps
      frameTimer = setTimeout(
        () => {
          recallRaf = requestAnimationFrame(step)
        },
        Math.max(0, next - EARLY_MS - performance.now())
      )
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
          if (props.hold) holdLastFrame()
          else {
            pendingRecall = true
          }
        }
        return
      }
      if (!pendingRecall) return
      if (recallImg) startRecall()
      else needSheet()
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
      else {
        pendingRecall = true
        needSheet()
      }
    }
  )

  // Ready for the first pulse, or to show the settled frame.
  createEffect(() => true, needSheet)

  onCleanup(() => {
    disposed = true
    cancelRecall()
    giveBackSheet()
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
        class="ditto-memory-orb-idle"
        style={{
          "background-image": `url(${IDLE_SHEET.src})`,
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
