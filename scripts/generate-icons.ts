import {
  createCanvas,
  GlobalFonts,
  type Image,
  loadImage,
} from "@napi-rs/canvas"
import { existsSync, mkdirSync, readFileSync } from "fs"
import { dirname } from "path"
import { deflateSync } from "zlib"
import {
  APPLE_SPLASH_MARKER_END,
  APPLE_SPLASH_MARKER_START,
  APPLE_SPLASH_TARGETS,
  appleSplashFileName,
  renderAppleStartupImageLinks,
} from "../src/lib/appleSplashTargets"

const baseIconsDir = "public/icons"
const roundIconsDir = `${baseIconsDir}/round`
const squareIconsDir = `${baseIconsDir}/square`
const clearIconsDir = `${baseIconsDir}/clear`
const splashIconsDir = `${baseIconsDir}/splash`
const placeholdersDir = "public/placeholders"
const brandDir = "public/assets/v2-onboarding"

const androidResDir = "android/app/src/main/res"
const iosAppIconDir = "ios/App/App/Assets.xcassets/AppIcon.appiconset"
const iosSplashDir = "ios/App/App/Assets.xcassets/Splash.imageset"

const dittoGlyphSource = `${brandDir}/ditto-glyph.svg`
const dittoGlyphStatic = `${brandDir}/ditto-glyph-static.svg`
const userAvatarSource = `${brandDir}/user-avatar.svg`
const kitDir = "public/assets/brand-kit"
// The launch app icon is the kit's Tide tile: the sculptural D in Tide dark
// paper-ink on Tide dark paper. Launcher backgrounds and maskable fields take
// their colours from this file, never from a hand-typed hex.
const appIconSource = `${kitDir}/svg/ditto-app-icon-tide-dark.svg`
const symbolSource = `${kitDir}/svg/ditto-symbol-ink.svg`
const wordmarkSource = `${kitDir}/svg/DITTO.svg`
const themeTokens = JSON.parse(
  readFileSync(`${kitDir}/themes-hex.json`, "utf8")
)
const lightField: string = themeTokens.carbon.light["--ditto-canvas"].hex
const darkField: string = themeTokens.carbon.dark["--ditto-canvas"].hex
const lightInk: string = themeTokens.carbon.light["--ditto-ink"].hex
const darkInk: string = themeTokens.carbon.dark["--ditto-ink"].hex

// Keep the assistant's avatar separate from application identity. The kit D
// composition is the only source for launcher icons, favicons and splashes.
const avatarScale = 0.94
const splashScale = 0.24
const skipIndex = process.argv.includes("--skip-index")

const iconsOnly = process.argv.includes("--icons-only")

for (const directory of [
  roundIconsDir,
  squareIconsDir,
  clearIconsDir,
  splashIconsDir,
  placeholdersDir,
]) {
  mkdirSync(directory, { recursive: true })
}

for (const source of [
  dittoGlyphSource,
  userAvatarSource,
  appIconSource,
  symbolSource,
  wordmarkSource,
]) {
  if (!existsSync(source)) {
    console.error(`Error: canonical V2 asset missing: ${source}`)
    process.exit(1)
  }
}

// The canonical mark is animated and CSS-variable driven. Native rasterizers
// sample it at t=0 — where the entrance still holds the body at opacity 0 and
// the outline at stroke-dashoffset 1 — and do not consistently apply its
// embedded stylesheet. Rasterizing it as-authored yields a hollow, dotted
// outline with no paper fill, which is what shipped as the SVG favicon and the
// OpenGraph image. Freeze the documented resting state first.
const staticDittoGlyph = readFileSync(dittoGlyphSource, "utf8")
  .replace(
    '<path class="pd-body"',
    '<path class="pd-body" style="fill:#f6f4ee;opacity:1;animation:none"'
  )
  .replace(
    '<path class="pd-outline pd-ink"',
    '<path class="pd-outline pd-ink" style="fill:none;stroke:#111111;stroke-dasharray:none;stroke-dashoffset:0;animation:none"'
  )
  .replaceAll(
    '<g class="pd-lid',
    '<g style="clip-path:none;animation:none" class="pd-lid'
  )
  .replaceAll(
    '<g class="pd-eyeset',
    '<g style="opacity:1;transform:none;animation:none" class="pd-eyeset'
  )
  .replaceAll(
    '<circle class="pd-eye"',
    '<circle class="pd-eye" style="fill:#111111;opacity:1;animation:none"'
  )
  .replaceAll(
    '<circle class="pd-glint',
    '<circle style="fill:#ffffff;transform:none;animation:none" class="pd-glint'
  )
  .replace(
    '<path class="pd-smile pd-ink"',
    '<path class="pd-smile pd-ink" style="fill:none;stroke:#111111;stroke-dasharray:none;stroke-dashoffset:0;animation:none"'
  )

