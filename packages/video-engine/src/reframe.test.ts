/**
 * Reframe and thumbnails: the crop path against a synthetic events timeline,
 * the caption re-wrap, and (with ffmpeg) the real commands through the CLI on
 * a generated clip with a marker where the cursor goes.
 */
import { describe, expect, test } from "bun:test"
import { spawnSync } from "node:child_process"
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  statSync,
  writeFileSync,
} from "node:fs"
import { tmpdir } from "node:os"
import { join, resolve } from "node:path"

import {
  ASPECTS,
  cropPath,
  ease,
  FRAME,
  PAN_PX_PER_SEC,
  parseSrt,
  type RecEvent,
  rewrapSrt,
  sendcmds,
  targetsFor,
  thumbnailTime,
  type TimelineScene,
  VIEWPORT_AT,
  wrapLines,
} from "./reframe"

const BIN = resolve(import.meta.dir, "../bin/video-engine")
const hasFfmpeg = !!Bun.which("ffmpeg") && !!Bun.which("ffprobe")
const CROP = ASPECTS["9:16"].cropW

// Two scenes after a 2 s intro. In "list" the cursor goes to a button on the
// far right, then a search field on the left gets focus. In "detail" it
// points at a row wider than the 9:16 window.
const TIMELINE: TimelineScene[] = [
  { scene: "list", start: 2, dur: 6 },
  { scene: "detail", start: 8, dur: 4 },
]
const EVENTS: Record<string, RecEvent[]> = {
  list: [
    { t: 0, type: "url", data: "app.example/list" },
    {
      t: 1,
      type: "cursor",
      data: {
        x: 1400,
        y: 200,
        ms: 650,
        box: { x: 1340, y: 180, w: 120, h: 40 },
      },
    },
    { t: 1.8, type: "click" },
    {
      t: 3,
      type: "cursor",
      data: { x: 200, y: 120, ms: 500, box: { x: 100, y: 100, w: 300, h: 40 } },
    },
    { t: 3.6, type: "focus", data: { box: { x: 100, y: 100, w: 300, h: 40 } } },
    { t: 3.7, type: "key", data: "a" },
    // malformed positions are ignored, not fatal
    { t: 4, type: "cursor", data: { x: "nope" } },
    { t: 4.1, type: "focus", data: { box: { x: 0, y: 0, w: 0, h: 10 } } },
  ],
  detail: [
    {
      t: 0.5,
      type: "cursor",
      data: {
        x: 700,
        y: 500,
        ms: 400,
        box: { x: 100, y: 480, w: 1400, h: 40 },
      },
    },
  ],
}

/** Whether cut-pixel span [l, r] is inside the window at time t. */
const inView = (x: number, l: number, r: number) =>
  l >= x - 0.5 && r <= x + CROP + 0.5

