import { createCanvas, loadImage } from "@napi-rs/canvas"
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs"
import { join } from "node:path"

const sourceIcon = "public/icons/desktop/source.png"
const desktopIconsDir = "public/icons/desktop"

const icnsEntries = [
  ["icp4", 16],
  ["icp5", 32],
  ["icp6", 64],
  ["ic07", 128],
  ["ic08", 256],
  ["ic09", 512],
  ["ic10", 1024],
]

const icoSizes = [16, 32, 48, 64, 128, 256]

// Apple macOS HIG app icon template geometry on a 1024x1024 canvas:
// 824x824 continuous superellipse centered with 100px optical margin and a
// subtle downward ambient shadow so Ditto.app matches native macOS Dock and
// Finder proportions instead of rendering as an oversized full-bleed square.
const MASTER_SIZE = 1024
const MAC_SQUIRCLE_SIZE = 824
const MAC_SQUIRCLE_OFFSET = (MASTER_SIZE - MAC_SQUIRCLE_SIZE) / 2
const MAC_SQUIRCLE_EXPONENT = 5

if (!existsSync(sourceIcon)) {
  console.error(`Missing desktop icon source: ${sourceIcon}`)
  process.exit(1)
}

function traceSuperellipse(ctx, x, y, width, height, exponent, steps = 256) {
  const rx = width / 2
  const ry = height / 2
  const cx = x + rx
  const cy = y + ry
  const power = 2 / exponent

  ctx.beginPath()
  for (let i = 0; i <= steps; i++) {
    const theta = (i / steps) * Math.PI * 2
    const cos = Math.cos(theta)
    const sin = Math.sin(theta)
    const px = cx + Math.sign(cos) * Math.pow(Math.abs(cos), power) * rx
    const py = cy + Math.sign(sin) * Math.pow(Math.abs(sin), power) * ry
    if (i === 0) ctx.moveTo(px, py)
    else ctx.lineTo(px, py)
  }
  ctx.closePath()
}

function renderMacMasterIcon(sourceImage) {
  const canvas = createCanvas(MASTER_SIZE, MASTER_SIZE)
  const ctx = canvas.getContext("2d")
  ctx.imageSmoothingEnabled = true
  ctx.imageSmoothingQuality = "high"

  // Subtle macOS HIG ambient drop shadow underneath the squircle tile.
  ctx.save()
  ctx.shadowColor = "rgba(0, 0, 0, 0.28)"
  ctx.shadowBlur = 28
  ctx.shadowOffsetX = 0
  ctx.shadowOffsetY = 12
  traceSuperellipse(
    ctx,
    MAC_SQUIRCLE_OFFSET,
    MAC_SQUIRCLE_OFFSET,
    MAC_SQUIRCLE_SIZE,
    MAC_SQUIRCLE_SIZE,
    MAC_SQUIRCLE_EXPONENT
  )
  ctx.fillStyle = "#08090c"
  ctx.fill()
  ctx.restore()

  // Clip the canonical brand-kit square master into the macOS squircle.
  ctx.save()
  traceSuperellipse(
    ctx,
    MAC_SQUIRCLE_OFFSET,
    MAC_SQUIRCLE_OFFSET,
    MAC_SQUIRCLE_SIZE,
    MAC_SQUIRCLE_SIZE,
    MAC_SQUIRCLE_EXPONENT
  )
  ctx.clip()
  ctx.drawImage(
    sourceImage,
    MAC_SQUIRCLE_OFFSET,
    MAC_SQUIRCLE_OFFSET,
    MAC_SQUIRCLE_SIZE,
    MAC_SQUIRCLE_SIZE
  )
  ctx.restore()

  // Crisp 1.5px inner rim highlight so dark tiles stay distinct on dark Docks.
  ctx.save()
  traceSuperellipse(
    ctx,
    MAC_SQUIRCLE_OFFSET + 1,
    MAC_SQUIRCLE_OFFSET + 1,
    MAC_SQUIRCLE_SIZE - 2,
    MAC_SQUIRCLE_SIZE - 2,
    MAC_SQUIRCLE_EXPONENT
  )
  ctx.strokeStyle = "rgba(255, 255, 255, 0.14)"
  ctx.lineWidth = 2
  ctx.stroke()
  ctx.restore()

  return canvas
}

function resizeToPngBuffer(sourceDrawable, size) {
  const canvas = createCanvas(size, size)
  const ctx = canvas.getContext("2d")
  ctx.imageSmoothingEnabled = true
  ctx.imageSmoothingQuality = "high"
  ctx.drawImage(sourceDrawable, 0, 0, size, size)
  return canvas.toBuffer("image/png")
}

function createIcns(entries, output) {
  const chunks = entries.map(([type, image]) => {
    const chunk = Buffer.alloc(8 + image.length)
    chunk.write(type, 0, 4, "ascii")
    chunk.writeUInt32BE(chunk.length, 4)
    image.copy(chunk, 8)
    return chunk
  })

  const header = Buffer.alloc(8)
  header.write("icns", 0, 4, "ascii")
  header.writeUInt32BE(
    header.length + chunks.reduce((total, chunk) => total + chunk.length, 0),
    4
  )

  writeFileSync(output, Buffer.concat([header, ...chunks]))
}

function createIco(entries, output) {
  const images = entries.map(([size, image]) => ({ image, size }))
  const headerSize = 6
  const entrySize = 16
  const imageStartOffset = headerSize + images.length * entrySize
  const header = Buffer.alloc(headerSize + images.length * entrySize)

  header.writeUInt16LE(0, 0)
  header.writeUInt16LE(1, 2)
  header.writeUInt16LE(images.length, 4)

  let imageOffset = imageStartOffset
  for (const [index, { image, size }] of images.entries()) {
    const entryOffset = headerSize + index * entrySize
    header.writeUInt8(size >= 256 ? 0 : size, entryOffset)
    header.writeUInt8(size >= 256 ? 0 : size, entryOffset + 1)
    header.writeUInt8(0, entryOffset + 2)
    header.writeUInt8(0, entryOffset + 3)
    header.writeUInt16LE(1, entryOffset + 4)
    header.writeUInt16LE(32, entryOffset + 6)
    header.writeUInt32LE(image.length, entryOffset + 8)
    header.writeUInt32LE(imageOffset, entryOffset + 12)
    imageOffset += image.length
  }

  writeFileSync(
    output,
    Buffer.concat([header, ...images.map(({ image }) => image)])
  )
}

mkdirSync(desktopIconsDir, { recursive: true })

const sourceImage = await loadImage(readFileSync(sourceIcon))
const macMasterCanvas = renderMacMasterIcon(sourceImage)
const macMasterImage = await loadImage(macMasterCanvas.toBuffer("image/png"))

const icnsPngs = icnsEntries.map(([type, size]) => [
  type,
  resizeToPngBuffer(macMasterImage, size),
])
createIcns(icnsPngs, join(desktopIconsDir, "icon.icns"))

writeFileSync(
  join(desktopIconsDir, "icon.png"),
  resizeToPngBuffer(sourceImage, 512)
)

const icoInputs = icoSizes.map((size) => [
  size,
  resizeToPngBuffer(sourceImage, size),
])
createIco(icoInputs, join(desktopIconsDir, "icon.ico"))

console.log(`Generated desktop icons in ${desktopIconsDir}`)
