import { createCanvas, loadImage } from "@napi-rs/canvas"
import { existsSync, mkdirSync, readFileSync, rmSync } from "fs"
import { dirname } from "path"

const baseIconsDir = "public/icons"
const roundIconsDir = `${baseIconsDir}/round`
const squareIconsDir = `${baseIconsDir}/square`
const clearIconsDir = `${baseIconsDir}/clear`
const placeholdersDir = "public/placeholders"

const androidResDir = "android/app/src/main/res"
const iosAppIconDir = "ios/App/App/Assets.xcassets/AppIcon.appiconset"
const iosSplashDir = "ios/App/App/Assets.xcassets/Splash.imageset"

const dittoGlyphSource = "public/assets/v2-onboarding/ditto-glyph.svg"
const userAvatarSource = "public/assets/v2-onboarding/user-avatar.svg"
const neutralBackground = "#f7f7f8"
const iconsOnly = process.argv.includes("--icons-only")

for (const directory of [
  roundIconsDir,
  squareIconsDir,
  clearIconsDir,
  placeholdersDir,
]) {
  mkdirSync(directory, { recursive: true })
}

for (const source of [dittoGlyphSource, userAvatarSource]) {
  if (!existsSync(source)) {
    console.error(`Error: canonical V2 asset missing: ${source}`)
    process.exit(1)
  }
}

// The canonical mark is animated and CSS-variable driven. Native rasterizers
// sample it at t=0 and do not consistently apply its embedded stylesheet, so
// freeze the same geometry in its documented resting state before exporting.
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

const [dittoGlyph, userAvatar] = await Promise.all([
  loadImage(Buffer.from(staticDittoGlyph)),
  loadImage(userAvatarSource),
])

const writePng = async (
  width: number,
  height: number,
  output: string,
  draw: (
    context: ReturnType<ReturnType<typeof createCanvas>["getContext"]>
  ) => void
): Promise<void> => {
  mkdirSync(dirname(output), { recursive: true })
  const canvas = createCanvas(width, height)
  const context = canvas.getContext("2d")
  draw(context)
  await Bun.write(output, canvas.toBuffer("image/png"))
}

const transparentIcon = (
  size: number,
  output: string,
  scale = 1
): Promise<void> => {
  const iconSize = Math.round(size * scale)
  const offset = (size - iconSize) / 2
  return writePng(size, size, output, (context) => {
    context.drawImage(dittoGlyph, offset, offset, iconSize, iconSize)
  })
}

const neutralIcon = (
  size: number,
  output: string,
  scale = 1
): Promise<void> => {
  const iconSize = Math.round(size * scale)
  const offset = (size - iconSize) / 2
  return writePng(size, size, output, (context) => {
    context.fillStyle = neutralBackground
    context.fillRect(0, 0, size, size)
    context.drawImage(dittoGlyph, offset, offset, iconSize, iconSize)
  })
}

const roundIcon = (size: number, output: string): Promise<void> =>
  writePng(size, size, output, (context) => {
    context.save()
    context.beginPath()
    context.arc(size / 2, size / 2, size / 2, 0, Math.PI * 2)
    context.clip()
    context.fillStyle = neutralBackground
    context.fillRect(0, 0, size, size)
    context.drawImage(dittoGlyph, 0, 0, size, size)
    context.restore()
  })

const userIcon = (size: number, output: string): Promise<void> =>
  writePng(size, size, output, (context) => {
    context.drawImage(userAvatar, 0, 0, size, size)
  })

const splashScreen = (
  width: number,
  height: number,
  output: string
): Promise<void> => {
  const iconSize = Math.round(Math.min(width, height) * 0.35)
  return writePng(width, height, output, (context) => {
    context.fillStyle = neutralBackground
    context.fillRect(0, 0, width, height)
    context.drawImage(
      dittoGlyph,
      (width - iconSize) / 2,
      (height - iconSize) / 2,
      iconSize,
      iconSize
    )
  })
}

console.log("Generating monochrome V2 web icons...")

await Promise.all([
  transparentIcon(16, `${roundIconsDir}/favicon-16x16.png`),
  transparentIcon(32, `${roundIconsDir}/favicon-32x32.png`),
  transparentIcon(64, `${roundIconsDir}/favicon-64x64.png`),
  transparentIcon(192, `${roundIconsDir}/android-chrome-192x192.png`),
  transparentIcon(512, `${roundIconsDir}/ditto-icon-512x512.png`),
  transparentIcon(192, `${roundIconsDir}/ditto-avatar-192x192.png`),
  userIcon(192, `${roundIconsDir}/user-avatar-192x192.png`),
  transparentIcon(192, `${clearIconsDir}/ditto-icon-192x192.png`),
  neutralIcon(180, `${squareIconsDir}/apple-touch-icon.png`),
  neutralIcon(180, `${squareIconsDir}/apple-touch-icon-180x180.png`),
  neutralIcon(167, `${squareIconsDir}/apple-touch-icon-167x167.png`),
  neutralIcon(152, `${squareIconsDir}/apple-touch-icon-152x152.png`),
  neutralIcon(512, `${squareIconsDir}/ditto-icon-512x512.png`),
  neutralIcon(1024, `${squareIconsDir}/ditto-icon-square.png`),
  neutralIcon(512, `${squareIconsDir}/ditto-icon-maskable-512x512.png`, 0.8),
  neutralIcon(1024, `${squareIconsDir}/ditto-icon-maskable-1024x1024.png`, 0.8),
  neutralIcon(192, `${placeholdersDir}/not-found-192.png`, 0.62),
  neutralIcon(192, `${placeholdersDir}/image-loading-192.png`, 0.62),
])

// The app no longer references the legacy ICO or themed splash artifact.
rmSync(`${roundIconsDir}/favicon.ico`, { force: true })
rmSync(`${squareIconsDir}/apple-splash-dark.png`, { force: true })

console.log("Web icon generation completed.")

const hasAndroid = existsSync(androidResDir)
const hasIos = existsSync(iosAppIconDir)

if (!hasAndroid && !hasIos) {
  console.log("No native directories found; skipping native icons.")
  process.exit(0)
}

console.log("Generating monochrome V2 native icons...")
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
      neutralIcon(launcher, `${base}/ic_launcher.png`),
      roundIcon(launcher, `${base}/ic_launcher_round.png`),
      transparentIcon(foreground, `${base}/ic_launcher_foreground.png`, 2 / 3)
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
  mobileJobs.push(neutralIcon(1024, `${iosAppIconDir}/AppIcon-512@2x.png`))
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