describe("crop path", () => {
  const targets = targetsFor(TIMELINE, EVENTS)
  const path = cropPath(TIMELINE, targets, CROP)

  test("targets sit on the cut's clock, in cut pixels", () => {
    expect(targets.map((g) => [g.scene, g.t])).toEqual([
      ["list", 3],
      ["list", 5],
      ["list", 5.6],
      ["detail", 8.5],
    ])
    expect(targets[0]).toMatchObject({
      arrive: 3.65,
      left: VIEWPORT_AT.x + 1340,
      right: VIEWPORT_AT.x + 1460,
      cursor: VIEWPORT_AT.x + 1400,
    })
  })

  test("the intro and outro are centered", () => {
    const center = (FRAME.w - CROP) / 2
    expect(path.at(0)).toBe(center)
    expect(path.at(1.9)).toBe(center)
    expect(path.at(12.5)).toBe(center)
  })

  test("a scene opens already framed on its first target", () => {
    // The cut into "list" jumps straight to the button; no pan from center.
    expect(inView(path.at(2), VIEWPORT_AT.x + 1340, VIEWPORT_AT.x + 1460)).toBe(
      true
    )
    expect(
      inView(path.at(3.65), VIEWPORT_AT.x + 1340, VIEWPORT_AT.x + 1460)
    ).toBe(true)
  })

  test("the cursor and focused element stay in frame once the pan lands", () => {
    // Search field (and cursor) from the pan's end until the scene ends.
    const field = [VIEWPORT_AT.x + 100, VIEWPORT_AT.x + 400] as const
    const landed = Math.max(
      ...path.moves.filter((m) => m.t0 >= 5 && m.t0 < 8).map((m) => m.t1)
    )
    expect(landed).toBeLessThan(7) // well before the scene ends at 8
    for (let t = landed; t < 8; t += 1 / 30)
      expect(inView(path.at(t), ...field)).toBe(true)
  })

  test("pans ease: no jumps inside a scene, still at both ends", () => {
    for (const sc of TIMELINE) {
      let prev = path.at(sc.start)
      for (let t = sc.start + 1 / 30; t < sc.start + sc.dur; t += 1 / 30) {
        const x = path.at(t)
        // The ease peaks at 3x the average pan speed.
        expect(Math.abs(x - prev)).toBeLessThan((3 * PAN_PX_PER_SEC) / 30 + 1)
        prev = x
      }
    }
    expect(ease(0)).toBe(0)
    expect(ease(1)).toBe(1)
    expect(ease(0.5)).toBeCloseTo(0.5)
    expect(ease(0.02)).toBeLessThan(0.001)
  })

  test("never leaves the frame", () => {
    for (let t = 0; t < 13; t += 1 / 30) {
      const x = path.at(t)
      expect(x).toBeGreaterThanOrEqual(0)
      expect(x + CROP).toBeLessThanOrEqual(FRAME.w)
    }
  })

  test("an element wider than the window keeps the cursor and is reported", () => {
    const cx = VIEWPORT_AT.x + 700
    expect(inView(path.at(9.5), cx, cx)).toBe(true)
    expect(path.warnings).toEqual([
      {
        t: 8.5,
        scene: "detail",
        reason: expect.stringContaining("wider than the frame"),
      },
    ])
    // 1:1 is wide enough for everything but the row; no other warnings.
    const square = cropPath(TIMELINE, targets, ASPECTS["1:1"].cropW)
    expect(square.warnings.map((w) => w.scene)).toEqual(["detail"])
  })

  test("a target already in view does not move the window", () => {
    const tl = [{ scene: "s", start: 0, dur: 4 }]
    const ev = {
      s: [
        { t: 0.2, type: "cursor", data: { x: 800, y: 400, ms: 300 } },
        { t: 1, type: "cursor", data: { x: 840, y: 420, ms: 300 } },
      ],
    }
    const p = cropPath(tl, targetsFor(tl, ev), CROP)
    expect(new Set([0.5, 1.5, 2, 3.9].map((t) => p.at(t))).size).toBe(1)
  })

  test("sendcmd writes even x values, only when x changes", () => {
    const cmds = sendcmds(path, 13).trim().split("\n")
    expect(cmds[0]).toBe(`0.0000 crop x ${(FRAME.w - CROP) / 2};`)
    const xs = cmds.map((l) => Number(/x (\d+);$/.exec(l)?.[1]))
    expect(xs.every((x) => x % 2 === 0)).toBe(true)
    expect(xs.some((x, i) => i > 0 && x === xs[i - 1])).toBe(false)
  })
})

describe("captions for a narrow frame", () => {
  const SRT =
    "1\n00:00:01,000 --> 00:00:03,000\nBulk invoicing sends every overdue\ninvoice in one go.\n\n" +
    "2\n00:00:03,040 --> 00:00:04,000\nThat's it.\n"

  test("wraps to the frame's line length, two lines per cue", () => {
    const out = rewrapSrt(SRT, 24)
    const cues = parseSrt(out)
    expect(cues.length).toBe(3)
    for (const c of out.split("\n\n")) {
      const lines = c.trim().split("\n").slice(2)
      expect(lines.length).toBeLessThanOrEqual(2)
      for (const l of lines) expect(l.length).toBeLessThanOrEqual(24)
    }
    // The split cue shares the original's time; nothing moves past it.
    expect(cues[0].start).toBe("00:00:01,000")
    expect(cues[1].end).toBe("00:00:03,000")
    expect(cues[2]).toMatchObject({
      start: "00:00:03,040",
      end: "00:00:04,000",
      text: "That's it.",
    })
    // Every word survives.
    expect(cues.map((c) => c.text).join(" ")).toBe(
      "Bulk invoicing sends every overdue invoice in one go. That's it."
    )
  })

  test("long tokens are cut, CRLF and BOM are read", () => {
    expect(wrapLines("a https://example.com/very/long/path b", 10)).toEqual([
      "a",
      "https://ex",
      "ample.com/",
      "very/long/",
      "path b",
    ])
    expect(parseSrt("﻿" + SRT.replace(/\n/g, "\r\n")).length).toBe(2)
  })
})

