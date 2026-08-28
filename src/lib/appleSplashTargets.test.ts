import { existsSync, readdirSync, readFileSync } from "node:fs"
import { describe, expect, it } from "vitest"
import {
  APPLE_SPLASH_MARKER_END,
  APPLE_SPLASH_MARKER_START,
  APPLE_SPLASH_TARGETS,
  appleSplashFileNames,
  renderAppleStartupImageLinks,
} from "./appleSplashTargets"

const indexHtml = readFileSync("index.html", "utf8")
const splashDir = "public/icons/splash"

describe("apple startup images", () => {
  it("declares a unique device size + pixel ratio per target", () => {
    const keys = APPLE_SPLASH_TARGETS.map(
      (t) => `${t.deviceWidth}x${t.deviceHeight}@${t.ratio}`
    )
    expect(new Set(keys).size).toBe(keys.length)
  })

  it("keeps every image's aspect ratio consistent with its device", () => {
    for (const t of APPLE_SPLASH_TARGETS) {
      expect(t.width, t.device).toBe(t.deviceWidth * t.ratio)
      expect(t.height, t.device).toBe(t.deviceHeight * t.ratio)
    }
  })

  // The block is written by scripts/generate-icons.ts. If this fails, the
  // target list moved and `bun run generate:icons` has not been re-run — which
  // in production is silent: the device just falls back to the blurry
  // OS-synthesised splash.
  it("matches the generated block in index.html", () => {
    const start = indexHtml.indexOf(APPLE_SPLASH_MARKER_START)
    const end = indexHtml.indexOf(APPLE_SPLASH_MARKER_END)
    expect(start).toBeGreaterThan(-1)
    expect(end).toBeGreaterThan(start)
    const block = indexHtml
      .slice(start + APPLE_SPLASH_MARKER_START.length, end)
      .trim()
    expect(block).toBe(renderAppleStartupImageLinks().trim())
  })

  it("ships exactly the files the links reference", () => {
    const expected = appleSplashFileNames().sort()
    const actual = readdirSync(splashDir)
      .filter((name) => name.endsWith(".png"))
      .sort()
    expect(actual).toEqual(expected)
  })
})

describe("index.html icon references", () => {
  it("points every icon link at a file that exists", () => {
    const hrefs = [
      ...indexHtml.matchAll(
        /(?:href|content)="([^"]*\/(?:icons|assets)\/[^"]+)"/g
      ),
    ]
      .map((match) => match[1])
      .map((href) => href.replace(/^https:\/\/assistant\.heyditto\.ai/, ""))
      .map((href) => href.split("?")[0])
      .filter((href) => href.startsWith("/"))

    expect(hrefs.length).toBeGreaterThan(0)
    const missing = hrefs.filter((href) => !existsSync(`public${href}`))
    expect(missing).toEqual([])
  })

  // The animated mark renders as a hollow dotted outline in any single-frame
  // rasterizer, so favicon and OpenGraph must use the frozen twin.
  it("never uses the animated glyph where a static frame is rendered", () => {
    const staticFrameLinks = [
      ...indexHtml.matchAll(
        /<(?:link|meta)[^>]*(?:rel="(?:icon|alternate icon|apple-touch-icon)"|property="og:image")[^>]*>/g
      ),
    ].map((match) => match[0])

    expect(staticFrameLinks.length).toBeGreaterThan(0)
    for (const tag of staticFrameLinks) {
      expect(tag).not.toContain("ditto-glyph.svg")
    }
  })
})
