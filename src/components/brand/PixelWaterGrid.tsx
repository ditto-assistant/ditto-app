import { onCleanup, onMount } from "solid-js"

const FRAME_INTERVAL_MS = 1000 / 30

type WaveTile = {
  height: number
  shade: number
  size: number
  x: number
  y: number
}

type PixelWaveBuffers = {
  heightField: Float32Array
  tiles: WaveTile[]
}

export interface PixelWaterGridProps {
  class?: string
  darkBase?: number
  phaseOffset?: number
  targetCellCount?: number
}

const pixelWaveBuffers = new WeakMap<HTMLCanvasElement, PixelWaveBuffers>()

function drawPixelWave(
  canvas: HTMLCanvasElement,
  time: number,
  props: PixelWaterGridProps
) {
  const rect = canvas.getBoundingClientRect()
  if (!rect.width || !rect.height) return

  const dpr = Math.min(window.devicePixelRatio || 1, 2)
  const pixelWidth = Math.round(rect.width * dpr)
  const pixelHeight = Math.round(rect.height * dpr)
  if (canvas.width !== pixelWidth || canvas.height !== pixelHeight) {
    canvas.width = pixelWidth
    canvas.height = pixelHeight
  }

  let context: CanvasRenderingContext2D | null = null
  try {
    context = canvas.getContext("2d")
  } catch {
    return
  }
  if (!context) return

  context.setTransform(dpr, 0, 0, dpr, 0, 0)
  context.clearRect(0, 0, rect.width, rect.height)

  const targetCellCount = props.targetCellCount ?? 2100
  const cell = Math.sqrt((rect.width * rect.height) / targetCellCount)
  const columns = Math.ceil(rect.width / cell)
  const rows = Math.ceil(rect.height / cell)
  const overscan = 6
  const gap = Math.max(0.7, cell * 0.055)
  const phase = (time + (props.phaseOffset ?? 0)) * 0.00155
  const base = props.darkBase ?? 20
  const clampShade = (value: number) =>
    Math.max(8, Math.min(247, Math.round(value)))
  const centerX = rect.width / 2
  const centerY = rect.height / 2
  const heightAt = (column: number, row: number) => {
    const warp =
      Math.sin(row * 0.105 + phase * 0.31) * 0.72 +
      Math.sin(column * 0.065 - row * 0.047 - phase * 0.22) * 0.58
    const rollingWave =
      Math.sin(column * 0.235 + row * 0.052 + warp - phase) * 0.36
    const crossingWave =
      Math.sin(column * 0.135 - row * 0.18 - phase * 0.69 + 1.7) * 0.25
    const diagonalWave =
      Math.cos(column * 0.095 + row * 0.245 - phase * 0.47 - 0.8) * 0.18
    const firstSourceX =
      columns * 0.27 + Math.sin(phase * 0.24) * columns * 0.08
    const firstSourceY = rows * 0.31 + Math.cos(phase * 0.2) * rows * 0.06
    const firstDistance = Math.hypot(
      column - firstSourceX,
      (row - firstSourceY) * 0.72
    )
    const firstRipple = Math.sin(firstDistance * 0.48 - phase * 0.86) * 0.15
    const secondSourceX =
      columns * 0.73 + Math.cos(phase * 0.18) * columns * 0.07
    const secondSourceY = rows * 0.7 + Math.sin(phase * 0.16) * rows * 0.05
    const secondDistance = Math.hypot(
      column - secondSourceX,
      (row - secondSourceY) * 0.78
    )
    const secondRipple =
      Math.sin(secondDistance * 0.39 - phase * 0.61 + 2.1) * 0.12
    const surfaceTexture =
      Math.sin(column * 0.42 + row * 0.31 - phase * 1.17) * 0.075
    const combined =
      rollingWave +
      crossingWave +
      diagonalWave +
      firstRipple +
      secondRipple +
      surfaceTexture
    return Math.tanh(combined * 1.18)
  }
  const fieldStartColumn = -overscan - 1
  const fieldStartRow = -overscan - 1
  const fieldColumns = columns + overscan * 2 + 2
  const fieldRows = rows + overscan * 2 + 2
  const tileColumns = columns + overscan * 2
  const tileRows = rows + overscan * 2
  const fieldLength = fieldColumns * fieldRows
  const tileCount = tileColumns * tileRows
  let buffers = pixelWaveBuffers.get(canvas)
  if (
    !buffers ||
    buffers.heightField.length !== fieldLength ||
    buffers.tiles.length !== tileCount
  ) {
    buffers = {
      heightField: new Float32Array(fieldLength),
      tiles: Array.from({ length: tileCount }, () => ({
        height: 0,
        shade: 0,
        size: 0,
        x: 0,
        y: 0,
      })),
    }
    pixelWaveBuffers.set(canvas, buffers)
  }
  const { heightField, tiles } = buffers
  const fieldIndex = (column: number, row: number) =>
    (row - fieldStartRow) * fieldColumns + (column - fieldStartColumn)

  for (let row = fieldStartRow; row < rows + overscan + 1; row += 1) {
    for (
      let column = fieldStartColumn;
      column < columns + overscan + 1;
      column += 1
    ) {
      heightField[fieldIndex(column, row)] = heightAt(column, row)
    }
  }

  let tileIndex = 0
  for (let row = -overscan; row < rows + overscan; row += 1) {
    for (let column = -overscan; column < columns + overscan; column += 1) {
      const height = heightField[fieldIndex(column, row)]
      const nextHeight = heightField[fieldIndex(column + 1, row)]
      const previousHeight = heightField[fieldIndex(column - 1, row)]
      const lowerHeight = heightField[fieldIndex(column, row + 1)]
      const upperHeight = heightField[fieldIndex(column, row - 1)]
      const slopeX = (nextHeight - previousHeight) * 0.35
      const slopeY = (lowerHeight - upperHeight) * 0.35
      const scale = 0.7 + (height + 1) * 0.26
      const perspective = 1 + height * 0.055
      const baseCenterX = column * cell + cell / 2
      const baseCenterY = row * cell + cell / 2
      const x =
        centerX + (baseCenterX - centerX) * perspective - slopeX * cell * 0.72
      const y =
        centerY + (baseCenterY - centerY) * perspective - slopeY * cell * 0.72
      const size = (cell - gap) * scale
      const slope = Math.hypot(slopeX, slopeY)
      const facingLight = Math.max(0, -slopeX * 1.8 - slopeY * 1.1)
      const glint =
        Math.max(0, 1 - slope * 2.8) * Math.max(0, height) + facingLight * 0.45
      const texture = (Math.sin(column * 1.7 + row * 0.83) + 1) * 0.7
      const shade = clampShade(base + (height + 1) * 13 + glint * 13 + texture)

      const tile = tiles[tileIndex]
      tile.height = height
      tile.shade = shade
      tile.size = size
      tile.x = x - size / 2
      tile.y = y - size / 2
      tileIndex += 1
    }
  }

  tiles.sort((a, b) => a.height - b.height || a.y - b.y)
  for (const tile of tiles) {
    const depth = Math.max(0, tile.height) * Math.max(1.1, cell * 0.18)
    if (depth > 0.2) {
      const sideShade = clampShade(tile.shade - 8)
      context.fillStyle = `rgb(${sideShade} ${sideShade} ${sideShade})`
      context.fillRect(tile.x + depth, tile.y + depth, tile.size, tile.size)
    }

    context.fillStyle = `rgb(${tile.shade} ${tile.shade} ${tile.shade})`
    context.fillRect(tile.x, tile.y, tile.size, tile.size)

    const highlight = clampShade(tile.shade + 15)
    const shadow = clampShade(tile.shade - 9)
    const edge = Math.max(0.55, cell * 0.06)
    context.fillStyle = `rgb(${highlight} ${highlight} ${highlight})`
    context.fillRect(tile.x, tile.y, tile.size, edge)
    context.fillRect(tile.x, tile.y, edge, tile.size)
    context.fillStyle = `rgb(${shadow} ${shadow} ${shadow})`
    context.fillRect(tile.x, tile.y + tile.size - edge, tile.size, edge)
    context.fillRect(tile.x + tile.size - edge, tile.y, edge, tile.size)
  }
}