// An SVG with no width/height rasterizes at its viewBox size — 96x96 — and
// every icon was then a bitmap UPSCALE of that 96px tile: the 1024 maskable
// was a 10.7x blow-up. Pin the intrinsic size to the exact pixel size the
// mark will be drawn at, so each output is a fresh vector render.
const glyphCache = new Map<number, Promise<Image>>()
const glyphAt = (px: number): Promise<Image> => {
  const size = Math.max(1, Math.round(px))
  let pending = glyphCache.get(size)
  if (!pending) {
    pending = loadImage(
      Buffer.from(
        staticDittoGlyph.replace(
          "<svg ",
          `<svg width="${size}" height="${size}" `
        )
      )
    )
    glyphCache.set(size, pending)
  }
  return pending
}

// Explicit output dimensions make each PNG a fresh vector rasterization.
const svgAt = (svg: string, width: number, height = width): Promise<Image> =>
  loadImage(
    Buffer.from(
      svg.replace(/<svg\b[^>]*>/, (tag) =>
        tag
          .replace(/\s(?:width|height)="[^"]*"/g, "")
          .replace("<svg", `<svg width="${width}" height="${height}"`)
      )
    )
  )
const appIconSvg = readFileSync(appIconSource, "utf8")
const symbolSvg = readFileSync(symbolSource, "utf8")
const iconBackground = appIconSvg.match(/<rect[^>]*fill="([^"]+)"/)?.[1]
const iconInk = appIconSvg.match(/<path[^>]*fill="([^"]+)"/)?.[1]
if (!iconBackground || !iconInk)
  throw new Error("The kit app icon must have a solid background and mark.")
const symbolViewBox = symbolSvg
  .match(/viewBox="([^"]+)"/)?.[1]
  .split(/\s+/)
  .map(Number)
if (!symbolViewBox) throw new Error("The kit symbol must have a viewBox.")
const symbolAspect = symbolViewBox[2] / symbolViewBox[3]

const userAvatar = await loadImage(userAvatarSource)

// The mark's true extent inside its 96x96 viewBox, as fractions of the box.
// Measured rather than hard-coded so editing the glyph re-centres the icons
// instead of silently drifting them.
const markBox = await (async () => {
  const probe = 512
  const canvas = createCanvas(probe, probe)
  const context = canvas.getContext("2d")
  context.drawImage(await glyphAt(probe), 0, 0, probe, probe)
  const { data } = context.getImageData(0, 0, probe, probe)
  let minX = probe
  let minY = probe
  let maxX = -1
  let maxY = -1
  for (let y = 0; y < probe; y++) {
    for (let x = 0; x < probe; x++) {
      if (data[(y * probe + x) * 4 + 3] > 8) {
        if (x < minX) minX = x
        if (x > maxX) maxX = x
        if (y < minY) minY = y
        if (y > maxY) maxY = y
      }
    }
  }
  if (maxX < 0) {
    console.error("Error: the frozen glyph rasterized to nothing.")
    process.exit(1)
  }
  return {
    x: minX / probe,
    y: minY / probe,
    width: (maxX + 1 - minX) / probe,
    height: (maxY + 1 - minY) / probe,
  }
})()

type Context = ReturnType<ReturnType<typeof createCanvas>["getContext"]>

const writePng = async (
  width: number,
  height: number,
  output: string,
  draw: (context: Context) => void | Promise<void>
): Promise<void> => {
  mkdirSync(dirname(output), { recursive: true })
  const canvas = createCanvas(width, height)
  const context = canvas.getContext("2d")
  await draw(context)
  await Bun.write(output, canvas.toBuffer("image/png"))
}

/**
 * Draw the mark so its bounding box is centred on (cx, cy) and its longest
 * side measures `box` pixels. The glyph is rasterized at the size it is drawn,
 * never resampled.
 */
