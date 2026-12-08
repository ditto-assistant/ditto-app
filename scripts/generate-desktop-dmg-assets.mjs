// Generate Retina (1x + @2x) branded macOS DMG background artwork directly
// from Ditto's vendored brand-kit assets (public/assets/brand-kit/).
//
// Design constraints backed by macOS Finder behavior:
// - Finder always draws icon labels ("Ditto.app", "Applications") in black when
//   a custom background image is set, even in Dark Mode. Using Ditto's Tide
//   Light palette (#e0eef5 canvas, #021829 ink, #385061 muted, #002e56 action,
//   #9bbac9 rule) keeps labels legible in both Light and Dark Mode while
//   preserving unmistakable Ditto brand identity.
// - electron-builder's dmg-builder merges the 1x (660x400 @ 72 DPI) and @2x
//   (1320x800 @ 144 DPI) PNGs via `tiffutil -cathidpicheck` into a multi-rep
//   TIFF and sizes the Finder window from the 1x dimensions (660x400 pt).
// - Bottom 59pt stays clear of text/icons so macOS Path Bar, Status Bar, and
//   rounded window corners never clip content.
import { createCanvas, GlobalFonts, loadImage } from "@napi-rs/canvas"
import { createHash } from "node:crypto"
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs"
import { join } from "node:path"
import { pathToFileURL } from "node:url"
import { PNG } from "pngjs"

export const DMG_LAYOUT = Object.freeze({
  windowWidth: 660,
  windowHeight: 400,
  iconSize: 128,
  iconTextSize: 13,
  appPosition: Object.freeze({ x: 180, y: 216 }),
  applicationsPosition: Object.freeze({ x: 480, y: 216 }),
  title: "Ditto",
  format: "ULFO",
  palette: "tide.light",
  outputDir: "desktop/installer",
  background1x: "desktop/installer/dmg-background.png",
  background2x: "desktop/installer/dmg-background@2x.png",
  manifestPath: "desktop/installer/manifest.json",
})

const KIT_DIR = "public/assets/brand-kit"
const TOKENS_PATH = `${KIT_DIR}/themes-hex.json`
const WORDMARK_PATH = `${KIT_DIR}/svg/DITTO.svg`
const WAVEGRID_PATH = `${KIT_DIR}/wavegrids/ditto-wavegrid-tide-light.png`
const FONT_REGULAR_PATH = `${KIT_DIR}/fonts/print/DittoDisplay31-Regular.ttf`
const FONT_MEDIUM_PATH = `${KIT_DIR}/fonts/print/DittoDisplay31-Medium.ttf`
const BRAND_INPUT_FILES = [
  TOKENS_PATH,
  WORDMARK_PATH,
  WAVEGRID_PATH,
  FONT_REGULAR_PATH,
  FONT_MEDIUM_PATH,
]

function sha256(buffer) {
  return createHash("sha256").update(buffer).digest("hex")
}

// Skia/FreeType font hinting and PNG compression differ slightly between macOS
// (CoreText) and Linux CI (FreeType), so cross-platform verification compares
// exact input SHA-256 manifests plus decoded RGBA pixel similarity instead of
// raw PNG bytes.
function maxMeanChannelDiff(actualBuffer, expectedBuffer) {
  const actual = PNG.sync.read(actualBuffer)
  const expected = PNG.sync.read(expectedBuffer)
  if (actual.width !== expected.width || actual.height !== expected.height) {
    throw new Error(
      `Dimension mismatch: actual ${actual.width}x${actual.height} != expected ${expected.width}x${expected.height}`
    )
  }
  let totalDiff = 0
  for (let i = 0; i < actual.data.length; i++) {
    totalDiff += Math.abs(actual.data[i] - expected.data[i])
  }
  return totalDiff / actual.data.length
}

const PNG_SIGNATURE = Buffer.from([137, 80, 78, 71, 13, 10, 26, 10])
const CRC32_TABLE = (() => {
  const table = new Uint32Array(256)
  for (let i = 0; i < 256; i++) {
    let c = i
    for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1
    table[i] = c >>> 0
  }
  return table
})()

function crc32(buffer) {
  let c = 0xffffffff
  for (let i = 0; i < buffer.length; i++) {
    c = CRC32_TABLE[(c ^ buffer[i]) & 0xff] ^ (c >>> 8)
  }
  return (c ^ 0xffffffff) >>> 0
}

