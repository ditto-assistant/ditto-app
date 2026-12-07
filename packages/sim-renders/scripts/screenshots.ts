/**
 * Light and dark screenshots of every render, for review.
 *
 *   bun packages/sim-renders/scripts/screenshots.ts <out-dir>
 *
 * Each render is loaded with page.setContent and every network request is
 * aborted and counted: a render that tries to load anything fails the run.
 */

import { mkdir } from "node:fs/promises"
import { resolve } from "node:path"
import { chromium } from "playwright"
import { RENDER_KINDS, renderHTML, type RenderKind } from "../src/index"

const out = resolve(process.argv[2] ?? "sim-renders-screenshots")
await mkdir(out, { recursive: true })

const extra: {
  name: string
  kind: RenderKind
  params: Record<string, unknown>
}[] = [
  {
    name: "stripe-checkout-success",
    kind: "stripe-checkout",
    params: { state: "success" },
  },
]
const shots = [
  ...(Object.keys(RENDER_KINDS) as RenderKind[]).map((kind) => ({
    name: kind,
    kind,
    params: {},
  })),
  ...extra,
]

const browser = await chromium.launch()
let requests = 0
try {
  for (const theme of ["light", "dark"] as const) {
    const ctx = await browser.newContext({
      viewport: { width: 1600, height: 900 },
      colorScheme: theme,
      deviceScaleFactor: 1,
    })
    await ctx.route("**/*", (route) => {
      requests++
      console.error(`network request: ${route.request().url()}`)
      return route.abort()
    })
    const page = await ctx.newPage()
    for (const s of shots) {
      await page.setContent(renderHTML(s.kind, s.params as never))
      const file = `${out}/${s.name}-${theme}.png`
      await page.screenshot({ path: file })
      console.log(file)
    }
    await ctx.close()
  }
} finally {
  await browser.close()
}
if (requests) {
  console.error(
    `${requests} network request(s): renders must be self-contained`
  )
  process.exit(1)
}