describe("thumbnail time", () => {
  test("the longest scene's midpoint, or the configured time", () => {
    expect(thumbnailTime(TIMELINE, 13)).toBe(5)
    expect(thumbnailTime(TIMELINE, 13, 9.25)).toBe(9.25)
    expect(thumbnailTime(TIMELINE, 13, 99)).toBeCloseTo(12.95)
    expect(thumbnailTime([], 10)).toBe(5)
  })
})

const runCli =
  (env?: Record<string, string>) =>
  (...args: string[]) => {
    const r = Bun.spawnSync([BIN, ...args, "--json"], {
      stdout: "pipe",
      stderr: "pipe",
      ...(env ? { env: { ...process.env, ...env } } : {}),
    })
    return { code: r.exitCode, out: JSON.parse(r.stdout.toString().trim()) }
  }
const cli = Object.assign(runCli(), { env: runCli })

/** Share of a frame's pixels that are the red marker, 0..1. t=0 reads a still. */
function redAt(mp4: string, t: number): number {
  const r = spawnSync(
    "ffmpeg",
    [
      "-v",
      "error",
      ...(t > 0 ? ["-ss", String(t)] : []),
      "-i",
      mp4,
      "-frames:v",
      "1",
      "-vf",
      "scale=54:96",
      "-f",
      "rawvideo",
      "-pix_fmt",
      "rgb24",
      "-",
    ],
    { maxBuffer: 1 << 20 }
  )
  const px = r.stdout as Buffer
  let red = 0
  for (let i = 0; i < px.length; i += 3) if (px[i] - px[i + 1] > 100) red++
  return red / (px.length / 3)
}

