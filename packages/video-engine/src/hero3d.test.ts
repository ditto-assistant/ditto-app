import { describe, expect, test } from "bun:test"
import { mkdirSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs"
import { tmpdir } from "node:os"
import { join, resolve } from "node:path"

import { parseArgs } from "./cli"
import {
  computeCardAspect,
  HERO3D_EXAMPLE_NAME,
  HERO3D_TEMPLATE_PATH,
  Hero3dError,
  isSupportedHero3dPlatform,
  normalizeHexColor,
  readImageDimensions,
  runHero3d,
  stageHeroTemplate,
  validateHero3dOptions,
} from "./hero3d"

const BIN = resolve(import.meta.dir, "../bin/video-engine")

function makePngHeader(width: number, height: number): Uint8Array {
  const buf = new Uint8Array(33)
  buf.set([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a], 0)
  const view = new DataView(buf.buffer)
  view.setUint32(8, 13, false)
  buf.set([0x49, 0x48, 0x44, 0x52], 12) // IHDR
  view.setUint32(16, width, false)
  view.setUint32(20, height, false)
  return buf
}

function makeTempPng(width = 800, height = 400): { dir: string; png: string } {
  const dir = mkdtempSync(join(tmpdir(), "video-engine-hero3d-"))
  const png = join(dir, "card.png")
  writeFileSync(png, makePngHeader(width, height))
  return { dir, png }
}

function makeFakeBloodshotDir(): string {
  const dir = mkdtempSync(join(tmpdir(), "fake-bloodshot-"))
  mkdirSync(join(dir, "scripts"), { recursive: true })
  writeFileSync(join(dir, "scripts", "bloodshot"), "#!/usr/bin/env bash\n")
  return dir
}

describe("hero3d CLI arg parsing", () => {
  test("parses all hero3d flags including negative yaw and hex accent", () => {
    const a = parseArgs([
      "hero3d",
      "--image",
      "/tmp/card.png",
      "--out",
      "/tmp/hero.mp4",
      "--duration",
      "4.5",
      "--fps",
      "30",
      "--yaw",
      "-14",
      "--pitch",
      "4",
      "--card-x",
      "0.9",
      "--accent",
      "#22c55e",
      "--bg",
      "wavegrid",
      "--backdrop",
      "/tmp/wave.png",
      "--bloodshot-dir",
      "/opt/bloodshot",
      "--still",
      "1.5",
      "--dry-run",
      "--json",
    ])
    expect(a.command).toBe("hero3d")
    expect(a.json).toBe(true)
    expect(a.flags).toEqual(["--dry-run"])
    expect(a.values).toMatchObject({
      "--image": "/tmp/card.png",
      "--out": "/tmp/hero.mp4",
      "--duration": "4.5",
      "--fps": "30",
      "--yaw": "-14",
      "--pitch": "4",
      "--card-x": "0.9",
      "--accent": "#22c55e",
      "--bg": "wavegrid",
      "--backdrop": "/tmp/wave.png",
      "--bloodshot-dir": "/opt/bloodshot",
      "--still": "1.5",
    })
  })

  test("rejects missing required flags, positional project dir, and malformed numbers", () => {
    expect(() => parseArgs(["hero3d", "--out", "/tmp/x.mp4"])).toThrow(
      "hero3d needs --image"
    )
    expect(() => parseArgs(["hero3d", "--image", "/tmp/a.png"])).toThrow(
      "hero3d needs --out"
    )
    expect(() =>
      parseArgs([
        "hero3d",
        "/some/project",
        "--image",
        "/tmp/a.png",
        "--out",
        "/tmp/x.mp4",
      ])
    ).toThrow("takes no <project-dir>")
    expect(() =>
      parseArgs([
        "hero3d",
        "--image",
        "/tmp/a.png",
        "--out",
        "/tmp/x.mp4",
        "--fps",
        "30.5",
      ])
    ).toThrow("--fps must be a whole number")
    expect(() =>
      parseArgs([
        "hero3d",
        "--image",
        "/tmp/a.png",
        "--out",
        "/tmp/x.mp4",
        "--yaw",
        "deg",
      ])
    ).toThrow("--yaw must be a number in degrees")
  })
})

describe("hero3d helpers & validation", () => {
  test("reads PNG dimensions and computes clamped aspect ratio", () => {
    expect(readImageDimensions(makePngHeader(776, 331))).toEqual({
      width: 776,
      height: 331,
    })
    expect(readImageDimensions(new Uint8Array([1, 2, 3]))).toBeNull()
    expect(computeCardAspect({ width: 800, height: 400 })).toBe(2)
    expect(computeCardAspect(null)).toBe(1.6)
  })

  test("normalizes #RGB and #RRGGBB hex colors and rejects bad values", () => {
    expect(normalizeHexColor("#22C55E", "--accent")).toBe("#22c55e")
    expect(normalizeHexColor("#0f8", "--accent")).toBe("#00ff88")
    expect(() => normalizeHexColor("green", "--accent")).toThrow(
      "--accent must be a hex color"
    )
  })

  test("validates ranges and still bounds", () => {
    expect(() =>
      validateHero3dOptions({
        image: "/tmp/a.png",
        out: "/tmp/a.mp4",
        duration: 4,
        still: 5,
      })
    ).toThrow("--still must be a number between 0 and 4")
    expect(() =>
      validateHero3dOptions({
        image: "/tmp/a.png",
        out: "/tmp/a.mp4",
        bgMode: "neon",
      })
    ).toThrow("--bg must be one of dark, light, wavegrid")
  })

  test("template exists and contains no hardcoded personal paths", () => {
    const src = readFileSync(HERO3D_TEMPLATE_PATH, "utf8")
    expect(src).toContain(`namespace bloodshot.${HERO3D_EXAMPLE_NAME}`)
    expect(src).toContain('name: "card_png"')
    expect(src).toContain('name: "accent_hex"')
    expect(src).not.toMatch(/\/Users\/|\/home\//)
  })

  test("platform check matches Apple Silicon macOS only", () => {
    expect(isSupportedHero3dPlatform("darwin", "arm64")).toBe(true)
    expect(isSupportedHero3dPlatform("darwin", "x64")).toBe(false)
    expect(isSupportedHero3dPlatform("linux", "x64")).toBe(false)
    expect(isSupportedHero3dPlatform("linux", "arm64")).toBe(false)
    expect(isSupportedHero3dPlatform("win32", "x64")).toBe(false)
  })
})

describe("runHero3d platform, dependency, and execution behavior", () => {
  test("fails gracefully on non-macOS with exit code 2 and helpful guidance", async () => {
    const { dir, png } = makeTempPng()
    let err: unknown
    try {
      await runHero3d(
        { image: png, out: join(dir, "hero.mp4") },
        { platform: "linux", arch: "x64", env: {} }
      )
    } catch (e) {
      err = e
    }
    expect(err).toBeInstanceOf(Hero3dError)
    const he = err as Hero3dError
    expect(he.code).toBe("hero3d_unsupported_platform")
    expect(he.exitCode).toBe(2)
    expect(he.message).toContain("Apple Silicon")
    expect(he.message).toContain("linux/x64")
  })

  test("fails gracefully on Apple Silicon macOS when Bloodshot is not installed", async () => {
    const { dir, png } = makeTempPng()
    let err: unknown
    try {
      await runHero3d(
        { image: png, out: join(dir, "hero.mp4") },
        { platform: "darwin", arch: "arm64", env: {} }
      )
    } catch (e) {
      err = e
    }
    expect(err).toBeInstanceOf(Hero3dError)
    const he = err as Hero3dError
    expect(he.code).toBe("video_dependency_missing")
    expect(he.exitCode).toBe(127)
    expect(he.message).toContain("BLOODSHOT_DIR")
    expect(he.message).toContain("./scripts/bloodshot setup")
  })

  test("--dry-run resolves manifest and commands even on Linux without Bloodshot", async () => {
    const { dir, png } = makeTempPng(1000, 500)
    const out = join(dir, "clip.mp4")
    const res = await runHero3d(
      {
        image: png,
        out,
        duration: 4.0,
        fps: 30,
        yaw: -14,
        pitch: 4,
        accent: "#22c55e",
        dryRun: true,
      },
      { platform: "linux", arch: "x64", env: {} }
    )
    expect(res).toMatchObject({
      dryRun: true,
      mode: "video",
      out,
      image: png,
      durationSec: 4,
      fps: 30,
      supportedPlatform: false,
      bloodshotInstalled: false,
      cardDimensions: { width: 1000, height: 500 },
    })
    expect(res.params).toMatchObject({
      card_png: png,
      card_aspect: "2",
      card_yaw: "-14",
      card_pitch: "4",
      accent_hex: "#22c55e",
      duration: "4",
      fps: "30",
    })
  })

  test("stages template idempotently and invokes Bloodshot build + render (video and --still)", async () => {
    const { dir, png } = makeTempPng(776, 331)
    const bsDir = makeFakeBloodshotDir()
    const outMp4 = join(dir, "out", "hero.mp4")
    const calls: string[][] = []

    const res = await runHero3d(
      {
        image: png,
        out: outMp4,
        duration: 3.5,
        fps: 30,
        yaw: -12,
        pitch: 3,
        accent: "#83e499",
        bloodshotDir: bsDir,
      },
      {
        platform: "darwin",
        arch: "arm64",
        env: {},
        runProcess: async (cmd) => {
          calls.push(cmd)
          if (cmd.includes("--render")) writeFileSync(outMp4, "fake-mp4")
          return 0
        },
      }
    )

    expect(res.mode).toBe("video")
    expect(calls).toHaveLength(2)
    expect(calls[0]).toEqual([
      join(bsDir, "scripts/bloodshot"),
      "build",
      HERO3D_EXAMPLE_NAME,
    ])
    expect(calls[1]).toContain("--render")
    expect(calls[1]).toContain(outMp4)
    expect(calls[1]).toContain("--no-audio")
    expect(calls[1]).toContain(`card_png=${png}`)
    expect(calls[1]).toContain("accent_hex=#83e499")

    // Re-staging identical template returns false (preserves mtime for incremental cache).
    const staged = join(
      bsDir,
      `src/examples/studies/${HERO3D_EXAMPLE_NAME}.blood`
    )
    expect(stageHeroTemplate(HERO3D_TEMPLATE_PATH, staged)).toBe(false)

    // Simulate a compiled binary newer than the staged template: subsequent renders skip build.
    mkdirSync(join(bsDir, "target"), { recursive: true })
    writeFileSync(join(bsDir, "target", HERO3D_EXAMPLE_NAME), "fake-bin")

    // Still mode passes --still and --at <sec>s --match-render without rebuilding.
    const outStill = join(dir, "still.png")
    const stillCalls: string[][] = []
    const stillRes = await runHero3d(
      {
        image: png,
        out: outStill,
        still: 1,
        bloodshotDir: bsDir,
      },
      {
        platform: "darwin",
        arch: "arm64",
        env: {},
        runProcess: async (cmd) => {
          stillCalls.push(cmd)
          if (cmd.includes("--still")) writeFileSync(outStill, "fake-png")
          return 0
        },
      }
    )
    expect(stillRes.mode).toBe("still")
    expect(stillRes.stillSec).toBe(1)
    expect(stillCalls).toHaveLength(1)
    expect(stillCalls[0]).toContain("--still")
    expect(stillCalls[0]).toContain("--at")
    expect(stillCalls[0]).toContain("1s")
    expect(stillCalls[0]).toContain("--match-render")
  })

  test("bin/video-engine hero3d --dry-run --json emits one valid JSON envelope", () => {
    const { dir, png } = makeTempPng(640, 360)
    const out = join(dir, "hero.mp4")
    const r = Bun.spawnSync(
      [
        BIN,
        "hero3d",
        "--image",
        png,
        "--out",
        out,
        "--yaw",
        "-14",
        "--pitch",
        "4",
        "--accent",
        "#22c55e",
        "--dry-run",
        "--json",
      ],
      { stdout: "pipe", stderr: "pipe" }
    )
    expect(r.exitCode).toBe(0)
    const lines = r.stdout.toString().trim().split("\n")
    expect(lines).toHaveLength(1)
    const envelope = JSON.parse(lines[0]!)
    expect(envelope).toMatchObject({
      ok: true,
      command: "hero3d",
      result: {
        dryRun: true,
        mode: "video",
        out,
        image: png,
        params: {
          card_yaw: "-14",
          card_pitch: "4",
          accent_hex: "#22c55e",
        },
      },
    })
    expect(envelope).not.toHaveProperty("project")
  })
})
