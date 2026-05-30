import { $ } from "bun"
import { existsSync, mkdtempSync, rmSync } from "fs"
import { tmpdir } from "os"
import { join } from "path"

// Directory paths
const baseIconsDir = "public/icons"
const roundIconsDir = `${baseIconsDir}/round`
const squareIconsDir = `${baseIconsDir}/square`
const clearIconsDir = `${baseIconsDir}/clear`
const placeholdersDir = "public/placeholders"
const originalsDir = "public/assets/originals"

// Mobile directories
const androidResDir = "android/app/src/main/res"
const iosAppIconDir = "ios/App/App/Assets.xcassets/AppIcon.appiconset"
const iosSplashDir = "ios/App/App/Assets.xcassets/Splash.imageset"

// Source files
const paperDittoSource = `${originalsDir}/paperditto.svg`
const originalUserAvatar = `${originalsDir}/user-avatar.png`
const notFoundSource = `${originalsDir}/not-found.png`
const imageLoadingSource = `${originalsDir}/image-loading.png`

// Ensure all directories exist
await $`mkdir -p ${roundIconsDir} ${squareIconsDir} ${clearIconsDir} ${placeholdersDir}`.quiet()

// Check if the Paper Ditto source exists
if (!(await Bun.file(paperDittoSource).exists())) {
  console.error(`Error: Paper Ditto source file missing: ${paperDittoSource}`)
  console.log(
    "Please ensure the paperditto.svg file exists before running this script."
  )
  process.exit(1)
}

try {
  await $`rsvg-convert --version`.quiet()
} catch {
  console.error(
    "Error: rsvg-convert is required to generate icons from paperditto.svg."
  )
  console.log("Install librsvg, then rerun bun run generate:icons.")
  process.exit(1)
}

console.log(`Using Paper Ditto source: ${paperDittoSource}`)

const tempDir = mkdtempSync(join(tmpdir(), "ditto-icons-"))
const paperDittoRaster = `${tempDir}/paperditto-2048.png`

await $`rsvg-convert -w 2048 -h 2048 ${paperDittoSource} -o ${paperDittoRaster}`.quiet()

// Helper to run ffmpeg with common flags
const ffmpeg = (
  input: string,
  scale: string,
  output: string,
  flags = "lanczos"
) =>
  $`ffmpeg -i ${input} -vf scale=${scale}:flags=${flags} ${output} -y`.quiet()

const ffmpegSimple = (input: string, scale: string, output: string) =>
  $`ffmpeg -i ${input} -vf scale=${scale} ${output} -y`.quiet()

const opaqueCenteredIcon = (
  input: string,
  canvasSize: number,
  iconSize: number,
  output: string,
  background = "0xf6f4ee"
) => {
  const lavfi = `color=c=${background}:s=${canvasSize}x${canvasSize}:r=1`
  const fc = `[1:v]scale=${iconSize}:${iconSize}:flags=lanczos[icon];[0:v][icon]overlay=(W-w)/2:(H-h)/2:shortest=1,format=rgb24`
  return $`ffmpeg -f lavfi -i ${lavfi} -i ${input} -filter_complex ${fc} -frames:v 1 ${output} -y`.quiet()
}

const maskableWebIcon = (size: number, output: string) => {
  const safeDiameter = Math.round(size * 0.8)
  return opaqueCenteredIcon(paperDittoRaster, size, safeDiameter, output)
}

console.log("Generating all icons in parallel...")

