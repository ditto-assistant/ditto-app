import { type JSX, onCleanup, onMount, Show } from "solid-js"

export const V2_MOBILE_SIDEBAR_WAVE_LOOP_MS = 8_000
const V2_MOBILE_SIDEBAR_WAVE_TAU = Math.PI * 2
const V2_MOBILE_SIDEBAR_WAVE_SAMPLE_STRIDE = 14
const V2_MOBILE_SIDEBAR_WAVE_TARGET_CELL_SIZE = 30
const V2_MOBILE_SIDEBAR_WAVE_MIN_COLUMNS = 12
const V2_MOBILE_SIDEBAR_WAVE_MAX_COLUMNS = 28
const V2_MOBILE_SIDEBAR_WAVE_SHADES = Array.from({ length: 13 }, (_, index) => {
  const shade = 18 + index * 5
  return `rgb(${shade} ${shade} ${shade})`
})

const clamp = (value: number, minimum: number, maximum: number): number =>
  Math.max(minimum, Math.min(maximum, value))

export const getV2MobileSidebarWaveCellFillRatio = (height: number): number =>
  0.79 + ((clamp(height, -1, 1) + 1) / 2) * 0.18

export const getV2MobileSidebarWaveColumnCount = (width: number): number =>
  Math.round(
    clamp(
      width / V2_MOBILE_SIDEBAR_WAVE_TARGET_CELL_SIZE,
      V2_MOBILE_SIDEBAR_WAVE_MIN_COLUMNS,
      V2_MOBILE_SIDEBAR_WAVE_MAX_COLUMNS
    )
  )

export const getV2MobileSidebarWavePhase = (elapsedMs: number): number => {
  const wrapped =
    ((elapsedMs % V2_MOBILE_SIDEBAR_WAVE_LOOP_MS) +
      V2_MOBILE_SIDEBAR_WAVE_LOOP_MS) %
    V2_MOBILE_SIDEBAR_WAVE_LOOP_MS
  return (wrapped / V2_MOBILE_SIDEBAR_WAVE_LOOP_MS) * V2_MOBILE_SIDEBAR_WAVE_TAU
}

export const getV2MobileSidebarWaveHeight = (
  column: number,
  row: number,
  columns: number,
  rows: number,
  phase: number
): number => {
  const broadWater = Math.sin(column * 0.19 + row * 0.075 - phase) * 0.42
  const crossCurrent =
    Math.sin(column * 0.105 - row * 0.235 - phase * 2 + 1.8) * 0.28
  const diagonalLift = Math.cos(column * 0.072 + row * 0.26 - phase) * 0.18
  const distance = Math.hypot(
    column - columns * 0.3,
    (row - rows * 0.48) * 0.76
  )
  const ripple = Math.sin(distance * 0.42 - phase * 2) * 0.18
  const surfaceNoise = Math.sin(column * 0.48 + row * 0.34 - phase * 3) * 0.075

  return clamp(
    (broadWater + crossCurrent + diagonalLift + ripple + surfaceNoise) * 1.2,
    -1,
    1
  )
}

