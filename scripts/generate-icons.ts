import { createCanvas, type Image, loadImage } from "@napi-rs/canvas"
import { existsSync, mkdirSync, readFileSync } from "fs"
import { dirname } from "path"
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
const liveModeFaceSource = "src/assets/paperditto-live.svg"

// Field colours. These are the two `theme-color` values index.html paints
// before hydration, so an icon or splash sitting on them is continuous with
// the first frame of the app instead of a light square on a dark screen.
const lightField = "#f7f7f8"
const darkField = "#161618"

// How much of a canvas the MARK ITSELF occupies, measured on its real
// bounding box (see markBox below), not on the glyph's 96x96 viewBox — the
// artwork is inset and off-centre inside that viewBox, so scaling the viewBox
// leaves the mark visually high and to the right.
//
//  - `any` icons keep a margin so a launcher's own rounding never bites the
//    outline. They used to be drawn full-bleed and the top folds were clipped.
//  - Installed app icons use their own one-cell wave-grid composition below.
//    Its face scale is reduced for Apple/maskable crops at each call site.
//  - Favicons are 16px of screen. Padding there is spent on nothing, so they
//    run nearly full-bleed.
const anyScale = 0.82
const faviconScale = 0.94
const splashScale = 0.24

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

for (const source of [dittoGlyphSource, userAvatarSource, liveModeFaceSource]) {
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

// The installed-app mark uses the expressive Live Mode face rather than the
// simpler resting glyph. Freeze its reduced-motion state before rasterizing so
// native asset pipelines never capture an entrance frame with missing brows,
// eyes, or paper.
const staticLiveModeFace = readFileSync(liveModeFaceSource, "utf8")
  .replace(
    '<path class="pd-body"',
    '<path class="pd-body" style="fill:#f6f4ee;opacity:1;animation:none"'
  )
  .replace(
    '<path class="pd-outline pd-ink"',
    '<path class="pd-outline pd-ink" style="fill:none;stroke:#111111;stroke-dasharray:none;stroke-dashoffset:0;animation:none"'
  )
  .replaceAll(
    '<path class="pd-brow',
    '<path style="fill:none;stroke:#111111;stroke-dasharray:none;stroke-dashoffset:0;animation:none" class="pd-brow'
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
    '<circle class="pd-glint"',
    '<circle class="pd-glint" style="fill:#ffffff;transform:none;animation:none"'
  )
  .replace(
    '<g class="pd-mouth-wide">',
    '<g class="pd-mouth-wide" style="opacity:1;transform:none;animation:none">'
  )
  .replace(
    '<path class="pd-mouth-o"',
    '<path class="pd-mouth-o" style="opacity:0;animation:none"'
  )
  .replace(
    '<path class="pd-mouth pd-ink"',
    '<path class="pd-mouth pd-ink" style="fill:none;stroke:#111111;stroke-dasharray:none;stroke-dashoffset:0;animation:none"'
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

const liveFaceCache = new Map<number, Promise<Image>>()
const liveFaceAt = (px: number): Promise<Image> => {
  const size = Math.max(1, Math.round(px))
  let pending = liveFaceCache.get(size)
  if (!pending) {
    pending = loadImage(
      Buffer.from(
        staticLiveModeFace.replace(
          "<svg ",
          `<svg width="${size}" height="${size}" `
        )
      )
    )
    liveFaceCache.set(size, pending)
  }
  return pending
}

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
const drawMark = async (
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

const roundedSquare = (
  context: Context,
  x: number,
  y: number,
  size: number,
  radius: number
): void => {
  context.beginPath()
  context.moveTo(x + radius, y)
  context.lineTo(x + size - radius, y)
  context.quadraticCurveTo(x + size, y, x + size, y + radius)
  context.lineTo(x + size, y + size - radius)
  context.quadraticCurveTo(x + size, y + size, x + size - radius, y + size)
  context.lineTo(x + radius, y + size)
  context.quadraticCurveTo(x, y + size, x, y + size - radius)
  context.lineTo(x, y + radius)
  context.quadraticCurveTo(x, y, x + radius, y)
  context.closePath()
}

/** Draw one enlarged, raised cell from the wave-grid material. */
const drawWaveGridTile = (
  context: Context,
  size: number,
  scale = 0.9
): void => {
  const tileSize = size * scale
  const origin = (size - tileSize) / 2
  const radius = tileSize * 0.16
  const gradient = context.createLinearGradient(
    origin,
    origin,
    origin + tileSize,
    origin + tileSize
  )
  gradient.addColorStop(0, "#555557")
  gradient.addColorStop(0.56, "#313133")
  gradient.addColorStop(1, "#1c1c1f")

  context.save()
  context.shadowColor = "rgba(0, 0, 0, 0.48)"
  context.shadowBlur = size * 0.05
  context.shadowOffsetY = size * 0.025
  roundedSquare(context, origin, origin, tileSize, radius)
  context.fillStyle = gradient
  context.fill()
  context.restore()

  roundedSquare(context, origin, origin, tileSize, radius)
  context.strokeStyle = "rgba(255, 255, 255, 0.2)"
  context.lineWidth = Math.max(1, size * 0.006)
  context.stroke()

  roundedSquare(
    context,
    origin + tileSize * 0.045,
    origin + tileSize * 0.045,
    tileSize * 0.91,
    radius * 0.72
  )
  context.strokeStyle = "rgba(255, 255, 255, 0.08)"
  context.lineWidth = Math.max(1, size * 0.004)
  context.stroke()
}

const appIcon = (
  size: number,
  output: string,
  faceScale = 0.64,
  tileScale = 0.9,
  circular = false
): Promise<void> =>
  writePng(size, size, output, async (context) => {
    if (circular) {
      context.beginPath()
      context.arc(size / 2, size / 2, size / 2, 0, Math.PI * 2)
      context.clip()
    }
    context.fillStyle = darkField
    context.fillRect(0, 0, size, size)
    drawWaveGridTile(context, size, tileScale)
    const faceSize = size * faceScale
    const face = await liveFaceAt(faceSize)
    context.drawImage(
      face,
      (size - faceSize) / 2,
      (size - faceSize) / 2,
      faceSize,
      faceSize
    )
  })

const transparentIcon = (
  size: number,
  output: string,
  scale = faviconScale
): Promise<void> =>
  writePng(size, size, output, (context) =>
    drawMark(context, size * scale, size / 2, size / 2)
  )

/**
 * Installed PWA icon: the expressive V2 face on transparency, without the
 * appIcon wave-grid tile. Android will still apply its launcher treatment to
 * an `any` icon, but it no longer receives a second rounded-square backdrop
 * baked into Ditto's artwork.
 */
const transparentPwaAvatar = (size: number, output: string): Promise<void> =>
  writePng(size, size, output, async (context) => {
    const faceSize = size * 0.9
    const face = await liveFaceAt(faceSize)
    context.drawImage(
      face,
      (size - faceSize) / 2,
      (size - faceSize) / 2,
      faceSize,
      faceSize
    )
  })

const fieldIcon = (
  size: number,
  output: string,
  scale = anyScale,
  field = lightField
): Promise<void> =>
  writePng(size, size, output, async (context) => {
    context.fillStyle = field
    context.fillRect(0, 0, size, size)
    await drawMark(context, size * scale, size / 2, size / 2)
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
    await drawMark(
      context,
      Math.min(width, height) * splashScale,
      width / 2,
      height / 2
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
      await drawMark(context, size * faviconScale, size / 2, size / 2)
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

const openGraphImage = (output: string): Promise<void> =>
  writePng(1200, 630, output, async (context) => {
    context.fillStyle = lightField
    context.fillRect(0, 0, 1200, 630)
    await drawMark(context, 320, 600, 315)
  })

console.log("Generating V2 web icons...")

// The static twin of the animated mark, for every consumer that renders a
// single frame: the SVG favicon, OpenGraph, and anything embedding the file
// without a running stylesheet.
await Bun.write(
  dittoGlyphStatic,
  `<!-- GENERATED by scripts/generate-icons.ts from ditto-glyph.svg. Do not edit.\n     The resting state of the animated mark, for static rasterizers. -->\n${staticDittoGlyph}`
)

await Promise.all([
  transparentIcon(16, `${roundIconsDir}/favicon-16x16.png`),
  transparentIcon(32, `${roundIconsDir}/favicon-32x32.png`),
  transparentIcon(64, `${roundIconsDir}/favicon-64x64.png`),
  writeIco(`${roundIconsDir}/favicon.ico`, [16, 32, 48]),
  appIcon(192, `${roundIconsDir}/android-chrome-192x192.png`, 0.6),
  appIcon(512, `${roundIconsDir}/ditto-icon-512x512.png`),
  transparentPwaAvatar(192, `${roundIconsDir}/ditto-pwa-avatar-192x192.png`),
  transparentPwaAvatar(512, `${roundIconsDir}/ditto-pwa-avatar-512x512.png`),
  transparentIcon(192, `${roundIconsDir}/ditto-avatar-192x192.png`),
  userIcon(192, `${roundIconsDir}/user-avatar-192x192.png`),
  transparentIcon(192, `${clearIconsDir}/ditto-icon-192x192.png`),
  appIcon(180, `${squareIconsDir}/apple-touch-icon.png`, 0.62),
  appIcon(180, `${squareIconsDir}/apple-touch-icon-180x180.png`, 0.62),
  appIcon(167, `${squareIconsDir}/apple-touch-icon-167x167.png`, 0.62),
  appIcon(152, `${squareIconsDir}/apple-touch-icon-152x152.png`, 0.62),
  appIcon(512, `${squareIconsDir}/ditto-icon-512x512.png`),
  appIcon(1024, `${squareIconsDir}/ditto-icon-square.png`),
  appIcon(512, `${squareIconsDir}/ditto-icon-maskable-512x512.png`, 0.5, 0.78),
  appIcon(
    1024,
    `${squareIconsDir}/ditto-icon-maskable-1024x1024.png`,
    0.5,
    0.78
  ),
  openGraphImage(`${squareIconsDir}/ditto-og-1200x630.png`),
  fieldIcon(192, `${placeholdersDir}/not-found-192.png`, 0.62),
  fieldIcon(192, `${placeholdersDir}/image-loading-192.png`, 0.62),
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
      appIcon(launcher, `${base}/ic_launcher.png`, 0.62),
      appIcon(launcher, `${base}/ic_launcher_round.png`, 0.56, 0.82, true),
      // An adaptive foreground is cropped to the inner 72/108 of the layer,
      // so the mark may only occupy that fraction of what is drawn.
      appIcon(foreground, `${base}/ic_launcher_foreground.png`, 0.36, 0.58)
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
  mobileJobs.push(appIcon(1024, `${iosAppIconDir}/AppIcon-512@2x.png`, 0.62))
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
