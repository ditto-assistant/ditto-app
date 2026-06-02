import { spawnSync } from "node:child_process"
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"

const sourceIcon = "public/icons/square/ditto-icon-square.png"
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

if (!existsSync(sourceIcon)) {
  console.error(`Missing desktop icon source: ${sourceIcon}`)
  process.exit(1)
}

function run(command, args) {
  const result = spawnSync(command, args, {
    encoding: "utf8",
    stdio: "pipe",
  })

  if (result.status !== 0) {
    if (result.stdout) process.stdout.write(result.stdout)
    if (result.stderr) process.stderr.write(result.stderr)
    process.exit(result.status ?? 1)
  }
}

function generatePng(source, output, size) {
  run("ffmpeg", [
    "-y",
    "-i",
    source,
    "-vf",
    `scale=${size}:${size}:flags=lanczos`,
    output,
  ])
}

function createIcns(entries, output) {
  const chunks = entries.map(([type, path]) => {
    const image = readFileSync(path)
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
  const images = entries.map(([size, path]) => ({
    image: readFileSync(path),
    size,
  }))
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

const tempDir = mkdtempSync(join(tmpdir(), "ditto-desktop-icons-"))

try {
  const icnsPngs = icnsEntries.map(([type, size]) => {
    const path = join(tempDir, `${type}-${size}.png`)
    generatePng(sourceIcon, path, size)
    return [type, path]
  })

  createIcns(icnsPngs, join(desktopIconsDir, "icon.icns"))
  generatePng(sourceIcon, join(desktopIconsDir, "icon.png"), 512)

  const icoInputs = icoSizes.map((size) => {
    const path = join(tempDir, `ico-${size}.png`)
    generatePng(sourceIcon, path, size)
    return [size, path]
  })

  createIco(icoInputs, join(desktopIconsDir, "icon.ico"))

  console.log(`Generated desktop icons in ${desktopIconsDir}`)
} finally {
  rmSync(tempDir, { force: true, recursive: true })
}
