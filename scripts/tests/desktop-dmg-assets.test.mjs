import assert from "node:assert/strict"
import { readFileSync } from "node:fs"
import test from "node:test"
import { PNG } from "pngjs"
import { parse } from "yaml"
import {
  DMG_LAYOUT,
  generateDmgAssets,
  setPngDpi,
} from "../generate-desktop-dmg-assets.mjs"

const PNG_SIGNATURE = Buffer.from([137, 80, 78, 71, 13, 10, 26, 10])

function readPngMetadata(buffer) {
  assert.ok(
    buffer.subarray(0, 8).equals(PNG_SIGNATURE),
    "file must start with PNG signature"
  )
  let width = 0
  let height = 0
  let dpiX = null
  let dpiY = null

  let offset = 8
  while (offset < buffer.length) {
    const length = buffer.readUInt32BE(offset)
    const type = buffer.subarray(offset + 4, offset + 8).toString("ascii")
    const data = buffer.subarray(offset + 8, offset + 8 + length)
    if (type === "IHDR") {
      width = data.readUInt32BE(0)
      height = data.readUInt32BE(4)
    } else if (type === "pHYs") {
      const unit = data.readUInt8(8)
      assert.equal(unit, 1, "pHYs unit must be meters")
      dpiX = data.readUInt32BE(0) * 0.0254
      dpiY = data.readUInt32BE(4) * 0.0254
    }
    offset += 12 + length
  }

  return { width, height, dpiX, dpiY }
}

function parseIcnsChunks(buffer) {
  assert.equal(buffer.subarray(0, 4).toString("ascii"), "icns")
  const chunks = new Map()
  let offset = 8
  while (offset < buffer.length) {
    const type = buffer.subarray(offset, offset + 4).toString("ascii")
    const length = buffer.readUInt32BE(offset + 4)
    chunks.set(type, buffer.subarray(offset + 8, offset + length))
    offset += length
  }
  return chunks
}

test("committed DMG background assets match brand-kit generator output and exact Retina DPI", async () => {
  await generateDmgAssets({ checkOnly: true })

  const meta1x = readPngMetadata(readFileSync(DMG_LAYOUT.background1x))
  assert.equal(meta1x.width, DMG_LAYOUT.windowWidth)
  assert.equal(meta1x.height, DMG_LAYOUT.windowHeight)
  assert.ok(
    meta1x.dpiX !== null && meta1x.dpiX >= 72 && meta1x.dpiX < 72.1,
    `1x DPI must be >= 72 and < 72.1, got ${meta1x.dpiX}`
  )
  assert.equal(meta1x.dpiX, meta1x.dpiY)

  const meta2x = readPngMetadata(readFileSync(DMG_LAYOUT.background2x))
  assert.equal(meta2x.width, DMG_LAYOUT.windowWidth * 2)
  assert.equal(meta2x.height, DMG_LAYOUT.windowHeight * 2)
  assert.ok(
    meta2x.dpiX !== null && meta2x.dpiX >= 144 && meta2x.dpiX < 144.1,
    `2x DPI must be >= 144 and < 144.1 (avoids fractional Finder scrollbar overflow), got ${meta2x.dpiX}`
  )
  assert.equal(meta2x.dpiX, meta2x.dpiY)
})

test("electron-builder.yml dmg config stays synchronized with DMG_LAYOUT", () => {
  const builder = parse(readFileSync("electron-builder.yml", "utf8"))
  assert.ok(builder.dmg, "electron-builder.yml must define a dmg section")
  assert.equal(builder.dmg.title, DMG_LAYOUT.title)
  assert.ok(
    builder.dmg.title.length <= 27,
    "DMG volume title must stay <= 27 chars (macOS alias limit)"
  )
  assert.equal(builder.dmg.format, DMG_LAYOUT.format)
  assert.equal(builder.dmg.iconSize, DMG_LAYOUT.iconSize)
  assert.equal(builder.dmg.iconTextSize, DMG_LAYOUT.iconTextSize)
  assert.equal(builder.dmg.background, DMG_LAYOUT.background1x)
  assert.equal(builder.dmg.badgeIcon, "public/icons/desktop/icon.icns")
  assert.deepEqual(builder.dmg.window, {
    width: DMG_LAYOUT.windowWidth,
    height: DMG_LAYOUT.windowHeight,
  })
  assert.deepEqual(builder.dmg.contents, [
    {
      x: DMG_LAYOUT.appPosition.x,
      y: DMG_LAYOUT.appPosition.y,
      type: "file",
    },
    {
      x: DMG_LAYOUT.applicationsPosition.x,
      y: DMG_LAYOUT.applicationsPosition.y,
      type: "link",
      path: "/Applications",
    },
  ])
})

test("macOS desktop icon.icns contains all 7 resolutions with transparent HIG squircle corners", () => {
  const chunks = parseIcnsChunks(readFileSync("public/icons/desktop/icon.icns"))
  for (const type of ["icp4", "icp5", "icp6", "ic07", "ic08", "ic09", "ic10"]) {
    assert.ok(chunks.has(type), `icon.icns must include ${type}`)
  }

  const largest = PNG.sync.read(chunks.get("ic10"))
  assert.equal(largest.width, 1024)
  assert.equal(largest.height, 1024)

  // Corner pixel (0, 0) must be transparent (macOS HIG margin), while center
  // interior must be opaque.
  const cornerAlpha = largest.data[3]
  assert.equal(
    cornerAlpha,
    0,
    "icon.icns corner must be transparent (macOS squircle padding, not full-bleed square)"
  )
  const centerIdx = (512 * largest.width + 512) * 4
  assert.equal(largest.data[centerIdx + 3], 255)
})

test("setPngDpi rejects non-PNG buffers and stamps exact non-underflowing DPI", () => {
  assert.throws(() => setPngDpi(Buffer.from("not-a-png"), 144))

  const sample = readFileSync(DMG_LAYOUT.background1x)
  const stamped = setPngDpi(sample, 144)
  const meta = readPngMetadata(stamped)
  assert.ok(meta.dpiX >= 144 && meta.dpiX < 144.1)
})
