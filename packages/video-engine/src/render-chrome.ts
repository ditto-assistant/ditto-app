/**
 * Renders the backdrop, the content mask and one browser-chrome PNG per
 * `chrome` variant in the manifest. A manifest without `chrome` gets one
 * variant, `default`: an app title bar with the manifest's `title` (else its
 * `slug`), which build.py uses for every scene.
 * usage: bun render-chrome.ts <video.json> <work-dir>
 */
import { chromium } from "playwright"
import { mkdir, readFile } from "node:fs/promises"
import { dirname, resolve } from "node:path"
import { fileURLToPath, pathToFileURL } from "node:url"

const [manifestPath, workDir] = process.argv.slice(2)
if (!manifestPath || !workDir) throw new Error("usage: bun render-chrome.ts <video.json> <work-dir>")
const manifest = JSON.parse(await readFile(manifestPath, "utf8"))
const variants: Record<string, unknown> =
  manifest.chrome && Object.keys(manifest.chrome).length
    ? manifest.chrome
    : { default: { app: String(manifest.title ?? manifest.slug ?? "Demo").slice(0, 80) } }
const out = resolve(workDir, "chrome")
await mkdir(out, { recursive: true })
const here = dirname(fileURLToPath(import.meta.url))
const frame = pathToFileURL(resolve(here, "frame.html")).href
// The Ditto tab icon ships with the package (a copy of the app's 64 px favicon).
const dittoFav = pathToFileURL(resolve(here, "../assets/ditto-favicon-64.png")).href

const b = await chromium.launch()
const page = await (await b.newContext({ viewport: { width: 1920, height: 1080 } })).newPage()
const shot = async (query: string, file: string, omitBackground = true) => {
  await page.goto(`${frame}?${query}`)
  await page.waitForLoadState("networkidle")
  await page.screenshot({ path: resolve(out, file), omitBackground })
}
await shot("mode=bg", "bg.png", false)
await shot("mode=mask", "mask_full.png", false)
for (const [name, v] of Object.entries(variants)) {
  await shot(new URLSearchParams({ mode: "chrome", v: JSON.stringify(v), dittoFav }).toString(), `chrome-${name}.png`)
}
// A scene's beta lower-third (scenes[].lowerThird), overlaid by build.py.
for (const sc of manifest.scenes ?? []) {
  if (!sc?.lowerThird || typeof sc.name !== "string") continue
  const text = typeof sc.lowerThird.text === "string" && sc.lowerThird.text.trim() ? sc.lowerThird.text.trim() : "Beta"
  await shot(new URLSearchParams({ mode: "lowerthird", text }).toString(), `lower-third-${sc.name}.png`)
}
await b.close()
console.log("chrome:", Object.keys(variants).join(", "))
