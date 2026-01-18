import { $ } from "bun"

// Directory paths
const baseIconsDir = "public/icons"
const roundIconsDir = `${baseIconsDir}/round`
const squareIconsDir = `${baseIconsDir}/square`
const clearIconsDir = `${baseIconsDir}/clear`
const placeholdersDir = "public/placeholders"
const logosDir = "public/assets/logos"
const originalsDir = "public/assets/originals"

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

console.log(`🎯 Using ultimate high-quality source: ${ultimateSource}`)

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
  // Mask-icon SVG for Safari pinned tabs (potrace creates clean vector paths, ~16KB)
  $`ffmpeg -i ${originalDittoClear} -pix_fmt gray -f image2pipe -vcodec ppm - | potrace -s - -o ${clearIconsDir}/mask-icon.svg`.quiet(),
])

console.log("\n✨ Icon generation completed!")
console.log("🎯 All icons generated from:", ultimateSource)
console.log("\nGenerated icons are organized in:")
console.log(`- ${roundIconsDir} - Android icons & favicons`)
console.log(`- ${squareIconsDir} - Apple touch icons`)
console.log(`- ${clearIconsDir} - Clear background variants`)
console.log(`- ${logosDir} - Logo variants for UI components`)
console.log(`- ${originalsDir} - Original source images`)