const drawAvatar = async (
  context: Context,
  box: number,
  cx: number,
  cy: number
): Promise<void> => {
  const drawSize = box / Math.max(markBox.width, markBox.height)
  const image = await glyphAt(drawSize)
  context.drawImage(
    image,
    cx - (markBox.x + markBox.width / 2) * drawSize,
    cy - (markBox.y + markBox.height / 2) * drawSize,
    drawSize,
    drawSize
  )
}

const drawSymbol = async (
  context: Context,
  height: number,
  cx: number,
  cy: number,
  ink = lightInk
): Promise<void> => {
  const width = height * symbolAspect
  // Recolour only the mark, never the white/black mask that cuts its counter.
  const svg = symbolSvg.replace(/(<path\b[^>]*\bfill=")[^"]+/, `$1${ink}`)
  context.drawImage(
    await svgAt(svg, Math.ceil(width), Math.ceil(height)),
    cx - width / 2,
    cy - height / 2,
    width,
    height
  )
}

const drawAppIcon = async (context: Context, size: number): Promise<void> => {
  context.drawImage(await svgAt(appIconSvg, size), 0, 0, size, size)
}

const appIcon = (
  size: number,
  output: string,
  circular = false
): Promise<void> =>
  writePng(size, size, output, async (context) => {
    if (circular) {
      context.beginPath()
      context.arc(size / 2, size / 2, size / 2, 0, Math.PI * 2)
      context.clip()
    }
    await drawAppIcon(context, size)
  })

/**
 * A maskable icon is cropped by the platform to as little as the inner circle
 * of 80% diameter, which would clip the full-bleed kit composition. Redraw it
 * on the icon's own field with the D sized so its whole bounding box sits
 * inside that safe zone.
 */
const maskableIcon = (size: number, output: string): Promise<void> =>
  writePng(size, size, output, async (context) => {
    context.fillStyle = iconBackground
    context.fillRect(0, 0, size, size)
    await drawSymbol(context, size * 0.52, size / 2, size / 2, iconInk)
  })

const crcTable = Array.from({ length: 256 }, (_, n) => {
  let c = n
  for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1
  return c >>> 0
})
const crc32 = (bytes: Buffer): number => {
  let c = 0xffffffff
  for (const byte of bytes) c = crcTable[(c ^ byte) & 0xff] ^ (c >>> 8)
  return (c ^ 0xffffffff) >>> 0
}
const pngChunk = (type: string, data: Buffer): Buffer => {
  const body = Buffer.concat([Buffer.from(type, "ascii"), data])
  const length = Buffer.alloc(4)
  length.writeUInt32BE(data.length)
  const crc = Buffer.alloc(4)
  crc.writeUInt32BE(crc32(body))
  return Buffer.concat([length, body, crc])
}

/**
 * App Store Connect rejects an app icon that carries an alpha channel
 * (ITMS-90717), and the canvas encoder only writes RGBA. Re-encode the opaque
 * render as 8-bit RGB, failing loudly if any pixel is not fully opaque.
 */
const opaqueAppIcon = async (size: number, output: string): Promise<void> => {
  const canvas = createCanvas(size, size)
  const context = canvas.getContext("2d")
  await drawAppIcon(context, size)
  const { data } = context.getImageData(0, 0, size, size)
  const stride = 1 + size * 3
  const rows = Buffer.alloc(size * stride)
  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      const from = (y * size + x) * 4
      if (data[from + 3] !== 255)
        throw new Error(`${output}: the app icon must be fully opaque`)
      const to = y * stride + 1 + x * 3
      rows[to] = data[from]
      rows[to + 1] = data[from + 1]
      rows[to + 2] = data[from + 2]
    }
  }
  const header = Buffer.alloc(13)
  header.writeUInt32BE(size, 0)
  header.writeUInt32BE(size, 4)
  header.writeUInt8(8, 8) // bit depth
  header.writeUInt8(2, 9) // colour type: RGB, no alpha
  mkdirSync(dirname(output), { recursive: true })
  await Bun.write(
    output,
    Buffer.concat([
      Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
      pngChunk("IHDR", header),
      pngChunk("IDAT", deflateSync(rows, { level: 9 })),
      pngChunk("IEND", Buffer.alloc(0)),
    ])
  )
}

