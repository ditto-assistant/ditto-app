import { describe, expect, test } from "bun:test"
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs"
import { tmpdir } from "node:os"
import { join, resolve } from "node:path"

import { chromiumInstalled } from "./chromium"
import { parseArgs } from "./cli"
import {
  formatLintReport,
  lintProject,
  parseColorLightness,
  readImageDimensions,
  resolveFilmMount,
} from "./lint"

const BIN = resolve(import.meta.dir, "../bin/video-engine")
const EXAMPLES = resolve(
  import.meta.dir,
  "../../../.agents/skills/demo-video/examples"
)

// Minimal valid 1x1 PNG (67 bytes) with configurable width/height patched in IHDR.
function makePng(width = 400, height = 300): Buffer {
  // Valid 1x1 transparent PNG
  const base = Buffer.from(
    "89504e470d0a1a0a0000000d49484452000000010000000108060000001f15c4890000000a49444154789c63000100000500010d0a2db40000000049454e44ae426082",
    "hex"
  )
  // Patch IHDR width/height for static header tests when not decoding pixels in Chromium
  if (width === 1 && height === 1) return base
  const buf = Buffer.from(base)
  buf.writeUInt32BE(width, 16)
  buf.writeUInt32BE(height, 20)
  return buf
}

function makeTempDir(prefix = "video-engine-lint-"): string {
  return mkdtempSync(join(tmpdir(), prefix))
}

interface FixtureLift {
  name: string
  w: number
  h: number
  parts?: Record<string, { x: number; y: number; w: number; h: number }>
  states?: number
  validPng?: boolean
}

function writeProjectFixture(
  dir: string,
  opts: {
    manifest: Record<string, unknown>
    html?: string
    lifts?: FixtureLift[]
    extraFiles?: Record<string, string | Buffer>
  }
) {
  writeFileSync(
    join(dir, "video.json"),
    `${JSON.stringify(opts.manifest, null, 2)}\n`
  )
  if (opts.html !== undefined) {
    writeFileSync(join(dir, "film.html"), opts.html)
  }
  if (opts.lifts?.length) {
    const liftsDir = join(dir, "lifts")
    mkdirSync(liftsDir, { recursive: true })
    for (const l of opts.lifts) {
      const meta = {
        w: l.w,
        h: l.h,
        bg: "#ffffff",
        radius: 16,
        parts: l.parts ?? {},
        ...(l.states ? { states: l.states } : {}),
      }
      writeFileSync(join(liftsDir, `${l.name}.json`), JSON.stringify(meta))
      const png = l.validPng ? makePng(1, 1) : makePng(l.w, l.h)
      if (l.states) {
        for (let i = 0; i < l.states; i++) {
          writeFileSync(join(liftsDir, `${l.name}.${i}.png`), png)
        }
      } else {
        writeFileSync(join(liftsDir, `${l.name}.png`), png)
      }
    }
  }
  if (opts.extraFiles) {
    for (const [rel, content] of Object.entries(opts.extraFiles)) {
      const full = join(dir, rel)
      mkdirSync(resolve(full, ".."), { recursive: true })
      writeFileSync(full, content)
    }
  }
}

function cli(...args: string[]) {
  const r = Bun.spawnSync([BIN, ...args], { stdout: "pipe", stderr: "pipe" })
  return {
    code: r.exitCode,
    stdout: r.stdout.toString(),
    stderr: r.stderr.toString(),
  }
}