describe.skipIf(!hasFfmpeg)("reframe and thumbnail commands", () => {
  test("follow the cursor to a marker and write the deliverables", () => {
    const dir = mkdtempSync(join(tmpdir(), "video-engine-reframe-"))
    writeFileSync(
      join(dir, "video.json"),
      JSON.stringify({ output: "Demo.mp4", scenes: [{ name: "s" }] })
    )
    for (const d of ["out", "build", "rec/s"])
      mkdirSync(join(dir, d), { recursive: true })
    // A gray cut with a red marker at cut x 1500-1600, y 200-400, from 1 s.
    const made = spawnSync("ffmpeg", [
      "-y",
      "-v",
      "error",
      "-f",
      "lavfi",
      "-i",
      "color=c=gray:size=1920x1080:rate=30:duration=4",
      "-f",
      "lavfi",
      "-i",
      "sine=frequency=440:duration=4",
      "-vf",
      "drawbox=x=1500:y=200:w=100:h=200:color=red:t=fill:enable='gte(t,1)'",
      "-c:v",
      "libx264",
      "-pix_fmt",
      "yuv420p",
      "-c:a",
      "aac",
      "-shortest",
      join(dir, "out/Demo.mp4"),
    ])
    expect(made.status).toBe(0)
    writeFileSync(
      join(dir, "out/Demo.srt"),
      "1\n00:00:00,500 --> 00:00:03,500\nThe overdue invoices all go out in one click from here.\n"
    )
    writeFileSync(
      join(dir, "build/timeline.json"),
      JSON.stringify([{ scene: "s", start: 0, dur: 4 }])
    )
    writeFileSync(
      join(dir, "rec/s/events.json"),
      JSON.stringify([
        { t: 0, type: "url", data: "x" },
        {
          t: 1,
          type: "cursor",
          data: {
            x: 1390,
            y: 180,
            ms: 400,
            box: { x: 1340, y: 82, w: 100, h: 200 },
          },
        },
      ])
    )

    const r = cli("reframe", dir, "--aspect", "9:16")
    expect(r.code).toBe(0)
    expect(r.out.result).toMatchObject({
      aspect: "9:16",
      mp4: join(dir, "out/Demo-9x16.mp4"),
      srt: join(dir, "out/Demo-9x16.srt"),
      width: 1080,
      height: 1920,
      warnings: [],
    })
    expect(r.out.result.durationSec).toBeCloseTo(4, 0)
    const probe = spawnSync(
      "ffprobe",
      [
        "-v",
        "error",
        "-show_entries",
        "stream=codec_type,width,height",
        "-of",
        "json",
        r.out.result.mp4,
      ],
      { encoding: "utf8" }
    )
    const streams = JSON.parse(probe.stdout).streams as {
      codec_type: string
      width?: number
      height?: number
    }[]
    expect(streams.map((s) => s.codec_type).sort()).toEqual([
      "audio",
      "subtitle",
      "video",
    ])
    expect(streams.find((s) => s.codec_type === "video")).toMatchObject({
      width: 1080,
      height: 1920,
    })
    // The scene opens on its first target, so the marker is in frame once drawn.
    expect(redAt(r.out.result.mp4, 2)).toBeGreaterThan(0.01)
    for (const line of readFileSync(r.out.result.srt, "utf8").split("\n"))
      expect(line.length).toBeLessThanOrEqual(29) // timing lines are 29 chars
    expect(existsSync(join(dir, "build/reframe-9x16.json"))).toBe(true)

    // A failed encode leaves the last good pair and no partial files. A fake
    // ffmpeg first on PATH fails the encode; ffprobe stays the real one.
    const goodSrt = readFileSync(r.out.result.srt, "utf8")
    writeFileSync(
      join(dir, "out/Demo.srt"),
      "1\n00:00:00,500 --> 00:00:01,000\nChanged.\n"
    )
    const fakeBin = join(dir, "fake-bin")
    mkdirSync(fakeBin)
    writeFileSync(
      join(fakeBin, "ffmpeg"),
      "#!/bin/sh\necho encode failed >&2\nexit 1\n",
      { mode: 0o755 }
    )
    const failed = cli.env({ PATH: `${fakeBin}:${process.env.PATH}` })(
      "reframe",
      dir,
      "--aspect",
      "9:16"
    )
    expect(failed.out.error.code).toBe("step_failed")
    expect(readFileSync(r.out.result.srt, "utf8")).toBe(goodSrt)
    expect(existsSync(join(dir, "out/Demo-9x16.part.mp4"))).toBe(false)
    expect(existsSync(join(dir, "out/Demo-9x16.part.srt"))).toBe(false)

    const sq = cli("reframe", dir, "--aspect", "1:1")
    expect(sq.out.result).toMatchObject({
      width: 1080,
      height: 1080,
      mp4: join(dir, "out/Demo-1x1.mp4"),
    })

    const th = cli("thumbnail", dir, "--at", "2")
    expect(th.out.result).toEqual({
      t: 2,
      scene: "s",
      landscape: join(dir, "out/Demo-thumb.jpg"),
      portrait: join(dir, "out/Demo-thumb-9x16.jpg"),
    })
    for (const [file, w, h] of [
      [th.out.result.landscape, 1280, 720],
      [th.out.result.portrait, 720, 1280],
    ] as const) {
      const p = spawnSync(
        "ffprobe",
        [
          "-v",
          "error",
          "-show_entries",
          "stream=width,height",
          "-of",
          "csv=p=0",
          file,
        ],
        { encoding: "utf8" }
      )
      expect(p.stdout.trim()).toBe(`${w},${h}`)
      expect(statSync(file).size).toBeLessThanOrEqual(2 * 1024 * 1024)
    }
    expect(redAt(th.out.result.portrait, 0)).toBeGreaterThan(0.01)
  })

  test("usage errors", () => {
    const dir = mkdtempSync(join(tmpdir(), "video-engine-reframe-"))
    writeFileSync(
      join(dir, "video.json"),
      JSON.stringify({ output: "Demo.mp4" })
    )
    expect(cli("reframe", dir, "--aspect", "4:5").out.error.code).toBe("usage")
    expect(cli("reframe", dir, "--aspect", "constructor").out.error.code).toBe(
      "usage"
    )
    expect(cli("reframe", dir, "--aspect", "toString").out.error.code).toBe(
      "usage"
    )
    expect(cli("reframe", dir).out.error.code).toBe("usage")
    expect(cli("thumbnail", dir, "--at", "soon").out.error.code).toBe("usage")
    expect(cli("reframe", dir, "--aspect", "9:16").out.error.code).toBe(
      "result_missing"
    )
  })
})