const adaptiveForeground = (size: number, output: string): Promise<void> =>
  writePng(size, size, output, (context) =>
    // Android crops a 108dp layer to 72dp; the mark stays in its 66dp safe zone.
    drawSymbol(context, size * 0.4, size / 2, size / 2, iconInk)
  )

const transparentSymbol = (size: number, output: string): Promise<void> =>
  writePng(size, size, output, (context) =>
    drawSymbol(context, size * 0.9, size / 2, size / 2)
  )

const avatarIcon = (size: number, output: string): Promise<void> =>
  writePng(size, size, output, (context) =>
    drawAvatar(context, size * avatarScale, size / 2, size / 2)
  )

// These are content placeholders, not application branding. Preserve their
// existing assistant illustration and field while regenerating app identity.
const fieldIcon = (size: number, output: string): Promise<void> =>
  writePng(size, size, output, async (context) => {
    context.fillStyle = "#f7f7f8"
    context.fillRect(0, 0, size, size)
    await drawAvatar(context, size * 0.62, size / 2, size / 2)
  })

const userIcon = (size: number, output: string): Promise<void> =>
  writePng(size, size, output, (context) => {
    context.drawImage(userAvatar, 0, 0, size, size)
  })

const splashScreen = (
  width: number,
  height: number,
  output: string,
  field = lightField
): Promise<void> =>
  writePng(width, height, output, async (context) => {
    context.fillStyle = field
    context.fillRect(0, 0, width, height)
    await drawSymbol(
      context,
      Math.min(width, height) * splashScale,
      width / 2,
      height / 2,
      field === darkField ? darkInk : lightInk
    )
  })

/**
 * A .ico is a tiny directory in front of ordinary PNG blobs. Writing it here
 * keeps the toolchain to the one rasterizer we already depend on.
 */
const writeIco = async (output: string, sizes: number[]): Promise<void> => {
  const images = await Promise.all(
    sizes.map(async (size) => {
      const canvas = createCanvas(size, size)
      const context = canvas.getContext("2d")
      await drawAppIcon(context, size)
      return { size, png: canvas.toBuffer("image/png") }
    })
  )
  const header = Buffer.alloc(6)
  header.writeUInt16LE(0, 0) // reserved
  header.writeUInt16LE(1, 2) // type: icon
  header.writeUInt16LE(images.length, 4)

  let offset = 6 + images.length * 16
  const entries: Buffer[] = []
  for (const { size, png } of images) {
    const entry = Buffer.alloc(16)
    entry.writeUInt8(size >= 256 ? 0 : size, 0)
    entry.writeUInt8(size >= 256 ? 0 : size, 1)
    entry.writeUInt8(0, 2) // palette size
    entry.writeUInt8(0, 3) // reserved
    entry.writeUInt16LE(1, 4) // colour planes
    entry.writeUInt16LE(32, 6) // bits per pixel
    entry.writeUInt32LE(png.length, 8)
    entry.writeUInt32LE(offset, 12)
    entries.push(entry)
    offset += png.length
  }
  mkdirSync(dirname(output), { recursive: true })
  await Bun.write(
    output,
    Buffer.concat([header, ...entries, ...images.map((image) => image.png)])
  )
}