describe("lint helpers", () => {
  test("parseColorLightness handles hex, rgb, hsl, oklch, and named colors", () => {
    expect(parseColorLightness("#ffffff")).toBeCloseTo(1, 2)
    expect(parseColorLightness("#000000")).toBeCloseTo(0, 2)
    expect(parseColorLightness("oklch(94% 0.018 230)")).toBeCloseTo(0.94, 2)
    expect(parseColorLightness("oklch(0.18 0.06 244)")).toBeCloseTo(0.18, 2)
    expect(parseColorLightness("rgb(0, 17, 40)")!).toBeLessThan(0.3)
    expect(parseColorLightness("hsl(200, 10%, 90%)")).toBeCloseTo(0.9, 2)
    expect(parseColorLightness("white")).toBeCloseTo(1, 2)
    expect(parseColorLightness("transparent")).toBeNull()
  })

  test("readImageDimensions parses PNG and SVG headers", () => {
    const dir = makeTempDir()
    try {
      const pngPath = join(dir, "sample.png")
      writeFileSync(pngPath, makePng(640, 360))
      expect(readImageDimensions(pngPath)).toEqual({ width: 640, height: 360 })

      const svgPath = join(dir, "wordmark.svg")
      writeFileSync(
        svgPath,
        '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 5010 732"></svg>'
      )
      expect(readImageDimensions(svgPath)).toEqual({ width: 5010, height: 732 })
    } finally {
      rmSync(dir, { recursive: true, force: true })
    }
  })

  test("resolveFilmMount enforces mount containment", () => {
    const mounts = { "/": "/p", "/work/": "/w" }
    expect(resolveFilmMount("/film.html", mounts)).toBe("/p/film.html")
    expect(resolveFilmMount("/work/lifts/a.png", mounts)).toBe("/w/lifts/a.png")
    expect(resolveFilmMount("/work/../../etc/passwd", mounts)).toBeNull()
  })
})

