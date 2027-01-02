/**
 * `video-engine inspect`: a JPEG contact sheet of frames from the built cut,
 * so an agent can look at the video without the MP4 leaving the machine.
 *
 * `--at 1.5,3` takes frames at those seconds; `--at scenes` takes one frame
 * from the middle of each scene, using build/timeline.json. Frames are tiled
 * left to right, top to bottom, in the order of `frames[]`.
 */
import { spawnSync } from "node:child_process"
import {
  existsSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  statSync,
} from "node:fs"
import { tmpdir } from "node:os"
import { join, resolve } from "node:path"

import { confined, leadsInside, workFile } from "./confine"

export const MAX_FRAMES = 24
const COLS = 4

export class InspectError extends Error {
  constructor(
    readonly code: string,
    message: string,
    readonly exitCode = 1
  ) {
    super(message)
  }
}

export interface Frame {
  t: number
  scene?: string
}

/** Parses `--at`: "scenes", or comma-separated non-negative seconds. */
export function parseAt(at: string): "scenes" | number[] {
  if (at === "scenes") return at
  const ts = at.split(",").map((x) => x.trim())
  if (
    !ts.length ||
    ts.length > MAX_FRAMES ||
    ts.some((x) => !/^\d+(\.\d+)?$/.test(x))
  ) {
    throw new InspectError(
      "usage",
      `--at must be "scenes" or up to ${MAX_FRAMES} comma-separated seconds`,
      2
    )
  }
  return ts.map(Number)
}

/** The built MP4: build/result.json first, else out/<manifest output>. */
export function builtMp4(work: string, manifest: { output?: string }): string {
  // Anything in the work dir may have been written by the project.
  const mayRead = (file: string) => !confined() || leadsInside(file, [work])
  const result = workFile(work, "build/result.json")
  if (existsSync(result)) {
    const r = JSON.parse(readFileSync(result, "utf8")) as { mp4?: string }
    if (r.mp4 && existsSync(r.mp4) && mayRead(r.mp4)) return r.mp4
  }
  const out = manifest.output ? resolve(work, "out", manifest.output) : ""
  if (out && existsSync(out) && mayRead(out)) return out
  throw new InspectError(
    "result_missing",
    "no built cut; run video-engine build first"
  )
}

function ffprobeDuration(mp4: string): number {
  const r = spawnSync(
    "ffprobe",
    ["-v", "error", "-show_entries", "format=duration", "-of", "csv=p=0", mp4],
    {
      encoding: "utf8",
    }
  )
  const d = Number.parseFloat(r.stdout)
  if (r.status !== 0 || !Number.isFinite(d))
    throw new InspectError("step_failed", "ffprobe could not read the cut")
  return d
}

export function framesFor(
  at: "scenes" | number[],
  work: string,
  duration: number
): Frame[] {
  const last = Math.max(0, duration - 0.05)
  if (at !== "scenes") return at.map((t) => ({ t: Math.min(t, last) }))
  const tl = workFile(work, "build/timeline.json")
  if (!existsSync(tl))
    throw new InspectError(
      "result_missing",
      "no build/timeline.json; run a full build first"
    )
  const rows = JSON.parse(readFileSync(tl, "utf8")) as {
    scene: string
    start: number
    dur: number
  }[]
  if (rows.length > MAX_FRAMES) {
    throw new InspectError(
      "usage",
      `--at scenes supports at most ${MAX_FRAMES} scenes (found ${rows.length}); pass --at with explicit times`,
      2
    )
  }
  return rows.map((r) => ({
    t:
      Math.round(Math.min(Math.max(0, r.start + r.dur / 2), last) * 1000) /
      1000,
    scene: r.scene,
  }))
}

function ffmpeg(args: string[]) {
  const r = spawnSync("ffmpeg", ["-y", "-loglevel", "error", ...args], {
    stdio: ["ignore", "ignore", "pipe"],
  })
  if (r.status !== 0) {
    throw new InspectError(
      "step_failed",
      `ffmpeg exited with code ${r.status}: ${String(r.stderr).trim().slice(-400)}`
    )
  }
}

/** The external tools inspect runs; tests swap them. */
export const inspectTools = { ffmpeg, ffprobeDuration }

export interface InspectResult {
  contactSheet: string
  frames: (Frame & { cell: number })[]
}

export function inspect(opts: {
  work: string
  manifest: { output?: string }
  at: string
  out: string
  maxBytes: number
}): InspectResult {
  const at = parseAt(opts.at)
  const mp4 = builtMp4(opts.work, opts.manifest)
  const duration = inspectTools.ffprobeDuration(mp4)
  const frames = framesFor(at, opts.work, duration)
  if (!frames.length)
    throw new InspectError("result_missing", "the cut has no scenes")
  const tmp = mkdtempSync(join(tmpdir(), "video-engine-inspect-"))
  try {
    frames.forEach((f, i) => {
      const png = join(tmp, `f${String(i).padStart(3, "0")}.png`)
      inspectTools.ffmpeg([
        "-ss",
        String(f.t),
        "-i",
        mp4,
        "-frames:v",
        "1",
        "-vf",
        "scale=640:-2",
        png,
      ])
      // ffmpeg exits 0 without writing a frame it could not decode; a
      // missing cell would shift every later frame in the sheet.
      if (!existsSync(png) || statSync(png).size === 0) {
        throw new InspectError(
          "result_missing",
          `ffmpeg produced no frame at t=${f.t}s (the cut is ${duration}s long)`
        )
      }
    })
    const cols = Math.min(COLS, frames.length)
    const rows = Math.ceil(frames.length / cols)
    // Smaller cells, then lower quality, until the sheet fits.
    for (const width of [640, 480, 360, 240, 160]) {
      for (const q of [4, 8, 14, 22]) {
        inspectTools.ffmpeg([
          "-framerate",
          "1",
          "-i",
          join(tmp, "f%03d.png"),
          "-vf",
          `scale=${width}:-2,tile=${cols}x${rows}:padding=4:margin=4:color=black`,
          "-frames:v",
          "1",
          "-q:v",
          String(q),
          opts.out,
        ])
        if (statSync(opts.out).size <= opts.maxBytes) {
          return {
            contactSheet: opts.out,
            frames: frames.map((f, cell) => ({ ...f, cell })),
          }
        }
      }
    }
    rmSync(opts.out, { force: true })
    throw new InspectError(
      "result_too_large",
      `the contact sheet does not fit in ${opts.maxBytes} bytes`
    )
  } finally {
    rmSync(tmp, { recursive: true, force: true })
  }
}