export default function V2MobileSidebarWave(): JSX.Element {
  const reducedMotion =
    typeof window !== "undefined" &&
    typeof window.matchMedia === "function" &&
    window.matchMedia("(prefers-reduced-motion: reduce)").matches
  let layer: HTMLDivElement | undefined
  let canvas: HTMLCanvasElement | undefined
  let animationFrame: number | undefined
  let resizeObserver: ResizeObserver | undefined
  let intersectionObserver: IntersectionObserver | undefined
  let elapsedMs = 0
  let lastFrameAt: number | undefined
  let isIntersecting = true
  let sampleField = new Float32Array(0)
  let sampleCell = 0
  let sampleWidth = 0
  let sampleHeight = 0

  const rebuildSampleField = (width: number, height: number): void => {
    const columns = getV2MobileSidebarWaveColumnCount(width)
    const cell = width / columns
    const rows = Math.ceil(height / cell)
    const overscan = 3
    const sampleColumns = columns + overscan * 2
    const sampleRows = rows + overscan * 2
    sampleField = new Float32Array(
      sampleColumns * sampleRows * V2_MOBILE_SIDEBAR_WAVE_SAMPLE_STRIDE
    )
    sampleCell = cell
    sampleWidth = width
    sampleHeight = height

    let offset = 0
    for (let row = -overscan; row < rows + overscan; row += 1) {
      for (let column = -overscan; column < columns + overscan; column += 1) {
        const broadBase = column * 0.19 + row * 0.075
        const crossBase = column * 0.105 - row * 0.235 + 1.8
        const diagonalBase = column * 0.072 + row * 0.26
        const distance = Math.hypot(
          column - columns * 0.3,
          (row - rows * 0.48) * 0.76
        )
        const rippleBase = distance * 0.42
        const noiseBase = column * 0.48 + row * 0.34
        const flowBase = row * 0.09

        sampleField[offset] = column * cell + cell / 2
        sampleField[offset + 1] = row * cell + cell / 2
        sampleField[offset + 2] = Math.sin(broadBase)
        sampleField[offset + 3] = Math.cos(broadBase)
        sampleField[offset + 4] = Math.sin(crossBase)
        sampleField[offset + 5] = Math.cos(crossBase)
        sampleField[offset + 6] = Math.sin(diagonalBase)
        sampleField[offset + 7] = Math.cos(diagonalBase)
        sampleField[offset + 8] = Math.sin(rippleBase)
        sampleField[offset + 9] = Math.cos(rippleBase)
        sampleField[offset + 10] = Math.sin(noiseBase)
        sampleField[offset + 11] = Math.cos(noiseBase)
        sampleField[offset + 12] = Math.sin(flowBase)
        sampleField[offset + 13] = Math.cos(flowBase)
        offset += V2_MOBILE_SIDEBAR_WAVE_SAMPLE_STRIDE
      }
    }
  }

  const drawWave = (time: number): boolean => {
    if (!canvas) return false
    const bounds = canvas.getBoundingClientRect()
    if (!bounds.width || !bounds.height) return false

    const dpr = Math.min(window.devicePixelRatio || 1, 1.5)
    const pixelWidth = Math.round(bounds.width * dpr)
    const pixelHeight = Math.round(bounds.height * dpr)
    if (canvas.width !== pixelWidth || canvas.height !== pixelHeight) {
      canvas.width = pixelWidth
      canvas.height = pixelHeight
    }

    const context = canvas.getContext("2d")
    if (!context) return false
    context.setTransform(dpr, 0, 0, dpr, 0, 0)
    context.clearRect(0, 0, bounds.width, bounds.height)
    context.fillStyle = "rgb(17 17 18)"
    context.fillRect(0, 0, bounds.width, bounds.height)

    if (sampleWidth !== bounds.width || sampleHeight !== bounds.height) {
      rebuildSampleField(bounds.width, bounds.height)
    }
    const phase = getV2MobileSidebarWavePhase(time)
    const sinPhase = Math.sin(phase)
    const cosPhase = Math.cos(phase)
    const sinPhase2 = Math.sin(phase * 2)
    const cosPhase2 = Math.cos(phase * 2)
    const sinPhase3 = Math.sin(phase * 3)
    const cosPhase3 = Math.cos(phase * 3)
    const shadePaths = V2_MOBILE_SIDEBAR_WAVE_SHADES.map(() => new Path2D())

    for (
      let offset = 0;
      offset < sampleField.length;
      offset += V2_MOBILE_SIDEBAR_WAVE_SAMPLE_STRIDE
    ) {
      const broadWater =
        (sampleField[offset + 2] * cosPhase -
          sampleField[offset + 3] * sinPhase) *
        0.42
      const crossCurrent =
        (sampleField[offset + 4] * cosPhase2 -
          sampleField[offset + 5] * sinPhase2) *
        0.28
      const diagonalLift =
        (sampleField[offset + 7] * cosPhase +
          sampleField[offset + 6] * sinPhase) *
        0.18
      const ripple =
        (sampleField[offset + 8] * cosPhase2 -
          sampleField[offset + 9] * sinPhase2) *
        0.18
      const surfaceNoise =
        (sampleField[offset + 10] * cosPhase3 -
          sampleField[offset + 11] * sinPhase3) *
        0.075
      const flow =
        sampleField[offset + 12] * cosPhase -
        sampleField[offset + 13] * sinPhase
      const height = clamp(
        (broadWater + crossCurrent + diagonalLift + ripple + surfaceNoise) *
          1.2,
        -1,
        1
      )
      const size = sampleCell * getV2MobileSidebarWaveCellFillRatio(height)
      const x = sampleField[offset] - size / 2 + flow * sampleCell * 0.08
      const y = sampleField[offset + 1] - size / 2 - height * sampleCell * 0.12
      const shadeIndex = Math.round(
        ((height + 1) / 2) * (V2_MOBILE_SIDEBAR_WAVE_SHADES.length - 1)
      )
      shadePaths[shadeIndex].rect(x, y, size, size)
    }

    for (let index = 0; index < shadePaths.length; index += 1) {
      context.fillStyle = V2_MOBILE_SIDEBAR_WAVE_SHADES[index]
      context.fill(shadePaths[index])
    }

    return true
  }

  const canAnimate = (): boolean =>
    document.visibilityState !== "hidden" && isIntersecting

  const stopAnimation = (): void => {
    if (animationFrame === undefined) return
    window.cancelAnimationFrame(animationFrame)
    animationFrame = undefined
    lastFrameAt = undefined
  }

  const render = (now: number): void => {
    animationFrame = undefined
    if (!canAnimate()) {
      lastFrameAt = undefined
      return
    }
    if (lastFrameAt !== undefined) {
      elapsedMs += now - lastFrameAt
    }
    lastFrameAt = now
    if (drawWave(elapsedMs)) {
      layer?.classList.add("is-ready")
    }
    animationFrame = window.requestAnimationFrame(render)
  }

  const startAnimation = (): void => {
    if (animationFrame !== undefined || !canAnimate()) return
    lastFrameAt = undefined
    animationFrame = window.requestAnimationFrame(render)
  }

  const handleVisibilityChange = (): void => {
    if (document.visibilityState === "hidden") {
      stopAnimation()
      return
    }
    startAnimation()
  }

  onMount(() => {
    if (reducedMotion || !canvas) return

    if (drawWave(0)) {
      layer?.classList.add("is-ready")
    }
    if (typeof ResizeObserver !== "undefined") {
      resizeObserver = new ResizeObserver(() => {
        drawWave(elapsedMs)
      })
      resizeObserver.observe(canvas)
    }
    if (typeof IntersectionObserver !== "undefined") {
      intersectionObserver = new IntersectionObserver((entries) => {
        isIntersecting = entries.some((entry) => entry.isIntersecting)
        if (isIntersecting) startAnimation()
        else stopAnimation()
      })
      intersectionObserver.observe(canvas)
    }
    document.addEventListener("visibilitychange", handleVisibilityChange)
    startAnimation()
  })

  onCleanup(() => {
    stopAnimation()
    resizeObserver?.disconnect()
    intersectionObserver?.disconnect()
    document.removeEventListener("visibilitychange", handleVisibilityChange)
  })

  return (
    <Show when={!reducedMotion}>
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
    </Show>
  )
}