describe("lintProject checks", () => {
  test("passes a clean launch-film fixture in sub-second time", async () => {
    const dir = makeTempDir()
    try {
      writeProjectFixture(dir, {
        manifest: {
          output: "clean.mp4",
          film: { bpm: 120 },
          vo: { intro: "Say it once.", close: "Try HeyDitto." },
          scenes: [
            { name: "intro", vo: "intro", voOffset: 0.3 },
            { name: "close", vo: "close", voOffset: 0.3 },
          ],
        },
        html: `<!doctype html>
<html>
  <head>
    <link rel="stylesheet" href="/engine/film.css" />
    <style>.center { left: 0; right: 0; text-align: center; }</style>
  </head>
  <body>
    <main id="film">
      <section data-scene="intro" data-beats="6" data-ditto-theme="tide" data-ditto-mode="light">
        <h1 style="left: 120px; top: 260px">Say it once.</h1>
        <div data-lift="card" data-width="760" data-tilt="-2" data-at="0.2" style="left: 1020px; top: 220px"></div>
        <i data-cursor="card.send" data-name="Maya"></i>
      </section>
      <section data-scene="close" data-beats="6" data-in="fade" data-ditto-theme="tide" data-ditto-mode="dark">
        <h1 class="center" style="top: 320px; font-size: 148px">HeyDitto</h1>
        <p class="center" data-rise data-at="0.4" style="top: 560px; font-size: 52px">Make a free account at heyditto.ai</p>
      </section>
    </main>
  </body>
</html>`,
        lifts: [
          {
            name: "card",
            w: 380,
            h: 260,
            parts: { send: { x: 280, y: 200, w: 72, h: 36 } },
          },
        ],
      })

      const report = await lintProject({
        manifestPath: join(dir, "video.json"),
        workDir: dir,
      })
      expect(report.pass).toBe(true)
      expect(report.mode).toBe("static")
      expect(report.counts.errors).toBe(0)
      expect(report.counts.warnings).toBe(0)
      expect(report.counts.scenes).toBe(2)
      expect(report.durationSec).toBe(6)
      expect(report.elapsedMs).toBeLessThan(500)
      expect(formatLintReport(report)).toContain(
        "PASS: 0 error(s), 0 warning(s)"
      )
    } finally {
      rmSync(dir, { recursive: true, force: true })
    }
  })

  test("catches viewport clipping (clip_violation) and respects data-bleed", async () => {
    const dir = makeTempDir()
    try {
      writeProjectFixture(dir, {
        manifest: {
          output: "clip.mp4",
          film: { bpm: 120 },
          scenes: [{ name: "s1" }, { name: "s2" }],
        },
        html: `<!doctype html><html><body><main id="film">
          <section data-scene="s1" data-beats="6" data-ditto-mode="light">
            <h1 style="left: 1550px; top: 180px">Way too far right</h1>
            <div data-lift="tall" data-width="600" style="left: 120px; top: 760px"></div>
          </section>
          <section data-scene="s2" data-beats="6" data-ditto-mode="dark">
            <h1 style="left: 120px; top: 240px">Bleed allowed</h1>
            <div data-lift="tall" data-width="600" data-bleed style="left: 1450px; top: -180px"></div>
          </section>
        </main></body></html>`,
        lifts: [{ name: "tall", w: 300, h: 250 }],
      })

      const report = await lintProject({
        manifestPath: join(dir, "video.json"),
        workDir: dir,
      })
      expect(report.pass).toBe(false)
      const clips = report.findings.filter((f) => f.code === "clip_violation")
      expect(clips.length).toBe(2)
      expect(clips.every((f) => f.scene === "s1")).toBe(true)
      expect(clips.some((f) => f.element?.includes("Way too far right"))).toBe(
        true
      )
      expect(clips.some((f) => f.element?.includes('lift "tall"'))).toBe(true)
    } finally {
      rmSync(dir, { recursive: true, force: true })
    }
  })

  test("catches caption-safe intrusion on 1920x1080 (>864px) and 1080x1350 (>1080px)", async () => {
    const dir = makeTempDir()
    try {
      writeProjectFixture(dir, {
        manifest: {
          output: "caption.mp4",
          film: { bpm: 120 },
          scenes: [{ name: "low" }],
        },
        html: `<!doctype html><html><body><main id="film">
          <section data-scene="low" data-beats="6" data-ditto-mode="light">
            <h1 style="left: 120px; top: 780px">Too low for captions</h1>
          </section>
        </main></body></html>`,
      })

      const hd = await lintProject({
        manifestPath: join(dir, "video.json"),
        workDir: dir,
        viewport: { width: 1920, height: 1080 },
      })
      expect(hd.viewport.captionSafeY).toBe(864)
      expect(hd.findings.some((f) => f.code === "caption_safe")).toBe(true)

      // On 1080x1350, caption-safe is 1080px so y=780..910 is safe vertically
      // (though the wide headline may clip horizontally at 1080px).
      const portrait = await lintProject({
        manifestPath: join(dir, "video.json"),
        workDir: dir,
        viewport: { width: 1080, height: 1350 },
      })
      expect(portrait.viewport.captionSafeY).toBe(1080)
      expect(portrait.findings.some((f) => f.code === "caption_safe")).toBe(
        false
      )
      expect(portrait.findings.some((f) => f.code === "clip_violation")).toBe(
        true
      )

      // Now place CTA below 1080px on 1080x1350
      writeFileSync(
        join(dir, "film.html"),
        `<!doctype html><html><body><main id="film">
          <section data-scene="low" data-beats="6" data-ditto-mode="light">
            <p style="left: 80px; top: 1060px; font-size: 48px">CTA under captions</p>
          </section>
        </main></body></html>`
      )
      const portraitLow = await lintProject({
        manifestPath: join(dir, "video.json"),
        workDir: dir,
        viewport: { width: 1080, height: 1350 },
      })
      expect(portraitLow.findings.some((f) => f.code === "caption_safe")).toBe(
        true
      )
    } finally {
      rmSync(dir, { recursive: true, force: true })
    }
  })

  test("catches element overlap between headline/CTA and lifted cards", async () => {
    const dir = makeTempDir()
    try {
      writeProjectFixture(dir, {
        manifest: {
          output: "overlap.mp4",
          film: { bpm: 120 },
          scenes: [{ name: "collide" }],
        },
        html: `<!doctype html><html><body><main id="film">
          <section data-scene="collide" data-beats="6" data-ditto-mode="light">
            <h1 style="left: 120px; top: 240px">Colliding headline</h1>
            <p style="left: 140px; top: 290px">Competing subtitle</p>
            <div data-lift="card" data-width="700" style="left: 420px; top: 200px"></div>
          </section>
        </main></body></html>`,
        lifts: [{ name: "card", w: 350, h: 250 }],
      })

      const report = await lintProject({
        manifestPath: join(dir, "video.json"),
        workDir: dir,
      })
      expect(report.pass).toBe(false)
      const overlaps = report.findings.filter(
        (f) => f.code === "overlap_violation"
      )
      expect(overlaps.length).toBeGreaterThanOrEqual(2)
      expect(
        overlaps.some(
          (f) =>
            f.element?.includes("Colliding headline") &&
            f.element?.includes('lift "card"')
        )
      ).toBe(true)
      expect(
        overlaps.some(
          (f) =>
            f.element?.includes("Colliding headline") &&
            f.element?.includes("Competing subtitle")
        )
      ).toBe(true)
    } finally {
      rmSync(dir, { recursive: true, force: true })
    }
  })

  test("catches motion strobe, rapid dark/light flashes, short holds, and excessive jumps", async () => {
    const dir = makeTempDir()
    try {
      writeProjectFixture(dir, {
        manifest: {
          output: "strobe.mp4",
          film: { bpm: 180 },
          scenes: [
            { name: "f1" },
            { name: "f2" },
            { name: "f3" },
            { name: "f4" },
            { name: "jerk" },
          ],
        },
        html: `<!doctype html><html><body><main id="film">
          <section data-scene="f1" data-beats="1" data-ditto-mode="light">
            <h1 style="left: 120px; top: 200px">Flash 1</h1>
          </section>
          <section data-scene="f2" data-beats="1" data-in="cut" data-ditto-mode="dark">
            <h1 style="left: 120px; top: 200px">Flash 2</h1>
          </section>
          <section data-scene="f3" data-beats="1" data-in="cut" data-ditto-mode="light">
            <h1 style="left: 120px; top: 200px">Flash 3</h1>
          </section>
          <section data-scene="f4" data-beats="1" data-in="cut" data-ditto-mode="dark">
            <h1 style="left: 120px; top: 200px">Flash 4</h1>
          </section>
          <section data-scene="jerk" data-beats="9" data-in="fade" data-drift="2.1" data-ditto-mode="dark">
            <div data-lift="spin" data-width="400" data-tilt="95" style="left: 120px; top: 200px"></div>
            <div data-rise data-at="0.1" style="position: absolute; left: 900px; top: 100px; width: 700px; height: 900px; overflow: hidden">
              <img data-pan="0,-2400" data-at="0.3" data-dur="0.25" src="/work/lifts/scroll.png" style="width: 700px" />
            </div>
          </section>
        </main></body></html>`,
        lifts: [{ name: "spin", w: 200, h: 150 }],
        extraFiles: { "lifts/scroll.png": makePng(700, 3000) },
      })

      const report = await lintProject({
        manifestPath: join(dir, "video.json"),
        workDir: dir,
      })
      expect(report.pass).toBe(false)
      const strobes = report.findings.filter((f) => f.code === "strobe_risk")
      expect(
        strobes.some((f) => f.message.includes("minimum readable hold"))
      ).toBe(true)
      expect(
        strobes.some((f) => f.message.includes("rapid dark/light stage flash"))
      ).toBe(true)
      expect(strobes.some((f) => f.message.includes("WCAG limit"))).toBe(true)
      expect(strobes.some((f) => f.message.includes("data-drift"))).toBe(true)
      expect(strobes.some((f) => f.message.includes("rotation peaks"))).toBe(
        true
      )
      expect(strobes.some((f) => f.message.includes("data-pan peaks"))).toBe(
        true
      )
    } finally {
      rmSync(dir, { recursive: true, force: true })
    }
  })

  test("catches missing assets, unreferenced scenes, manifest mismatch, and oversized image budgets", async () => {
    const dir = makeTempDir()
    try {
      writeProjectFixture(dir, {
        manifest: {
          output: "assets.mp4",
          film: { bpm: 120 },
          vo: { unused_vo: "Never used." },
          scenes: [
            { name: "s1", vo: "missing_vo" },
            { name: "orphan_manifest_scene" },
          ],
        },
        html: `<!doctype html><html><body><main id="film">
          <section data-scene="s1" data-beats="6" data-ditto-mode="light">
            <h1 style="left: 120px; top: 180px">Hello</h1>
            <div data-lift="ghost" data-width="600" style="left: 1000px; top: 200px"></div>
            <div data-lift="typed" data-width="600" data-type="0.2,1.5" style="left: 1000px; top: 500px"></div>
            <img src="/work/lifts/missing.png" style="position: absolute; left: 100px; top: 500px; width: 200px" />
          </section>
          <section data-scene="orphan_html_scene" data-beats="6" data-ditto-mode="dark">
            <h1 style="left: 120px; top: 180px">Unlisted</h1>
          </section>
        </main></body></html>`,
        lifts: [{ name: "typed", w: 300, h: 120, states: 2 }],
      })
      // Remove one typing state frame and also fake a huge states count in another test
      rmSync(join(dir, "lifts/typed.1.png"))

      const report = await lintProject({
        manifestPath: join(dir, "video.json"),
        workDir: dir,
      })
      expect(report.pass).toBe(false)
      expect(
        report.findings.some(
          (f) => f.code === "missing_asset" && f.message.includes("ghost.json")
        )
      ).toBe(true)
      expect(
        report.findings.some(
          (f) =>
            f.code === "missing_asset" &&
            f.message.includes("missing 1/2 typing state")
        )
      ).toBe(true)
      expect(
        report.findings.some(
          (f) =>
            f.code === "missing_asset" &&
            f.message.includes("/work/lifts/missing.png")
        )
      ).toBe(true)
      expect(
        report.findings.some(
          (f) =>
            f.code === "unreferenced_scene" && f.scene === "orphan_html_scene"
        )
      ).toBe(true)
      expect(
        report.findings.some(
          (f) =>
            f.code === "unreferenced_scene" &&
            f.scene === "orphan_manifest_scene"
        )
      ).toBe(true)
      expect(
        report.findings.some(
          (f) =>
            f.code === "manifest_mismatch" && f.message.includes("missing_vo")
        )
      ).toBe(true)
      expect(
        report.findings.some(
          (f) =>
            f.code === "manifest_mismatch" &&
            f.severity === "warning" &&
            f.message.includes("unused_vo")
        )
      ).toBe(true)
    } finally {
      rmSync(dir, { recursive: true, force: true })
    }
  })

  test("flags oversized image count budget", async () => {
    const dir = makeTempDir()
    try {
      const lifts: FixtureLift[] = []
      const divs: string[] = []
      for (let i = 0; i < 10; i++) {
        lifts.push({ name: `c${i}`, w: 100, h: 80 })
        divs.push(
          `<div data-lift="c${i}" data-width="100" style="left: ${40 + i * 110}px; top: 100px"></div>`
        )
      }
      writeProjectFixture(dir, {
        manifest: {
          output: "budget.mp4",
          film: { bpm: 120 },
          scenes: [{ name: "crowded" }],
        },
        html: `<!doctype html><html><body><main id="film">
          <section data-scene="crowded" data-beats="6" data-ditto-mode="light">
            ${divs.join("\n")}
          </section>
        </main></body></html>`,
        lifts,
      })

      const report = await lintProject({
        manifestPath: join(dir, "video.json"),
        workDir: dir,
      })
      expect(
        report.findings.some(
          (f) => f.code === "asset_budget" && f.scene === "crowded"
        )
      ).toBe(true)
    } finally {
      rmSync(dir, { recursive: true, force: true })
    }
  })

  test("catches scene order mismatch, VO overflow, missing cursor parts, and non-film manifests", async () => {
    const dir = makeTempDir()
    try {
      writeProjectFixture(dir, {
        manifest: {
          output: "order.mp4",
          film: { bpm: 120 },
          vo: { a: "Long voice line.", b: "Short." },
          scenes: [
            { name: "a", vo: "a", voOffset: 0.5 },
            { name: "b", vo: "b", voOffset: 0.5 },
          ],
        },
        html: `<!doctype html><html><body><main id="film">
          <section data-scene="b" data-beats="4" data-ditto-mode="light">
            <h1 style="left: 120px; top: 200px">Second first</h1>
          </section>
          <section data-scene="a" data-beats="4" data-ditto-mode="dark">
            <div data-lift="card" data-width="400" data-bands="missing_band" style="left: 900px; top: 200px"></div>
            <i data-cursor="card.missing_btn"></i>
          </section>
        </main></body></html>`,
        lifts: [
          {
            name: "card",
            w: 200,
            h: 150,
            parts: { ok: { x: 0, y: 0, w: 10, h: 10 } },
          },
        ],
        extraFiles: {
          "audio/vo/durations.json": JSON.stringify({ a: 2.5, b: 0.5 }),
        },
      })

      const report = await lintProject({
        manifestPath: join(dir, "video.json"),
        workDir: dir,
      })
      expect(report.pass).toBe(false)
      expect(
        report.findings.some(
          (f) =>
            f.code === "manifest_mismatch" &&
            f.message.includes("scene order mismatch")
        )
      ).toBe(true)
      expect(
        report.findings.some(
          (f) =>
            f.code === "manifest_mismatch" &&
            f.message.includes('voice line "a" needs')
        )
      ).toBe(true)
      expect(
        report.findings.some(
          (f) =>
            f.code === "missing_asset" &&
            f.message.includes('part "missing_band"')
        )
      ).toBe(true)
      expect(
        report.findings.some(
          (f) =>
            f.code === "missing_asset" &&
            f.message.includes('part "missing_btn"')
        )
      ).toBe(true)

      // Non-film project (manifest-only mode)
      const nonFilmDir = makeTempDir("lint-manifest-only-")
      try {
        writeProjectFixture(nonFilmDir, {
          manifest: {
            output: "demo.mp4",
            vo: { s1: "Hello world." },
            scenes: [{ name: "s1", vo: "s1" }],
          },
        })
        const mReport = await lintProject({
          manifestPath: join(nonFilmDir, "video.json"),
          workDir: nonFilmDir,
        })
        expect(mReport.mode).toBe("manifest")
        expect(mReport.pass).toBe(true)
      } finally {
        rmSync(nonFilmDir, { recursive: true, force: true })
      }
    } finally {
      rmSync(dir, { recursive: true, force: true })
    }
  })
})