// Canvas equivalent of brand-kit recipes/social-card.html, with the app's
// existing memory proposition. Fonts, colours, outlines and grid are vendored
// together so regeneration never depends on a system font or network request.
const openGraphImage = (output: string): Promise<void> =>
  writePng(1200, 630, output, async (context) => {
    for (const face of ["Regular", "Medium", "Bold"]) {
      if (
        !GlobalFonts.registerFromPath(
          `${kitDir}/fonts/print/DittoDisplay31-${face}.ttf`,
          "Ditto Display 3.1"
        )
      )
        throw new Error(`Could not register Ditto Display ${face}`)
    }
    context.fillStyle = lightField
    context.fillRect(0, 0, 1200, 630)
    const gridCanvas = createCanvas(1200, 400)
    const grid = gridCanvas.getContext("2d")
    const wave = await loadImage(
      `${kitDir}/wavegrids/ditto-wavegrid-carbon-light.png`
    )
    const waveHeight = (wave.height * 1200) / wave.width
    grid.drawImage(wave, 0, 400 - waveHeight, 1200, waveHeight)
    grid.globalCompositeOperation = "destination-in"
    const fade = grid.createLinearGradient(0, 0, 0, 400)
    fade.addColorStop(0, "rgba(0, 0, 0, 0)")
    fade.addColorStop(0.7, "rgba(0, 0, 0, 0.55)")
    grid.fillStyle = fade
    grid.fillRect(0, 0, 1200, 400)
    context.drawImage(gridCanvas, 0, 230)
    const wordmark = readFileSync(wordmarkSource, "utf8")
      .replaceAll("currentColor", lightInk)
      .replace(/(<g\b[^>]*\bfill=")[^"]+/, `$1${lightInk}`)
    const wordmarkHeight = (300 * 732) / 3077
    context.drawImage(
      await svgAt(wordmark, 600, Math.round(wordmarkHeight * 2)),
      96,
      84,
      300,
      wordmarkHeight
    )
    context.fillStyle = lightInk
    context.textBaseline = "top"
    context.font = '800 72px "Ditto Display 3.1"'
    context.letterSpacing = "-1.8px"
    context.fillText("Your long-term memory.", 96, 360)
    context.fillStyle = themeTokens.carbon.light["--ditto-muted"].hex
    context.font = '400 28px "Ditto Display 3.1"'
    context.letterSpacing = "0px"
    context.fillText("Across every agent and app you use.", 96, 467)
  })

console.log("Generating V2 web icons...")

// Preserve the resting assistant-avatar asset for avatar consumers. App
// identity and OpenGraph no longer use this illustration.
await Bun.write(
  dittoGlyphStatic,
  `<!-- GENERATED by scripts/generate-icons.ts from ditto-glyph.svg. Do not edit.\n     The resting state of the animated mark, for static rasterizers. -->\n${staticDittoGlyph}`
)

await Promise.all([
  appIcon(16, `${roundIconsDir}/favicon-16x16.png`),
  appIcon(32, `${roundIconsDir}/favicon-32x32.png`),
  appIcon(64, `${roundIconsDir}/favicon-64x64.png`),
  writeIco(`${roundIconsDir}/favicon.ico`, [16, 32, 48]),
  appIcon(192, `${roundIconsDir}/android-chrome-192x192.png`),
  appIcon(512, `${roundIconsDir}/ditto-icon-512x512.png`),
  // Legacy install URLs remain valid for clients with an older manifest.
  appIcon(192, `${roundIconsDir}/ditto-pwa-avatar-192x192.png`),
  appIcon(512, `${roundIconsDir}/ditto-pwa-avatar-512x512.png`),
  avatarIcon(192, `${roundIconsDir}/ditto-avatar-192x192.png`),
  userIcon(192, `${roundIconsDir}/user-avatar-192x192.png`),
  transparentSymbol(192, `${clearIconsDir}/ditto-icon-192x192.png`),
  appIcon(180, `${squareIconsDir}/apple-touch-icon.png`),
  appIcon(180, `${squareIconsDir}/apple-touch-icon-180x180.png`),
  appIcon(167, `${squareIconsDir}/apple-touch-icon-167x167.png`),
  appIcon(152, `${squareIconsDir}/apple-touch-icon-152x152.png`),
  appIcon(512, `${squareIconsDir}/ditto-icon-512x512.png`),
  appIcon(1024, `${squareIconsDir}/ditto-icon-square.png`),
  maskableIcon(512, `${squareIconsDir}/ditto-icon-maskable-512x512.png`),
  maskableIcon(1024, `${squareIconsDir}/ditto-icon-maskable-1024x1024.png`),
  openGraphImage(`${squareIconsDir}/ditto-og-1200x630.png`),
  fieldIcon(192, `${placeholdersDir}/not-found-192.png`),
  fieldIcon(192, `${placeholdersDir}/image-loading-192.png`),
])

// Real iOS launch images, in place of the blown-up home-screen icon iOS
// synthesises when nothing matches. APPLE_SPLASH_TARGETS is the single source
// of truth shared with the <link> block in index.html, written below.
await Promise.all(
  APPLE_SPLASH_TARGETS.flatMap(({ width, height }) =>
    (["light", "dark"] as const).flatMap((scheme) => {
      const field = scheme === "dark" ? darkField : lightField
      return [
        splashScreen(
          width,
          height,
          `${splashIconsDir}/${appleSplashFileName(width, height, scheme)}`,
          field
        ),
        splashScreen(
          height,
          width,
          `${splashIconsDir}/${appleSplashFileName(height, width, scheme)}`,
          field
        ),
      ]
    })
  )
)