// Stamp a PNG pHYs chunk with an exact DPI (>= requested DPI, avoiding
// fractional <144 DPI rounding that triggers Finder scrollbars).
export function setPngDpi(pngBuffer, dpi) {
  if (!pngBuffer.subarray(0, 8).equals(PNG_SIGNATURE)) {
    throw new Error("Expected a valid PNG buffer")
  }
  const pixelsPerMeter = Math.ceil(dpi / 0.0254)
  const physData = Buffer.alloc(9)
  physData.writeUInt32BE(pixelsPerMeter, 0)
  physData.writeUInt32BE(pixelsPerMeter, 4)
  physData.writeUInt8(1, 8) // unit = meter

  const type = Buffer.from("pHYs", "ascii")
  const length = Buffer.alloc(4)
  length.writeUInt32BE(physData.length, 0)
  const crc = Buffer.alloc(4)
  crc.writeUInt32BE(crc32(Buffer.concat([type, physData])), 0)
  const physChunk = Buffer.concat([length, type, physData, crc])

  const chunks = [PNG_SIGNATURE]
  let offset = 8
  let inserted = false

  while (offset < pngBuffer.length) {
    const chunkLen = pngBuffer.readUInt32BE(offset)
    const chunkType = pngBuffer
      .subarray(offset + 4, offset + 8)
      .toString("ascii")
    const chunkEnd = offset + 12 + chunkLen
    const chunk = pngBuffer.subarray(offset, chunkEnd)

    if (chunkType !== "pHYs") {
      chunks.push(chunk)
      if (chunkType === "IHDR" && !inserted) {
        chunks.push(physChunk)
        inserted = true
      }
    }
    offset = chunkEnd
  }

  return Buffer.concat(chunks)
}