describe("CLI lint and film --lint integration", () => {
  test("parseArgs validates lint options and film --lint", () => {
    const a = parseArgs([
      "lint",
      "/p/demo",
      "--work",
      "/w",
      "--warn-only",
      "--dom",
      "--viewport",
      "1080x1350",
      "--fps",
      "60",
      "--json",
    ])
    expect(a).toMatchObject({
      command: "lint",
      project: "/p/demo",
      work: "/w",
      json: true,
      flags: ["--warn-only", "--dom"],
      values: { "--viewport": "1080x1350", "--fps": "60" },
    })

    const f = parseArgs(["film", "/p/demo", "--lint"])
    expect(f.flags).toEqual(["--lint"])

    expect(() => parseArgs(["lint", "/p", "--viewport", "bad"])).toThrow(
      "--viewport must be WxH pixels"
    )
    expect(() => parseArgs(["lint", "/p", "--fps", "0"])).toThrow(
      "--fps must be a whole number"
    )
  })

  test("CLI exits non-zero on error, exits 0 with --warn-only, and emits valid --json", () => {
    const dir = makeTempDir()
    try {
      writeProjectFixture(dir, {
        manifest: {
          output: "bad.mp4",
          film: { bpm: 120 },
          scenes: [{ name: "s1" }],
        },
        html: `<!doctype html><html><body><main id="film">
          <section data-scene="s1" data-beats="6" data-ditto-mode="light">
            <h1 style="left: 120px; top: 820px">Too low</h1>
          </section>
        </main></body></html>`,
      })

      const failRun = cli("lint", dir, "--work", dir, "--json")
      expect(failRun.code).toBe(1)
      const failJson = JSON.parse(failRun.stdout.trim())
      expect(failJson).toMatchObject({
        ok: false,
        command: "lint",
        error: { code: "lint_failed", exitCode: 1 },
      })
      expect(failJson.error.details.pass).toBe(false)
      expect(failJson.error.details.findings[0].code).toBe("caption_safe")

      const warnRun = cli("lint", dir, "--work", dir, "--warn-only", "--json")
      expect(warnRun.code).toBe(0)
      const warnJson = JSON.parse(warnRun.stdout.trim())
      expect(warnJson).toMatchObject({
        ok: true,
        command: "lint",
        result: { pass: false, warnOnly: true },
      })

      // film --lint fails fast before Chromium/ffmpeg
      const filmRun = cli("film", dir, "--work", dir, "--lint", "--json")
      expect(filmRun.code).toBe(1)
      const filmJson = JSON.parse(filmRun.stdout.trim())
      expect(filmJson).toMatchObject({
        ok: false,
        command: "film",
        error: { code: "lint_failed", exitCode: 1 },
      })
    } finally {
      rmSync(dir, { recursive: true, force: true })
    }
  })

  test("examples/launch-film and examples/chatgpt-export pass cleanly with lifts present", async () => {
    const work1 = makeTempDir("lint-launch-film-")
    const work2 = makeTempDir("lint-chatgpt-export-")
    try {
      // Populate realistic lift metadata + PNGs for examples/launch-film
      const launchLifts: FixtureLift[] = [
        {
          name: "composer",
          w: 830,
          h: 180,
          states: 4,
          parts: { send: { x: 760, y: 120, w: 40, h: 40 } },
          validPng: true,
        },
        { name: "memory", w: 410, h: 120, validPng: true },
        { name: "reply", w: 340, h: 240, validPng: true },
        {
          name: "approval",
          w: 440,
          h: 330,
          parts: {
            message: { x: 20, y: 120, w: 400, h: 100 },
            send: { x: 300, y: 260, w: 110, h: 44 },
          },
          validPng: true,
        },
        { name: "phone", w: 390, h: 844, validPng: true },
      ]
      mkdirSync(join(work1, "lifts"), { recursive: true })
      mkdirSync(join(work1, "music"), { recursive: true })
      writeFileSync(join(work1, "music/track.wav"), Buffer.alloc(16))
      writeFileSync(join(work1, "lifts/page.png"), makePng(960, 1800))
      for (const l of launchLifts) {
        writeFileSync(
          join(work1, "lifts", `${l.name}.json`),
          JSON.stringify({
            w: l.w,
            h: l.h,
            bg: "#ffffff",
            radius: 16,
            parts: l.parts ?? {},
            ...(l.states ? { states: l.states } : {}),
          })
        )
        const png = makePng(1, 1)
        if (l.states) {
          for (let i = 0; i < l.states; i++)
            writeFileSync(join(work1, "lifts", `${l.name}.${i}.png`), png)
        } else {
          writeFileSync(join(work1, "lifts", `${l.name}.png`), png)
        }
      }

      const r1 = await lintProject({
        manifestPath: join(EXAMPLES, "launch-film/video.json"),
        workDir: work1,
      })
      expect(r1.findings).toEqual([])
      expect(r1.pass).toBe(true)

      // Populate realistic lift metadata + PNGs for examples/chatgpt-export
      const chatLifts: FixtureLift[] = [
        { name: "texts", w: 410, h: 260, validPng: true },
        { name: "texts-asked", w: 410, h: 260, validPng: true },
        {
          name: "pick",
          w: 365,
          h: 460,
          states: 4,
          parts: { upload: { x: 240, y: 400, w: 90, h: 40 } },
          validPng: true,
        },
        {
          name: "review",
          w: 430,
          h: 460,
          parts: { commit: { x: 300, y: 400, w: 100, h: 40 } },
          validPng: true,
        },
        {
          name: "composer",
          w: 780,
          h: 170,
          states: 4,
          parts: { send: { x: 710, y: 110, w: 40, h: 40 } },
          validPng: true,
        },
        { name: "answer", w: 410, h: 170, validPng: true },
        {
          name: "memory",
          w: 410,
          h: 130,
          parts: { pill: { x: 60, y: 50, w: 120, h: 36 } },
          validPng: true,
        },
        { name: "source", w: 400, h: 460, validPng: true },
      ]
      mkdirSync(join(work2, "lifts"), { recursive: true })
      mkdirSync(join(work2, "music"), { recursive: true })
      writeFileSync(join(work2, "music/track.wav"), Buffer.alloc(16))
      writeFileSync(join(work2, "lifts/history.png"), makePng(760, 4000))
      for (const l of chatLifts) {
        writeFileSync(
          join(work2, "lifts", `${l.name}.json`),
          JSON.stringify({
            w: l.w,
            h: l.h,
            bg: "#ffffff",
            radius: 16,
            parts: l.parts ?? {},
            ...(l.states ? { states: l.states } : {}),
          })
        )
        const png = makePng(1, 1)
        if (l.states) {
          for (let i = 0; i < l.states; i++)
            writeFileSync(join(work2, "lifts", `${l.name}.${i}.png`), png)
        } else {
          writeFileSync(join(work2, "lifts", `${l.name}.png`), png)
        }
      }

      const r2 = await lintProject({
        manifestPath: join(EXAMPLES, "chatgpt-export/video.json"),
        workDir: work2,
      })
      expect(r2.findings).toEqual([])
      expect(r2.pass).toBe(true)

      // Optional live DOM verification when Chromium is installed
      if (await chromiumInstalled()) {
        const domReport = await lintProject({
          manifestPath: join(EXAMPLES, "launch-film/video.json"),
          workDir: work1,
          dom: true,
        })
        expect(domReport.mode).toBe("dom")
        expect(domReport.pass).toBe(true)

        // Verify DOM mode catches a real clip + caption-safe violation in Chromium
        const badDomDir = makeTempDir("lint-dom-bad-")
        try {
          writeProjectFixture(badDomDir, {
            manifest: {
              output: "dom-bad.mp4",
              film: { bpm: 120 },
              scenes: [{ name: "bad" }],
            },
            html: `<!doctype html><html><head><link rel="stylesheet" href="/engine/film.css" /></head><body><main id="film">
              <section data-scene="bad" data-beats="6" data-ditto-mode="light">
                <h1 style="left: 120px; top: 840px">Below caption line</h1>
              </section>
            </main></body></html>`,
          })
          const badDomReport = await lintProject({
            manifestPath: join(badDomDir, "video.json"),
            workDir: badDomDir,
            dom: true,
          })
          expect(badDomReport.mode).toBe("dom")
          expect(badDomReport.pass).toBe(false)
          expect(
            badDomReport.findings.some((f) => f.code === "caption_safe")
          ).toBe(true)
        } finally {
          rmSync(badDomDir, { recursive: true, force: true })
        }
      }
    } finally {
      rmSync(work1, { recursive: true, force: true })
      rmSync(work2, { recursive: true, force: true })
    }
  })
})
