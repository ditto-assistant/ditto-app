/**
 * Renders the backdrop, the content mask and one browser-chrome PNG per
 * `chrome` variant in the manifest. A manifest without `chrome` gets one
 * variant, `default`: an app title bar with the manifest's `title` (else its
 * `slug`), which build.py uses for every scene.
 * usage: bun render-chrome.ts <video.json> <work-dir>
 */
import { chromium } from "playwright"
import { realpathSync } from "node:fs"
import { mkdir, readFile } from "node:fs/promises"
import { dirname, resolve } from "node:path"
import { fileURLToPath, pathToFileURL } from "node:url"

import { writeFileAtomic } from "./atomic-write"
import { confineFile, outputFile } from "./confine"
import { chromeErrors, NAME } from "./manifest-patch"

const [manifestPath, workDir] = process.argv.slice(2)
if (!manifestPath || !workDir) throw new Error("usage: bun render-chrome.ts <video.json> <work-dir>")
const manifest = JSON.parse(await readFile(confineFile(manifestPath, dirname(manifestPath), workDir), "utf8"))
const errors = chromeErrors(manifest.chrome)
if (errors.length) throw new Error(`video.json: ${errors.join("; ")}`)
const variants: Record<string, unknown> =
  manifest.chrome && Object.keys(manifest.chrome).length
    ? manifest.chrome
    : { default: { app: String(manifest.title ?? manifest.slug ?? "Demo").slice(0, 80) } }

await mkdir(workDir, { recursive: true })
const out = resolve(realpathSync(workDir), "chrome")
outputFile(workDir, "chrome", "bg.png")
if (realpathSync(out) !== out) throw new Error(`${out} must not be a link`)

const here = dirname(fileURLToPath(import.meta.url))
const frame = resolve(here, "frame.html")
// The Ditto tab icon and Inter ship with the package (copies of the app's own).
const pageFiles = new Set(
  [
    frame,
    resolve(here, "frame.js"),
    resolve(here, "../assets/ditto-favicon-64.png"),
    resolve(here, "../assets/fonts/inter-latin-wght-normal.woff2"),
    resolve(here, "../assets/fonts/inter-latin-ext-wght-normal.woff2"),
  ].map((f) => realpathSync(f))
)
const isPageFile = (url: string) => {
  try {
    return pageFiles.has(realpathSync(fileURLToPath(url)))
  } catch {
    return false
  }
}

const b = await chromium.launch()
try {
  const ctx = await b.newContext({ viewport: { width: 1920, height: 1080 } })
  ctx.setDefaultTimeout(30_000)
  // The page shows values from the manifest, so it gets its own files only.
  await ctx.route("**/*", (r) => (isPageFile(r.request().url()) ? r.continue() : r.abort()))
  const page = await ctx.newPage()
  const shot = async (mode: string, value: unknown, name: string, omitBackground = true) => {
    if (!NAME.test(name)) throw new Error(`${JSON.stringify(name)} cannot name a picture`)
    await page.goto(pathToFileURL(frame).href)
    await page.evaluate(
      ([mode, value]) =>
        (globalThis as unknown as { renderFrame(mode: unknown, value: unknown): Promise<void> }).renderFrame(mode, value),
      [mode, value] as const
    )
    const file = mode === "chrome" ? `chrome-${name}.png` : mode === "lowerthird" ? `lower-third-${name}.png` : `${name}.png`
    writeFileAtomic(outputFile(workDir, "chrome", file), await page.screenshot({ omitBackground }))
  }
  await shot("bg", null, "bg", false)
  await shot("mask", null, "mask_full", false)
  for (const [name, v] of Object.entries(variants)) await shot("chrome", v, name)
  // A scene's beta lower-third (scenes[].lowerThird), overlaid by build.py.
  for (const sc of manifest.scenes ?? []) {
    if (!sc?.lowerThird || typeof sc.name !== "string") continue
    const text = typeof sc.lowerThird.text === "string" && sc.lowerThird.text.trim() ? sc.lowerThird.text.trim() : "Beta"
    await shot("lowerthird", text, sc.name)
  }
} finally {
  await b.close()
}
console.log("chrome:", Object.keys(variants).join(", "))