function hexToRgba(hex, alpha) {
  const clean = hex.replace(/^#/, "")
  const r = parseInt(clean.slice(0, 2), 16)
  const g = parseInt(clean.slice(2, 4), 16)
  const b = parseInt(clean.slice(4, 6), 16)
  return `rgba(${r}, ${g}, ${b}, ${alpha})`
}

function traceRoundedRect(ctx, x, y, w, h, r) {
  ctx.beginPath()
  ctx.moveTo(x + r, y)
  ctx.lineTo(x + w - r, y)
  ctx.quadraticCurveTo(x + w, y, x + w, y + r)
  ctx.lineTo(x + w, y + h - r)
  ctx.quadraticCurveTo(x + w, y + h, x + w - r, y + h)
  ctx.lineTo(x + r, y + h)
  ctx.quadraticCurveTo(x, y + h, x, y + h - r)
  ctx.lineTo(x, y + r)
  ctx.quadraticCurveTo(x, y, x + r, y)
  ctx.closePath()
}

function loadBrandAssets() {
  for (const file of [
    TOKENS_PATH,
    WORDMARK_PATH,
    WAVEGRID_PATH,
    FONT_REGULAR_PATH,
    FONT_MEDIUM_PATH,
  ]) {
    if (!existsSync(file)) {
      throw new Error(`Missing canonical brand-kit asset: ${file}`)
    }
  }

  const tokens = JSON.parse(readFileSync(TOKENS_PATH, "utf8"))
  const tideLight = tokens.tide?.light
  if (!tideLight) {
    throw new Error(`Missing tide.light tokens in ${TOKENS_PATH}`)
  }

  const role = (name) => {
    const value = tideLight[name]?.hex
    if (!value) throw new Error(`Missing brand-kit token ${name}`)
    return value
  }

  const colors = {
    canvas: role("--ditto-canvas"),
    surface: role("--ditto-surface"),
    raised: role("--ditto-raised"),
    ink: role("--ditto-ink"),
    muted: role("--ditto-muted"),
    rule: role("--ditto-rule"),
    action: role("--ditto-action"),
  }

  const wordmarkSvg = readFileSync(WORDMARK_PATH, "utf8").replace(
    /fill="#[0-9a-fA-F]{6}"/,
    `fill="${colors.ink}"`
  )

  return {
    colors,
    wordmarkBuffer: Buffer.from(wordmarkSvg, "utf8"),
    wavegridBuffer: readFileSync(WAVEGRID_PATH),
  }
}

function registerBrandFonts() {
  GlobalFonts.registerFromPath(FONT_REGULAR_PATH, "Ditto Display 3.1")
  GlobalFonts.registerFromPath(FONT_MEDIUM_PATH, "Ditto Display 3.1 Medium")
}

async function renderBackground(scale, assets) {
  const width = DMG_LAYOUT.windowWidth * scale
  const height = DMG_LAYOUT.windowHeight * scale
  const canvas = createCanvas(width, height)
  const ctx = canvas.getContext("2d")
  ctx.imageSmoothingEnabled = true
  ctx.imageSmoothingQuality = "high"

  const { colors } = assets

  // 1. Flat Tide Light brand-kit canvas (calm, luminous, black Finder labels stay >15:1 contrast).
  ctx.fillStyle = colors.canvas
  ctx.fillRect(0, 0, width, height)

  // 2. Subtle Tide Light dimensional wavegrid softly fading along the lower edge,
  //    mirroring brand-kit/recipes/social-card.html without adding noise behind labels.
  const wavegrid = await loadImage(assets.wavegridBuffer)
  const waveLayer = createCanvas(width, height)
  const wctx = waveLayer.getContext("2d")
  wctx.imageSmoothingEnabled = true
  wctx.imageSmoothingQuality = "high"

  const targetWaveHeight = Math.round(210 * scale)
  const waveAspect = wavegrid.width / wavegrid.height
  const drawWaveWidth = Math.max(
    width,
    Math.round(targetWaveHeight * waveAspect)
  )
  const drawWaveX = Math.round((width - drawWaveWidth) / 2)
  const drawWaveY = height - targetWaveHeight
  wctx.globalAlpha = 0.82
  wctx.drawImage(
    wavegrid,
    drawWaveX,
    drawWaveY,
    drawWaveWidth,
    targetWaveHeight
  )

  // Soft vertical alpha mask so the wavegrid emerges cleanly across the lower floor.
  wctx.globalCompositeOperation = "destination-in"
  const maskGrad = wctx.createLinearGradient(
    0,
    Math.round(210 * scale),
    0,
    height
  )
  maskGrad.addColorStop(0, "rgba(0, 0, 0, 0)")
  maskGrad.addColorStop(0.45, "rgba(0, 0, 0, 0.55)")
  maskGrad.addColorStop(1, "rgba(0, 0, 0, 1)")
  wctx.fillStyle = maskGrad
  wctx.fillRect(0, 0, width, height)
  ctx.drawImage(waveLayer, 0, 0)

  // 3. Top brand mark: exact outlined hybrid DITTO wordmark (once, unpaired).
  const wordmark = await loadImage(assets.wordmarkBuffer)
  const wordmarkW = 104 * scale
  const wordmarkH = wordmarkW * (732 / 3077)
  const wordmarkX = (width - wordmarkW) / 2
  const wordmarkY = 38 * scale
  ctx.drawImage(wordmark, wordmarkX, wordmarkY, wordmarkW, wordmarkH)

  // 4. Concise sentence-case instruction in Ditto Display 3.1 (muted Tide role).
  ctx.fillStyle = colors.muted
  ctx.font = `${13.5 * scale}px "Ditto Display 3.1"`
  ctx.textAlign = "center"
  ctx.textBaseline = "middle"
  ctx.fillText("Drag Ditto to Applications", width / 2, 84 * scale)

  // 5. Subtle hairline divider separating header from the icon drop stage.
  ctx.strokeStyle = hexToRgba(colors.rule, 0.45)
  ctx.lineWidth = 1 * scale
  ctx.beginPath()
  ctx.moveTo(60 * scale, 112 * scale)
  ctx.lineTo((DMG_LAYOUT.windowWidth - 60) * scale, 112 * scale)
  ctx.stroke()

  // 6. Quiet architectural drop target behind the Applications folder slot,
  //    proportioned to the macOS folder silhouette with clear room above the label.
  const dropW = 144 * scale
  const dropH = 126 * scale
  const dropX = DMG_LAYOUT.applicationsPosition.x * scale - dropW / 2
  const dropY = DMG_LAYOUT.applicationsPosition.y * scale - dropH / 2
  ctx.save()
  traceRoundedRect(ctx, dropX, dropY, dropW, dropH, 26 * scale)
  ctx.fillStyle = hexToRgba(colors.surface, 0.52)
  ctx.fill()
  ctx.setLineDash([5 * scale, 5 * scale])
  ctx.strokeStyle = hexToRgba(colors.rule, 0.78)
  ctx.lineWidth = 1.25 * scale
  ctx.stroke()
  ctx.restore()

  // 7. Refined directional arrow centered horizontally between the two icons.
  const arrowCenterX =
    ((DMG_LAYOUT.appPosition.x + DMG_LAYOUT.applicationsPosition.x) / 2) * scale
  const arrowY = DMG_LAYOUT.appPosition.y * scale
  const halfShaft = 28 * scale
  const headSize = 9 * scale

  ctx.save()
  ctx.strokeStyle = hexToRgba(colors.action, 0.78)
  ctx.lineWidth = 2.4 * scale
  ctx.lineCap = "round"
  ctx.lineJoin = "round"

  // Shaft
  ctx.beginPath()
  ctx.moveTo(arrowCenterX - halfShaft, arrowY)
  ctx.lineTo(arrowCenterX + halfShaft, arrowY)
  ctx.stroke()

  // Chevron head
  ctx.beginPath()
  ctx.moveTo(arrowCenterX + halfShaft - headSize, arrowY - headSize)
  ctx.lineTo(arrowCenterX + halfShaft, arrowY)
  ctx.lineTo(arrowCenterX + halfShaft - headSize, arrowY + headSize)
  ctx.stroke()
  ctx.restore()

  return setPngDpi(canvas.toBuffer("image/png"), 72 * scale)
}

export async function generateDmgAssets({ checkOnly = false } = {}) {
  registerBrandFonts()
  const assets = loadBrandAssets()

  const png1x = await renderBackground(1, assets)
  const png2x = await renderBackground(2, assets)
  const inputHashes = Object.fromEntries(
    BRAND_INPUT_FILES.map((file) => [file, sha256(readFileSync(file))])
  )

  if (checkOnly) {
    if (!existsSync(DMG_LAYOUT.manifestPath)) {
      throw new Error(
        `Missing DMG asset manifest: ${DMG_LAYOUT.manifestPath}. Run: bun run generate:desktop-dmg-assets`
      )
    }
    const manifest = JSON.parse(readFileSync(DMG_LAYOUT.manifestPath, "utf8"))
    if (
      JSON.stringify(manifest.inputs) !== JSON.stringify(inputHashes) ||
      JSON.stringify(manifest.colors) !== JSON.stringify(assets.colors) ||
      JSON.stringify(manifest.layout) !== JSON.stringify(DMG_LAYOUT)
    ) {
      throw new Error(
        "DMG installer brand-kit inputs or layout changed. Run: bun run generate:desktop-dmg-assets"
      )
    }
    for (const [key, file, rendered] of [
      ["background1x", DMG_LAYOUT.background1x, png1x],
      ["background2x", DMG_LAYOUT.background2x, png2x],
    ]) {
      if (!existsSync(file)) {
        throw new Error(`Missing DMG background asset: ${file}`)
      }
      const actual = readFileSync(file)
      if (sha256(actual) !== manifest.outputs?.[key]?.sha256) {
        throw new Error(
          `DMG background asset ${file} does not match ${DMG_LAYOUT.manifestPath}. Run: bun run generate:desktop-dmg-assets`
        )
      }
      const meanDiff = maxMeanChannelDiff(actual, rendered)
      if (meanDiff > 2.0) {
        throw new Error(
          `DMG background asset ${file} visually diverges from generator output (mean channel diff ${meanDiff.toFixed(2)}). Run: bun run generate:desktop-dmg-assets`
        )
      }
    }
    return { png1x, png2x }
  }

  mkdirSync(DMG_LAYOUT.outputDir, { recursive: true })
  writeFileSync(DMG_LAYOUT.background1x, png1x)
  writeFileSync(DMG_LAYOUT.background2x, png2x)
  const manifest = {
    layout: DMG_LAYOUT,
    colors: assets.colors,
    inputs: inputHashes,
    outputs: {
      background1x: {
        path: DMG_LAYOUT.background1x,
        width: DMG_LAYOUT.windowWidth,
        height: DMG_LAYOUT.windowHeight,
        dpi: 72,
        sha256: sha256(png1x),
      },
      background2x: {
        path: DMG_LAYOUT.background2x,
        width: DMG_LAYOUT.windowWidth * 2,
        height: DMG_LAYOUT.windowHeight * 2,
        dpi: 144,
        sha256: sha256(png2x),
      },
    },
  }
  writeFileSync(
    DMG_LAYOUT.manifestPath,
    JSON.stringify(manifest, null, 2) + "\n"
  )
  return { png1x, png2x, manifest }
}

if (
  process.argv[1] &&
  import.meta.url === pathToFileURL(process.argv[1]).href
) {
  const checkOnly = process.argv.includes("--check")
  await generateDmgAssets({ checkOnly })
  console.log(
    checkOnly
      ? "Desktop DMG installer assets are up to date."
      : `Generated macOS DMG installer assets in ${join(DMG_LAYOUT.outputDir)}`
  )
}