/**
 * The canonical monochrome Pixel-Water field from the V2 onboarding prototype.
 * It pauses offscreen/when hidden and renders a static frame for reduced motion.
 */
export default function PixelWaterGrid(props: PixelWaterGridProps) {
  let canvas: HTMLCanvasElement | undefined
  let animationFrame = 0
  let lastFrame = -Infinity
  let currentTime = 0
  let isIntersecting = true
  let resizeObserver: ResizeObserver | undefined
  let intersectionObserver: IntersectionObserver | undefined
  let reducedMotion: MediaQueryList | undefined

  const stop = () => {
    window.cancelAnimationFrame(animationFrame)
    animationFrame = 0
  }

  const paint = (time: number) => {
    if (!canvas) return
    currentTime = time
    drawPixelWave(canvas, time, props)
  }

  const render = (time: number) => {
    if (time - lastFrame >= FRAME_INTERVAL_MS) {
      paint(time)
      lastFrame = time
    }
    animationFrame = window.requestAnimationFrame(render)
  }

  const start = () => {
    stop()
    if (!canvas) return
    if (document.hidden || !isIntersecting || reducedMotion?.matches) {
      paint(reducedMotion?.matches ? 0 : currentTime)
      return
    }
    lastFrame = -Infinity
    animationFrame = window.requestAnimationFrame(render)
  }

  onMount(() => {
    reducedMotion = window.matchMedia("(prefers-reduced-motion: reduce)")
    if (typeof ResizeObserver !== "undefined") {
      resizeObserver = new ResizeObserver(() => paint(currentTime))
      if (canvas) resizeObserver.observe(canvas)
    }

    if (typeof IntersectionObserver !== "undefined" && canvas) {
      intersectionObserver = new IntersectionObserver(([entry]) => {
        isIntersecting = entry?.isIntersecting ?? true
        start()
      })
      intersectionObserver.observe(canvas)
    }

    document.addEventListener("visibilitychange", start)
    reducedMotion.addEventListener("change", start)
    start()
  })

  onCleanup(() => {
    stop()
    resizeObserver?.disconnect()
    intersectionObserver?.disconnect()
    document.removeEventListener("visibilitychange", start)
    reducedMotion?.removeEventListener("change", start)
  })

  return (
    <canvas
      ref={(element) => {
        canvas = element
      }}
      class={
        props.class
          ? `ditto-pixel-water-grid ${props.class}`
          : "ditto-pixel-water-grid"
      }
      data-testid="ditto-pixel-water-grid"
      aria-hidden="true"
    />
  )
}
