/* Wave-only geometry adapted from the existing local BrandWaveBanner source.
   Palette adaptation and standalone controls are specific to this brand kit. */
const clamp = (v, lo, hi) => Math.max(lo, Math.min(hi, v))
const getBrandWaveLoopPhase = (time) => ((time % 8000) / 8000) * Math.PI * 2
const WAVE_PHASE_PER_MS = 0.0008
function toLab(value) {
  const [l, c, h] = value.match(/[\d.]+/g).map(Number)
  const rad = (h * Math.PI) / 180
  return [l / 100, c * Math.cos(rad), c * Math.sin(rad)]
}
function blend(a, b, t) {
  return a.map((v, i) => v + (b[i] - v) * t)
}
function labString(lab) {
  return `oklab(${lab[0]} ${lab[1]} ${lab[2]})`
}
function paletteFromTokens(tokens, mode) {
  const canvas = toLab(tokens["--ditto-canvas"])
  const surface = toLab(tokens["--ditto-surface"])
  const raised = toLab(tokens["--ditto-raised"])
  const ink = toLab(tokens["--ditto-ink"])
  const low = mode === "light" ? raised : surface
  const high = mode === "light" ? surface : blend(raised, ink, 0.16)
  return {
    background: labString(blend(canvas, ink, 0.06)),
    shades: Array.from({ length: 106 }, (_, i) =>
      labString(blend(low, high, clamp((i - 12) / 93, 0, 1)))
    ),
  }
}
function createRenderer(canvas, palette) {
  let heightField = new Float32Array(0)
  const tiles = []
  const merged = { variant: "banner", motion: "loop" }
  return function drawWave(time) {
    const bounds = { width: 1920, height: 640 }
    const context = canvas.getContext("2d")
    if (!context) return
    context.setTransform(canvas.width / 1920, 0, 0, canvas.height / 640, 0, 0)
    context.clearRect(0, 0, 1920, 640)
    context.fillStyle = palette.background
    context.fillRect(0, 0, 1920, 640)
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

    const looping = merged.motion === "loop"
    const phase = looping
      ? getBrandWaveLoopPhase(time)
      : time * WAVE_PHASE_PER_MS
    const crossPhase = looping ? phase : phase * 0.66
    const diagonalPhase = looping ? phase : phase * 0.44
    const ripplePhase = looping ? phase : phase * 0.78
    const noisePhase = looping ? phase * 2 : phase * 1.14
    const fieldStart = -overscan - 1
    const fieldIndex = (column, row) =>
      (row - fieldStart) * fieldColumns + (column - fieldStart)
    const surfaceHeight = (column, row) => {
      const broadWater = Math.sin(column * 0.19 + row * 0.075 - phase) * 0.42
      const crossCurrent =
        Math.sin(column * 0.105 - row * 0.235 - crossPhase + 1.8) * 0.28
      const diagonalLift =
        Math.cos(column * 0.072 + row * 0.26 - diagonalPhase) * 0.18
      const sourceX = looping
        ? columns * 0.3
        : columns * 0.3 + Math.sin(phase * 0.2) * columns * 0.08
      const sourceY = looping
        ? rows * 0.48
        : rows * 0.48 + Math.cos(phase * 0.17) * rows * 0.12
      const distance = Math.hypot(column - sourceX, (row - sourceY) * 0.76)
      const ripple = Math.sin(distance * 0.42 - ripplePhase) * 0.18
      const surfaceNoise =
        Math.sin(column * 0.48 + row * 0.34 - noisePhase) * 0.075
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
        context.fillStyle = palette.shades[side]
        context.fillRect(
          tile.x + extrusion,
          tile.y + extrusion,
          tile.size,
          tile.size
        )
      }
      context.fillStyle = palette.shades[tile.shade]
      context.fillRect(tile.x, tile.y, tile.size, tile.size)

      const edge = Math.max(0.6, cell * 0.055)
      const highlight = clamp(tile.shade + 16, 26, 105)
      const shadow = clamp(tile.shade - 10, 12, 72)
      context.fillStyle = palette.shades[highlight]
      context.fillRect(tile.x, tile.y, tile.size, edge)
      context.fillRect(tile.x, tile.y, edge, tile.size)
      context.fillStyle = palette.shades[shadow]
      context.fillRect(tile.x, tile.y + tile.size - edge, tile.size, edge)
      context.fillRect(tile.x + tile.size - edge, tile.y, edge, tile.size)
    }
  }
}
export { createRenderer, paletteFromTokens }
export const loopDuration = 8000
export const posterTime = 5544
