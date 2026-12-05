/**
 * Renders the backdrop, the content mask and one browser-chrome PNG per
 * `chrome` variant in the manifest.
 * usage: bun render-chrome.ts <video.json> <work-dir>
 */
import { chromium } from "playwright"
import { mkdir, readFile } from "node:fs/promises"
import { dirname, resolve } from "node:path"
import { fileURLToPath, pathToFileURL } from "node:url"

const [manifestPath, workDir] = process.argv.slice(2)
if (!manifestPath || !workDir) throw new Error("usage: bun render-chrome.ts <video.json> <work-dir>")
const manifest = JSON.parse(await readFile(manifestPath, "utf8"))
const out = resolve(workDir, "chrome")
await mkdir(out, { recursive: true })
const here = dirname(fileURLToPath(import.meta.url))
const frame = pathToFileURL(resolve(here, "frame.html")).href
// Repo root is four levels up from .agents/skills/demo-video/scripts.
const dittoFav = pathToFileURL(resolve(here, "../../../../public/icons/round/favicon-64x64.png")).href

const b = await chromium.launch()
const page = await (await b.newContext({ viewport: { width: 1920, height: 1080 } })).newPage()
const shot = async (query: string, file: string, omitBackground = true) => {
  await page.goto(`${frame}?${query}`)
  await page.waitForLoadState("networkidle")
  await page.screenshot({ path: resolve(out, file), omitBackground })
}
await shot("mode=bg", "bg.png", false)
await shot("mode=mask", "mask_full.png", false)
for (const [name, v] of Object.entries(manifest.chrome)) {
  await shot(new URLSearchParams({ mode: "chrome", v: JSON.stringify(v), dittoFav }).toString(), `chrome-${name}.png`)
}
await b.close()
console.log("chrome:", Object.keys(manifest.chrome).join(", "))
