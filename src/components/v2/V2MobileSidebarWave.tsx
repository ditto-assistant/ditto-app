import { onCleanup, onSettled } from "solid-js"
import brandThemes from "@/lib/brand-kit-themes.json"
import {
  createRenderer,
  loopDuration,
  paletteFromTokens,
  posterTime,
} from "./brand-wavegrid-engine.js"
import type { JSX } from "@solidjs/web"

export const V2_MOBILE_SIDEBAR_WAVE_LOOP_MS = loopDuration
const FRAME_INTERVAL = 1_000 / 30

type Palette = keyof typeof brandThemes.themes

type WaveTheme = { palette: Palette; mode: "light" | "dark" }

export function getWaveGridTheme(root: HTMLElement): WaveTheme {
  const palette = root.getAttribute("data-ditto-theme") ?? "carbon"
  return {
    palette: Object.prototype.hasOwnProperty.call(brandThemes.themes, palette)
      ? (palette as Palette)
      : "carbon",
    mode:
      root.getAttribute("data-ditto-mode") === "dark" ||
      (!root.hasAttribute("data-ditto-mode") && root.classList.contains("dark"))
        ? "dark"
        : "light",
  }
}

/** The kit's eight-second wave geometry in the existing background slots. */
export default function V2MobileSidebarWave(): JSX.Element {
  let layer: HTMLDivElement | undefined
  let canvas: HTMLCanvasElement | undefined
  let draw: ((time: number) => void) | undefined
  let animationFrame: number | undefined
  let resizeObserver: ResizeObserver | undefined
  let intersectionObserver: IntersectionObserver | undefined
  let themeObserver: MutationObserver | undefined
  let reducedMotion: MediaQueryList | undefined
  let elapsedMs = posterTime
  let lastFrameAt: number | undefined
  let isIntersecting = true
  let frame = 0

  const drawWave = (): void => {
    if (!canvas || !draw) return
    draw(elapsedMs)
    layer?.classList.add("is-ready")
    layer?.setAttribute("data-frame", String(++frame))
  }

  const resize = (): void => {
    if (!layer || !canvas) return
    const bounds = layer.getBoundingClientRect()
    if (!bounds.width || !bounds.height) return
    // Cover the original 3:1 geometry rather than stretching square tiles into
    // rectangles on the tall mobile sidebar. Cap backing pixels at the master.
    const dpr = Math.min(window.devicePixelRatio || 1, 1.5)
    const width = Math.max(bounds.width, bounds.height * 3)
    const pixelWidth = Math.min(1920, Math.ceil(width * dpr))
    canvas.width = pixelWidth
    canvas.height = Math.round(pixelWidth / 3)
    canvas.style.width = `${width}px`
    canvas.style.height = `${width / 3}px`
    drawWave()
  }

  const canAnimate = (): boolean =>
    document.visibilityState !== "hidden" &&
    isIntersecting &&
    !reducedMotion?.matches

  const stopAnimation = (): void => {
    if (animationFrame !== undefined) {
      window.cancelAnimationFrame(animationFrame)
      animationFrame = undefined
    }
    lastFrameAt = undefined
  }

  const render = (now: number): void => {
    animationFrame = undefined
    if (!canAnimate()) {
      lastFrameAt = undefined
      return
    }
    if (lastFrameAt === undefined || now - lastFrameAt >= FRAME_INTERVAL) {
      const delta =
        lastFrameAt === undefined ? 0 : Math.min(now - lastFrameAt, 100)
      elapsedMs = (elapsedMs + delta) % loopDuration
      lastFrameAt = now
      drawWave()
    }
    animationFrame = window.requestAnimationFrame(render)
  }

  const syncAnimation = (): void => {
    if (!canAnimate()) {
      stopAnimation()
      return
    }
    if (animationFrame === undefined) {
      lastFrameAt = undefined
      animationFrame = window.requestAnimationFrame(render)
    }
  }

  const syncTheme = (): void => {
    if (!canvas) return
    const { palette, mode } = getWaveGridTheme(document.documentElement)
    draw = createRenderer(
      canvas,
      paletteFromTokens(brandThemes.themes[palette].modes[mode], mode)
    )
    layer?.setAttribute("data-wave-theme", `${palette}-${mode}`)
    drawWave()
  }

  const handleMotionChange = (): void => {
    if (reducedMotion?.matches) {
      elapsedMs = posterTime
      drawWave()
    }
    syncAnimation()
  }

  onSettled(() => {
    if (!canvas || !layer) return
    reducedMotion = window.matchMedia("(prefers-reduced-motion: reduce)")
    syncTheme()
    resize()
    if (typeof ResizeObserver !== "undefined") {
      resizeObserver = new ResizeObserver(resize)
      resizeObserver.observe(layer)
    }
    if (typeof IntersectionObserver !== "undefined") {
      intersectionObserver = new IntersectionObserver((entries) => {
        isIntersecting = entries.some((entry) => entry.isIntersecting)
        syncAnimation()
      })
      intersectionObserver.observe(layer)
    }
    themeObserver = new MutationObserver(syncTheme)
    themeObserver.observe(document.documentElement, {
      attributes: true,
      attributeFilter: ["data-ditto-theme", "data-ditto-mode", "class"],
    })
    reducedMotion.addEventListener("change", handleMotionChange)
    document.addEventListener("visibilitychange", syncAnimation)
    syncAnimation()
  })

  onCleanup(() => {
    stopAnimation()
    resizeObserver?.disconnect()
    intersectionObserver?.disconnect()
    themeObserver?.disconnect()
    reducedMotion?.removeEventListener("change", handleMotionChange)
    document.removeEventListener("visibilitychange", syncAnimation)
  })

  return (
    <div
      ref={(element) => {
        layer = element
      }}
      class="v2-mobile-sidebar-wave"
      data-testid="v2-mobile-sidebar-wave"
      data-loop-duration={V2_MOBILE_SIDEBAR_WAVE_LOOP_MS}
      aria-hidden="true"
    >
      <canvas
        ref={(element) => {
          canvas = element
        }}
        class="v2-mobile-sidebar-wave-canvas"
      />
    </div>
  )
}