// Keep index.html's startup-image links in step with the files just written.
// A hand-maintained block silently rots: a stale or missing href is not an
// error, it just drops the device back to the synthesised splash.
if (!skipIndex) {
  const indexHtmlPath = "index.html"
  const indexHtml = readFileSync(indexHtmlPath, "utf8")
  const blockStart = indexHtml.indexOf(APPLE_SPLASH_MARKER_START)
  const blockEnd = indexHtml.indexOf(APPLE_SPLASH_MARKER_END)
  if (blockStart === -1 || blockEnd === -1) {
    console.error(
      `Error: ${indexHtmlPath} is missing the APPLE-SPLASH markers; cannot write startup-image links.`
    )
    process.exit(1)
  }
  await Bun.write(
    indexHtmlPath,
    indexHtml.slice(0, blockStart) +
      APPLE_SPLASH_MARKER_START +
      "\n" +
      renderAppleStartupImageLinks() +
      "\n    " +
      indexHtml.slice(blockEnd)
  )
}

console.log("Web icon generation completed.")

const hasAndroid = existsSync(androidResDir)
const hasIos = existsSync(iosAppIconDir)

if (!hasAndroid && !hasIos) {
  console.log("No native directories found; skipping native icons.")
  process.exit(0)
}

console.log("Generating V2 native icons...")
const mobileJobs: Promise<void>[] = []

if (hasAndroid) {
  await Bun.write(
    `${androidResDir}/values/ic_launcher_background.xml`,
    `<?xml version="1.0" encoding="utf-8"?>\n<resources>\n    <color name="ic_launcher_background">${iconBackground}</color>\n</resources>\n`
  )

  const mipmapSizes = [
    { dir: "mipmap-mdpi", launcher: 48, foreground: 108 },
    { dir: "mipmap-hdpi", launcher: 72, foreground: 162 },
    { dir: "mipmap-xhdpi", launcher: 96, foreground: 216 },
    { dir: "mipmap-xxhdpi", launcher: 144, foreground: 324 },
    { dir: "mipmap-xxxhdpi", launcher: 192, foreground: 432 },
  ]

  for (const { dir, launcher, foreground } of mipmapSizes) {
    const base = `${androidResDir}/${dir}`
    mobileJobs.push(
      appIcon(launcher, `${base}/ic_launcher.png`),
      appIcon(launcher, `${base}/ic_launcher_round.png`, true),
      // An adaptive foreground is cropped to the inner 72/108 of the layer,
      // so the mark may only occupy that fraction of what is drawn.
      adaptiveForeground(foreground, `${base}/ic_launcher_foreground.png`)
    )
  }

  const splashSizes = iconsOnly
    ? []
    : [
        { dir: "drawable", width: 480, height: 320 },
        { dir: "drawable-port-mdpi", width: 320, height: 480 },
        { dir: "drawable-port-hdpi", width: 480, height: 800 },
        { dir: "drawable-port-xhdpi", width: 720, height: 1280 },
        { dir: "drawable-port-xxhdpi", width: 960, height: 1600 },
        { dir: "drawable-port-xxxhdpi", width: 1280, height: 1920 },
        { dir: "drawable-land-mdpi", width: 480, height: 320 },
        { dir: "drawable-land-hdpi", width: 800, height: 480 },
        { dir: "drawable-land-xhdpi", width: 1280, height: 720 },
        { dir: "drawable-land-xxhdpi", width: 1600, height: 960 },
        { dir: "drawable-land-xxxhdpi", width: 1920, height: 1280 },
      ]

  for (const { dir, width, height } of splashSizes) {
    mobileJobs.push(
      splashScreen(width, height, `${androidResDir}/${dir}/splash.png`)
    )
  }
}

if (hasIos) {
  mobileJobs.push(opaqueAppIcon(1024, `${iosAppIconDir}/AppIcon-512@2x.png`))
  if (!iconsOnly) {
    for (const filename of [
      "splash-2732x2732.png",
      "splash-2732x2732-1.png",
      "splash-2732x2732-2.png",
    ]) {
      mobileJobs.push(splashScreen(2732, 2732, `${iosSplashDir}/${filename}`))
    }
  }
}

await Promise.all(mobileJobs)

console.log("Native icon generation completed.")