// Run ALL commands in parallel (chaining dependent ones with .then())
await Promise.all([
  // Favicons from ditto icon, then combine into .ico
  Promise.all([
    ffmpeg(paperDittoRaster, "16:16", `${roundIconsDir}/favicon-16x16.png`),
    ffmpeg(paperDittoRaster, "32:32", `${roundIconsDir}/favicon-32x32.png`),
  ]).then(() =>
    $`ffmpeg -i ${roundIconsDir}/favicon-16x16.png -i ${roundIconsDir}/favicon-32x32.png -filter_complex "[0]scale=16:16[16x16];[1]scale=32:32[32x32]" -map "[16x16]" -map "[32x32]" ${roundIconsDir}/favicon.ico -y`.quiet()
  ),
  ffmpeg(paperDittoRaster, "64:64", `${roundIconsDir}/favicon-64x64.png`),

  // Android icons from ditto icon
  ffmpeg(
    paperDittoRaster,
    "192:192",
    `${roundIconsDir}/android-chrome-192x192.png`
  ),
  ffmpeg(
    paperDittoRaster,
    "512:512",
    `${roundIconsDir}/ditto-icon-512x512.png`
  ),

  // Avatars (conditional)
  (await Bun.file(originalUserAvatar).exists()) &&
    ffmpegSimple(
      originalUserAvatar,
      "192:192",
      `${roundIconsDir}/user-avatar-192x192.png`
    ),
  ffmpegSimple(
    paperDittoRaster,
    "192:192",
    `${roundIconsDir}/ditto-avatar-192x192.png`
  ),

  // Clear icon
  ffmpeg(
    paperDittoRaster,
    "192:192",
    `${clearIconsDir}/ditto-icon-192x192.png`
  ),

  // Apple touch icons from square source
  ffmpeg(paperDittoRaster, "180:180", `${squareIconsDir}/apple-touch-icon.png`),
  ffmpeg(
    paperDittoRaster,
    "180:180",
    `${squareIconsDir}/apple-touch-icon-180x180.png`
  ),
  ffmpeg(
    paperDittoRaster,
    "167:167",
    `${squareIconsDir}/apple-touch-icon-167x167.png`
  ),
  ffmpeg(
    paperDittoRaster,
    "152:152",
    `${squareIconsDir}/apple-touch-icon-152x152.png`
  ),
  ffmpeg(
    paperDittoRaster,
    "512:512",
    `${squareIconsDir}/ditto-icon-512x512.png`
  ),
  ffmpeg(
    paperDittoRaster,
    "1024:1024",
    `${squareIconsDir}/ditto-icon-square.png`
  ),
  maskableWebIcon(512, `${squareIconsDir}/ditto-icon-maskable-512x512.png`),
  maskableWebIcon(1024, `${squareIconsDir}/ditto-icon-maskable-1024x1024.png`),

  // Placeholders
  ffmpegSimple(
    (await Bun.file(notFoundSource).exists())
      ? notFoundSource
      : paperDittoRaster,
    "192:192",
    `${placeholdersDir}/not-found-192.png`
  ),
  ffmpegSimple(
    (await Bun.file(imageLoadingSource).exists())
      ? imageLoadingSource
      : paperDittoRaster,
    "192:192",
    `${placeholdersDir}/image-loading-192.png`
  ),
])

console.log("\n✨ Web icon generation completed!")

// ==========================================
// MOBILE APP ICONS (Android + iOS)
// ==========================================

const hasAndroid = existsSync(androidResDir)
const hasIos = existsSync(iosAppIconDir)

if (!hasAndroid && !hasIos) {
  console.log("\nNo mobile directories found, skipping mobile icon generation.")
  rmSync(tempDir, { recursive: true, force: true })
  process.exit(0)
}

console.log("\nGenerating mobile app icons...")

// Scale a square icon to an exact size
const scaleSquare = (size: number, output: string) =>
  $`ffmpeg -i ${paperDittoRaster} -vf scale=${size}:${size}:flags=lanczos ${output} -y`.quiet()

// iOS app icons must be fully opaque; App Store Connect rejects PNGs with alpha.
const opaqueSquareIcon = (
  size: number,
  output: string,
  background = "0xf6f4ee"
) => opaqueCenteredIcon(paperDittoRaster, size, size, output, background)

// Circular-cropped icon (uses round ditto icon, clips to circle)
const roundIcon = (size: number, output: string) => {
  const vf = `scale=${size}:${size}:flags=lanczos,format=rgba,geq=r='r(X,Y)':g='g(X,Y)':b='b(X,Y)':a='if(lte(hypot(X-(W/2),Y-(H/2)),min(W,H)/2),255,0)'`
  return $`ffmpeg -i ${paperDittoRaster} -vf ${vf} ${output} -y`.quiet()
}

