import { createSignal, mergeProps, onCleanup, onMount, Show } from "solid-js"
import DittoGlyph from "./DittoGlyph"
import DittoLogo from "./DittoLogo"
import "./brand-wave-banner.css"

const WORDMARK_DELAY_MS = 620
const SETTLE_START_MS = 2380
const FREEZE_AT_MS = 3480
const FRAME_INTERVAL_MS = 1000 / 30

type WaveTile = {
  depth: number
  shade: number
  size: number
  x: number
  y: number
}

export interface BrandWaveBannerProps {
  /** A wide wordmark banner or a square glyph asset. */
  variant?: "banner" | "square"
  /** The square asset deliberately defaults to the same finite reveal unless disabled. */
  animated?: boolean
  /** Exporters can hold the first frame until their lossless capture is ready. */
  autoplay?: boolean
  /** Keep presentation controls out of exported/static brand assets when desired. */
  showReplay?: boolean
}

const clamp = (value: number, minimum: number, maximum: number) =>
  Math.max(minimum, Math.min(maximum, value))

/**
 * A finite brand reveal: the dimensional pixel field moves, Ditto assembles,
 * then the field settles into a reusable static banner instead of looping.
 */
const BrandWaveBanner = (props: BrandWaveBannerProps) => {
  const merged = mergeProps(
    {
      animated: true,
      autoplay: true,
      showReplay: true,
      variant: "banner" as const,
    },
    props
  )
  const [wordmarkVisible, setWordmarkVisible] = createSignal(false)
  const [frozen, setFrozen] = createSignal(false)
  let canvas: HTMLCanvasElement | undefined
  let animationFrame = 0
  let wordmarkTimer = 0
  let lastPaintAt = -Infinity
  let settledWaveTime = 0
  let resizeObserver: ResizeObserver | undefined
  let heightField = new Float32Array(0)
  const tiles: WaveTile[] = []

  const drawWave = (time: number) => {
    if (!canvas) return
    const bounds = canvas.getBoundingClientRect()
    if (!bounds.width || !bounds.height) return

    const dpr = Math.min(window.devicePixelRatio || 1, 2)
    const pixelWidth = Math.round(bounds.width * dpr)
    const pixelHeight = Math.round(bounds.height * dpr)
    if (canvas.width !== pixelWidth || canvas.height !== pixelHeight) {
      canvas.width = pixelWidth
      canvas.height = pixelHeight
    }

    const context = canvas.getContext("2d")
    if (!context) return
    context.setTransform(dpr, 0, 0, dpr, 0, 0)
    context.clearRect(0, 0, bounds.width, bounds.height)
    context.fillStyle = "rgb(17 17 18)"
    context.fillRect(0, 0, bounds.width, bounds.height)

    // Keep the square mark's tiles at roughly the same physical scale as the
    // 1920 px banner. Reusing the banner's 72-column count in a 1:1 canvas
    // made the logo field read as fine noise instead of a dimensional grid.
    const columns =
      merged.variant === "square" ? 36 : bounds.width < 620 ? 48 : 72
    const cell = bounds.width / columns
    const rows = Math.ceil(bounds.height / cell)
    const overscan = 5
    const fieldColumns = columns + overscan * 2 + 2
    const fieldRows = rows + overscan * 2 + 2
    const fieldLength = fieldColumns * fieldRows
    if (heightField.length !== fieldLength) {
      heightField = new Float32Array(fieldLength)
    }

    const phase = time * 0.0015
    const fieldStart = -overscan - 1
    const fieldIndex = (column: number, row: number) =>
      (row - fieldStart) * fieldColumns + (column - fieldStart)
    const surfaceHeight = (column: number, row: number) => {
      const broadWater = Math.sin(column * 0.19 + row * 0.075 - phase) * 0.42
      const crossCurrent =
        Math.sin(column * 0.105 - row * 0.235 - phase * 0.66 + 1.8) * 0.28
      const diagonalLift =
        Math.cos(column * 0.072 + row * 0.26 - phase * 0.44) * 0.18
      const sourceX = columns * 0.3 + Math.sin(phase * 0.2) * columns * 0.08
      const sourceY = rows * 0.48 + Math.cos(phase * 0.17) * rows * 0.12
      const distance = Math.hypot(column - sourceX, (row - sourceY) * 0.76)
      const ripple = Math.sin(distance * 0.42 - phase * 0.78) * 0.18
      const surfaceNoise =
        Math.sin(column * 0.48 + row * 0.34 - phase * 1.14) * 0.075
      return Math.tanh(
        (broadWater + crossCurrent + diagonalLift + ripple + surfaceNoise) * 1.2
      )
    }

    for (let row = fieldStart; row < rows + overscan + 1; row += 1) {
      for (
        let column = fieldStart;
        column < columns + overscan + 1;
        column += 1
      ) {
        heightField[fieldIndex(column, row)] = surfaceHeight(column, row)
      }
    }

    const centerX = bounds.width / 2
    const centerY = bounds.height / 2
    const gap = Math.max(0.8, cell * 0.06)
    let tileIndex = 0
    for (let row = -overscan; row < rows + overscan; row += 1) {
      for (let column = -overscan; column < columns + overscan; column += 1) {
        const height = heightField[fieldIndex(column, row)]
        const slopeX =
          (heightField[fieldIndex(column + 1, row)] -
            heightField[fieldIndex(column - 1, row)]) *
          0.35
        const slopeY =
          (heightField[fieldIndex(column, row + 1)] -
            heightField[fieldIndex(column, row - 1)]) *
          0.35
        const scale = 0.68 + (height + 1) * 0.25
        const perspective = 1 + height * 0.06
        const baseX = column * cell + cell / 2
        const baseY = row * cell + cell / 2
        const x =
          centerX + (baseX - centerX) * perspective - slopeX * cell * 0.76
        const y =
          centerY + (baseY - centerY) * perspective - slopeY * cell * 0.76
        const size = (cell - gap) * scale
        const slope = Math.hypot(slopeX, slopeY)
        const facingLight = Math.max(0, -slopeX * 1.9 - slopeY * 1.1)
        const glint =
          Math.max(0, 1 - slope * 2.7) * Math.max(0, height) + facingLight * 0.5
        const shade = clamp(
          Math.round(25 + (height + 1) * 16 + glint * 24),
          18,
          88
        )
        const tile =
          tiles[tileIndex] ??
          (tiles[tileIndex] = { depth: 0, shade: 0, size: 0, x: 0, y: 0 })
        tile.depth = height
        tile.shade = shade
        tile.size = size
        tile.x = x - size / 2
        tile.y = y - size / 2
        tileIndex += 1
      }
    }
    tiles.length = tileIndex
    tiles.sort((a, b) => a.depth - b.depth || a.y - b.y)

    for (const tile of tiles) {
      const extrusion = Math.max(0, tile.depth) * Math.max(1, cell * 0.15)
      if (extrusion > 0.2) {
        const side = clamp(tile.shade - 11, 12, 76)
        context.fillStyle = `rgb(${side} ${side} ${side})`
        context.fillRect(
          tile.x + extrusion,
          tile.y + extrusion,
          tile.size,
          tile.size
        )
      }
      context.fillStyle = `rgb(${tile.shade} ${tile.shade} ${tile.shade})`
      context.fillRect(tile.x, tile.y, tile.size, tile.size)

      const edge = Math.max(0.6, cell * 0.055)
      const highlight = clamp(tile.shade + 16, 26, 105)
      const shadow = clamp(tile.shade - 10, 12, 72)
      context.fillStyle = `rgb(${highlight} ${highlight} ${highlight})`
      context.fillRect(tile.x, tile.y, tile.size, edge)
      context.fillRect(tile.x, tile.y, edge, tile.size)
      context.fillStyle = `rgb(${shadow} ${shadow} ${shadow})`
      context.fillRect(tile.x, tile.y + tile.size - edge, tile.size, edge)
      context.fillRect(tile.x + tile.size - edge, tile.y, edge, tile.size)
    }
  }

  const stopAnimation = () => {
    cancelAnimationFrame(animationFrame)
    window.clearTimeout(wordmarkTimer)
  }

  const play = () => {
    stopAnimation()

    if (!merged.animated) {
      settledWaveTime = SETTLE_START_MS + 460
      drawWave(settledWaveTime)
      setWordmarkVisible(true)
      setFrozen(true)
      return
    }

    setFrozen(false)
    setWordmarkVisible(false)
    settledWaveTime = 0
    const reducedMotion = window.matchMedia(
      "(prefers-reduced-motion: reduce)"
    ).matches
    if (reducedMotion) {
      settledWaveTime = SETTLE_START_MS + 460
      drawWave(settledWaveTime)
      setWordmarkVisible(true)
      setFrozen(true)
      return
    }

    wordmarkTimer = window.setTimeout(
      () => setWordmarkVisible(true),
      WORDMARK_DELAY_MS
    )
    const startedAt = performance.now()
    lastPaintAt = -Infinity
    const render = (now: number) => {
      const elapsed = now - startedAt
      if (now - lastPaintAt >= FRAME_INTERVAL_MS) {
        const settleProgress = clamp(
          (elapsed - SETTLE_START_MS) / (FREEZE_AT_MS - SETTLE_START_MS),
          0,
          1
        )
        const easedSettle = 1 - Math.pow(1 - settleProgress, 5)
        const waveTime =
          elapsed < SETTLE_START_MS
            ? elapsed
            : SETTLE_START_MS + easedSettle * 460
        settledWaveTime = waveTime
        drawWave(waveTime)
        lastPaintAt = now
      }

      if (elapsed >= FREEZE_AT_MS) {
        drawWave(SETTLE_START_MS + 460)
        settledWaveTime = SETTLE_START_MS + 460
        setFrozen(true)
        return
      }
      animationFrame = requestAnimationFrame(render)
    }
    animationFrame = requestAnimationFrame(render)
  }

  onMount(() => {
    resizeObserver = new ResizeObserver(() => {
      drawWave(settledWaveTime)
    })
    if (canvas) resizeObserver.observe(canvas)
    window.addEventListener("brand-wave:play", play)
    if (merged.autoplay) {
      play()
    } else {
      drawWave(0)
      setWordmarkVisible(false)
      setFrozen(false)
    }
  })

  onCleanup(() => {
    stopAnimation()
    resizeObserver?.disconnect()
    window.removeEventListener("brand-wave:play", play)
  })

  return (
    <section
      class="ditto-wave-banner"
      classList={{
        "is-frozen": frozen(),
        "is-square": merged.variant === "square",
      }}
      aria-label={
        merged.variant === "square"
          ? "Ditto logo on a static pixel wave field"
          : "Ditto animated pixel wave banner"
      }
      data-variant={merged.variant}
      data-state={frozen() ? "frozen" : "playing"}
    >
      <canvas
        ref={(element) => {
          canvas = element
        }}
        class="ditto-wave-banner__canvas"
        aria-hidden="true"
      />
      <div
        class="ditto-wave-banner__mark"
        aria-live={merged.animated ? "polite" : "off"}
      >
        <Show when={wordmarkVisible()}>
          <Show
            when={merged.variant === "square"}
            fallback={
              <DittoLogo
                size="lg"
                animateIn={
                  merged.animated &&
                  !window.matchMedia("(prefers-reduced-motion: reduce)").matches
                }
                class="ditto-wave-banner__logo"
              />
            }
          >
            <DittoGlyph
              size={192}
              label=""
              typeIn={merged.animated}
              class="ditto-wave-banner__glyph"
            />
          </Show>
        </Show>
      </div>
      <Show when={merged.animated && merged.showReplay}>
        <button
          type="button"
          class="ditto-wave-banner__replay"
          onClick={play}
          disabled={!frozen()}
          aria-label="Replay Ditto banner animation"
        >
          Replay
        </button>
      </Show>
    </section>
  )
}

export default BrandWaveBanner
