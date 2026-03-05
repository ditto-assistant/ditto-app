import { $ } from "bun"
import { existsSync } from "fs"

// Directory paths
const baseIconsDir = "public/icons"
const roundIconsDir = `${baseIconsDir}/round`
const squareIconsDir = `${baseIconsDir}/square`
const clearIconsDir = `${baseIconsDir}/clear`
const placeholdersDir = "public/placeholders"
const logosDir = "public/assets/logos"
const originalsDir = "public/assets/originals"

// Mobile directories
const androidResDir = "android/app/src/main/res"
const iosAppIconDir = "ios/App/App/Assets.xcassets/AppIcon.appiconset"
const iosSplashDir = "ios/App/App/Assets.xcassets/Splash.imageset"

// Source files
const ultimateSource = `${originalsDir}/heyditto-icon-words.png`
const originalDittoIcon = `${originalsDir}/ditto-icon.png`
const originalDittoClear = `${originalsDir}/ditto-icon-clear.png`
const originalDittoSquare = `${originalsDir}/ditto-icon-square.png`
const originalUserAvatar = `${originalsDir}/user-avatar.png`
const originalDittoAvatar = `${originalsDir}/ditto-avatar.png`
const originalNotFound = `${originalsDir}/not-found.png`
const originalImageLoading = `${originalsDir}/image-loading.png`

// Ensure all directories exist
await $`mkdir -p ${roundIconsDir} ${squareIconsDir} ${clearIconsDir} ${placeholdersDir} ${logosDir}`.quiet()

// Check if the ultimate source exists
if (!(await Bun.file(ultimateSource).exists())) {
  console.error(`Error: Ultimate source file missing: ${ultimateSource}`)
  console.log(
    "Please ensure the heyditto-icon-words.png file exists before running this script."
  )
  process.exit(1)
}

console.log(`Using ultimate high-quality source: ${ultimateSource}`)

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

console.log("Generating all icons in parallel...")

// Run ALL commands in parallel (chaining dependent ones with .then())
await Promise.all([
  // Favicons from ditto icon, then combine into .ico
  Promise.all([
    ffmpeg(originalDittoIcon, "16:16", `${roundIconsDir}/favicon-16x16.png`),
    ffmpeg(originalDittoIcon, "32:32", `${roundIconsDir}/favicon-32x32.png`),
  ]).then(() =>
    $`ffmpeg -i ${roundIconsDir}/favicon-16x16.png -i ${roundIconsDir}/favicon-32x32.png -filter_complex "[0]scale=16:16[16x16];[1]scale=32:32[32x32]" -map "[16x16]" -map "[32x32]" ${roundIconsDir}/favicon.ico -y`.quiet()
  ),
  ffmpeg(originalDittoIcon, "64:64", `${roundIconsDir}/favicon-64x64.png`),

  // Android icons from ditto icon
  ffmpeg(
    originalDittoIcon,
    "192:192",
    `${roundIconsDir}/android-chrome-192x192.png`
  ),
  ffmpeg(
    originalDittoIcon,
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
  (await Bun.file(originalDittoAvatar).exists()) &&
    ffmpegSimple(
      originalDittoAvatar,
      "192:192",
      `${roundIconsDir}/ditto-avatar-192x192.png`
    ),

  // Clear icon
  ffmpeg(
    originalDittoClear,
    "192:192",
    `${clearIconsDir}/ditto-icon-192x192.png`
  ),

  // Apple touch icons from square source
  ffmpeg(
    originalDittoSquare,
    "180:180",
    `${squareIconsDir}/apple-touch-icon.png`
  ),
  ffmpeg(
    originalDittoSquare,
    "180:180",
    `${squareIconsDir}/apple-touch-icon-180x180.png`
  ),
  ffmpeg(
    originalDittoSquare,
    "167:167",
    `${squareIconsDir}/apple-touch-icon-167x167.png`
  ),
  ffmpeg(
    originalDittoSquare,
    "152:152",
    `${squareIconsDir}/apple-touch-icon-152x152.png`
  ),
  ffmpeg(
    originalDittoSquare,
    "512:512",
    `${squareIconsDir}/ditto-icon-512x512.png`
  ),
  ffmpeg(
    originalDittoSquare,
    "1024:1024",
    `${squareIconsDir}/ditto-icon-square.png`
  ),

  // Placeholders (conditional)
  (await Bun.file(originalNotFound).exists()) &&
    ffmpegSimple(
      originalNotFound,
      "192:192",
      `${placeholdersDir}/not-found-192.png`
    ),
  (await Bun.file(originalImageLoading).exists()) &&
    ffmpegSimple(
      originalImageLoading,
      "192:192",
      `${placeholdersDir}/image-loading-192.png`
    ),

  // Logo sizes from ultimate source
  ...[32, 48, 64, 96, 128, 256].map((h) =>
    $`ffmpeg -i ${ultimateSource} -vf scale=-1:${h}:flags=lanczos ${logosDir}/heyditto-icon-words-${h}.png -y`.quiet()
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
  process.exit(0)
}

console.log("\nGenerating mobile app icons...")

// Scale a square icon to an exact size
const scaleSquare = (size: number, output: string) =>
  $`ffmpeg -i ${originalDittoSquare} -vf scale=${size}:${size}:flags=lanczos ${output} -y`.quiet()

// Circular-cropped icon (uses round ditto icon, clips to circle)
const roundIcon = (size: number, output: string) => {
  const vf = `scale=${size}:${size}:flags=lanczos,format=rgba,geq=r='r(X,Y)':g='g(X,Y)':b='b(X,Y)':a='if(lte(hypot(X-(W/2),Y-(H/2)),min(W,H)/2),255,0)'`
  return $`ffmpeg -i ${originalDittoIcon} -vf ${vf} ${output} -y`.quiet()
}

// Adaptive icon foreground: icon scaled to 2/3 safe zone, centered on transparent canvas
const foregroundIcon = (canvasSize: number, output: string) => {
  const safeSize = Math.round((canvasSize * 2) / 3)
  const vf = `scale=${safeSize}:${safeSize}:flags=lanczos,format=rgba,pad=${canvasSize}:${canvasSize}:(ow-iw)/2:(oh-ih)/2:color=0x00000000`
  return $`ffmpeg -i ${originalDittoClear} -vf ${vf} ${output} -y`.quiet()
}

// Splash screen: white background with icon centered at 35% of shorter dimension
const splashScreen = (w: number, h: number, output: string) => {
  const iconSize = Math.round(Math.min(w, h) * 0.35)
  const lavfi = `color=c=white:s=${w}x${h}:r=1`
  const fc = `[1:v]scale=${iconSize}:${iconSize}:flags=lanczos[icon];[0:v][icon]overlay=(W-w)/2:(H-h)/2:shortest=1`
  return $`ffmpeg -f lavfi -i ${lavfi} -i ${originalDittoSquare} -filter_complex ${fc} -frames:v 1 ${output} -y`.quiet()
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
  mobileJobs.push(scaleSquare(1024, `${iosAppIconDir}/AppIcon-512@2x.png`))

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
      $`ffmpeg -f lavfi -i ${iosSplashLavfi} -i ${originalDittoSquare} -filter_complex ${iosSplashFc} -frames:v 1 ${iosSplashDir}/${filename} -y`.quiet()
    )
  }
}

await Promise.all(mobileJobs)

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