// Adaptive icon foreground: icon scaled to 2/3 safe zone, centered on transparent canvas
const foregroundIcon = (canvasSize: number, output: string) => {
  const safeSize = Math.round((canvasSize * 2) / 3)
  const vf = `scale=${safeSize}:${safeSize}:flags=lanczos,format=rgba,pad=${canvasSize}:${canvasSize}:(ow-iw)/2:(oh-ih)/2:color=0x00000000`
  return $`ffmpeg -i ${paperDittoRaster} -vf ${vf} ${output} -y`.quiet()
}

// Splash screen: white background with icon centered at 35% of shorter dimension
const splashScreen = (w: number, h: number, output: string) => {
  const iconSize = Math.round(Math.min(w, h) * 0.35)
  const lavfi = `color=c=white:s=${w}x${h}:r=1`
  const fc = `[1:v]scale=${iconSize}:${iconSize}:flags=lanczos[icon];[0:v][icon]overlay=(W-w)/2:(H-h)/2:shortest=1`
  return $`ffmpeg -f lavfi -i ${lavfi} -i ${paperDittoRaster} -filter_complex ${fc} -frames:v 1 ${output} -y`.quiet()
}

const mobileJobs: Promise<unknown>[] = []

if (hasAndroid) {
  // Android mipmap app icons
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
      scaleSquare(launcher, `${base}/ic_launcher.png`),
      roundIcon(launcher, `${base}/ic_launcher_round.png`),
      foregroundIcon(foreground, `${base}/ic_launcher_foreground.png`)
    )
  }

  // Android splash screens (portrait + landscape per density)
  const splashSizes = [
    { dir: "drawable", w: 480, h: 320 },
    { dir: "drawable-port-mdpi", w: 320, h: 480 },
    { dir: "drawable-port-hdpi", w: 480, h: 800 },
    { dir: "drawable-port-xhdpi", w: 720, h: 1280 },
    { dir: "drawable-port-xxhdpi", w: 960, h: 1600 },
    { dir: "drawable-port-xxxhdpi", w: 1280, h: 1920 },
    { dir: "drawable-land-mdpi", w: 480, h: 320 },
    { dir: "drawable-land-hdpi", w: 800, h: 480 },
    { dir: "drawable-land-xhdpi", w: 1280, h: 720 },
    { dir: "drawable-land-xxhdpi", w: 1600, h: 960 },
    { dir: "drawable-land-xxxhdpi", w: 1920, h: 1280 },
  ]

  for (const { dir, w, h } of splashSizes) {
    mobileJobs.push(splashScreen(w, h, `${androidResDir}/${dir}/splash.png`))
  }
}

if (hasIos) {
  // iOS app icon: single 1024x1024 (AppIcon-512@2x)
  mobileJobs.push(opaqueSquareIcon(1024, `${iosAppIconDir}/AppIcon-512@2x.png`))

  // iOS splash screens: 2732x2732 at 1x/2x/3x (all same image, Capacitor convention)
  const iosSplashSize = 2732
  const iosSplashIconSize = Math.round(iosSplashSize * 0.35)
  const iosSplashLavfi = `color=c=white:s=${iosSplashSize}x${iosSplashSize}:r=1`
  const iosSplashFc = `[1:v]scale=${iosSplashIconSize}:${iosSplashIconSize}:flags=lanczos[icon];[0:v][icon]overlay=(W-w)/2:(H-h)/2:shortest=1`

  for (const filename of [
    "splash-2732x2732.png",
    "splash-2732x2732-1.png",
    "splash-2732x2732-2.png",
  ]) {
    mobileJobs.push(
      $`ffmpeg -f lavfi -i ${iosSplashLavfi} -i ${paperDittoRaster} -filter_complex ${iosSplashFc} -frames:v 1 ${iosSplashDir}/${filename} -y`.quiet()
    )
  }
}

await Promise.all(mobileJobs)

rmSync(tempDir, { recursive: true, force: true })

console.log("✨ Mobile icon generation completed!")
if (hasAndroid) {
  console.log(
    `- ${androidResDir}/mipmap-*/  (ic_launcher, ic_launcher_round, ic_launcher_foreground)`
  )
  console.log(`- ${androidResDir}/drawable*/  (splash screens)`)
}
if (hasIos) {
  console.log(`- ${iosAppIconDir}/  (AppIcon-512@2x.png)`)
  console.log(`- ${iosSplashDir}/  (splash-2732x2732*.png)`)
}
