/**
 * A perceptual diff of two cuts of the same video: a difference hash (dHash)
 * of frames from each scene, old cut against new. The drift job posts it in
 * a maintenance PR, so a reviewer sees which scenes a re-cut changed without
 * opening either MP4.
 *
 * Scenes come from the new cut's build/timeline.json. The old cut has no
 * timeline (only its MP4 is committed), so each sample's time in the old cut
 * is the same fraction of its duration. Each scene is sampled at 25%, 50% and
 * 75% of its length; a sample's distance is the Hamming distance of the two
 * 64-bit hashes (0 = the same picture, 64 = unrelated), and a scene's is the
 * mean over its samples.
 */
import { spawnSync } from "node:child_process"
import { existsSync, readFileSync } from "node:fs"

import { workFile } from "./confine"

/** Mean distance at or under which a scene counts as unchanged. */
export const SAME_MAX = 5
/** Mean distance at or under which a change is minor (text, a moved control). */
export const MINOR_MAX = 14

const SAMPLES = [0.25, 0.5, 0.75] as const

export class PerceptualError extends Error {
  constructor(
    readonly code: string,
    message: string,
    readonly exitCode = 1
  ) {
    super(message)
  }
}

export type Verdict = "same" | "minor" | "changed"

export interface SceneDiff {
  scene: string
  /** Where the scene sits in the new cut, in seconds. */
  start: number
  dur: number
  distance: number
  maxDistance: number
  verdict: Verdict
}

export interface PerceptualDiff {
  oldDurationSec: number
  newDurationSec: number
  scenes: SceneDiff[]
  /** Scenes whose verdict is not "same". */
  changed: string[]
  markdown: string
}

export interface TimelineRow {
  scene: string
  start: number
  dur: number
}

/** The 64-bit dHash of a 9x8 grayscale frame (72 bytes, row-major). */
export function dhash(gray: Uint8Array): bigint {
  if (gray.length !== 72)
    throw new PerceptualError(
      "step_failed",
      `expected 72 pixels, got ${gray.length}`
    )
  let h = 0n
  for (let y = 0; y < 8; y++)
    for (let x = 0; x < 8; x++)
      h = (h << 1n) | (gray[y * 9 + x] < gray[y * 9 + x + 1] ? 1n : 0n)
  return h
}

export function hamming(a: bigint, b: bigint): number {
  let x = a ^ b
  let n = 0
  while (x) {
    n += Number(x & 1n)
    x >>= 1n
  }
  return n
}

export function verdict(distance: number): Verdict {
  return distance <= SAME_MAX
    ? "same"
    : distance <= MINOR_MAX
      ? "minor"
      : "changed"
}

function duration(mp4: string): number {
  const r = spawnSync(
    "ffprobe",
    ["-v", "error", "-show_entries", "format=duration", "-of", "csv=p=0", mp4],
    { encoding: "utf8" }
  )
  const d = Number.parseFloat(r.stdout)
  if (r.status !== 0 || !Number.isFinite(d) || d <= 0)
    throw new PerceptualError("step_failed", `ffprobe could not read ${mp4}`)
  return d
}

/** The dHash of the frame at `t` seconds. */
export function frameHash(mp4: string, t: number): bigint {
  const r = spawnSync(
    "ffmpeg",
    [
      "-v",
      "error",
      "-ss",
      t.toFixed(3),
      "-i",
      mp4,
      "-frames:v",
      "1",
      "-vf",
      "scale=9:8:flags=area,format=gray",
      "-f",
      "rawvideo",
      "pipe:1",
    ],
    { maxBuffer: 1 << 20 }
  )
  if (r.status !== 0 || !r.stdout || r.stdout.length !== 72)
    throw new PerceptualError(
      "step_failed",
      `ffmpeg could not read a frame at ${t.toFixed(2)} s of ${mp4}`
    )
  return dhash(new Uint8Array(r.stdout))
}

/** build/timeline.json of a work dir. */
export function readTimeline(work: string): TimelineRow[] {
  const f = workFile(work, "build/timeline.json")
  if (!existsSync(f))
    throw new PerceptualError(
      "result_missing",
      "no build/timeline.json; run a full build first"
    )
  let rows: unknown
  let text: string
  try {
    text = readFileSync(f, "utf8")
  } catch (e) {
    throw new PerceptualError(
      "result_missing",
      `could not read build/timeline.json: ${e instanceof Error ? e.message : String(e)}`
    )
  }
  try {
    rows = JSON.parse(text)
  } catch {
    throw new PerceptualError(
      "result_missing",
      "build/timeline.json is not JSON"
    )
  }
  // A row without a finite start or a positive length would sample nowhere
  // and silently drop its scene from the diff: refuse the timeline instead.
  const valid = (r: unknown): r is TimelineRow => {
    const x = r as Partial<TimelineRow> | null
    return (
      !!x &&
      typeof x.scene === "string" &&
      Number.isFinite(x.start) &&
      (x.start as number) >= 0 &&
      Number.isFinite(x.dur) &&
      (x.dur as number) > 0
    )
  }
  if (!Array.isArray(rows) || !rows.length || !rows.every(valid))
    throw new PerceptualError(
      "result_missing",
      "build/timeline.json has no scenes, or a scene without a start and length; run a full build"
    )
  return rows
}

/** Compares two cuts scene by scene. `hash` is injectable for tests. */
export function perceptualDiff(o: {
  oldMp4: string
  newMp4: string
  timeline: TimelineRow[]
  title?: string
  hash?: (mp4: string, t: number) => bigint
  durations?: { old: number; new: number }
}): PerceptualDiff {
  const hash = o.hash ?? frameHash
  const oldDur = o.durations?.old ?? duration(o.oldMp4)
  const newDur = o.durations?.new ?? duration(o.newMp4)
  const last = (d: number) => Math.max(0, d - 0.05)
  // A stale timeline would sample only the clamped last frame of the cut.
  const beyond = o.timeline.find((row) => row.start >= newDur)
  if (beyond)
    throw new PerceptualError(
      "result_missing",
      `timeline scene ${beyond.scene} starts at ${beyond.start} s, past the ${newDur} s cut; rebuild the timeline`
    )
  const scenes = o.timeline.map((row): SceneDiff => {
    const ds = SAMPLES.map((f) => {
      const t = Math.min(row.start + row.dur * f, last(newDur))
      const tOld = Math.min((t / newDur) * oldDur, last(oldDur))
      return hamming(hash(o.oldMp4, tOld), hash(o.newMp4, t))
    })
    const distance =
      Math.round((ds.reduce((a, b) => a + b, 0) / ds.length) * 10) / 10
    return {
      scene: row.scene,
      start: Math.round(row.start * 100) / 100,
      dur: Math.round(row.dur * 100) / 100,
      distance,
      maxDistance: Math.max(...ds),
      verdict: verdict(distance),
    }
  })
  const diff = {
    oldDurationSec: Math.round(oldDur * 100) / 100,
    newDurationSec: Math.round(newDur * 100) / 100,
    scenes,
    changed: scenes.filter((s) => s.verdict !== "same").map((s) => s.scene),
  }
  return { ...diff, markdown: diffMarkdown(diff, o.title) }
}

/** The PR-body table for one video. */
export function diffMarkdown(
  d: Omit<PerceptualDiff, "markdown">,
  title?: string
): string {
  const cell = (s: string) => s.replace(/[|\r\n`]/g, " ")
  const lines = [
    `**${cell(title ?? "Video")}**: ${d.oldDurationSec} s → ${d.newDurationSec} s, ` +
      (d.changed.length
        ? `${d.changed.length} of ${d.scenes.length} scene(s) changed`
        : `no scene changed visibly`),
    "",
    "| Scene | In new cut | dHash distance (mean / max of 64) | Verdict |",
    "| --- | --- | --- | --- |",
    ...d.scenes.map(
      (s) =>
        `| ${cell(s.scene)} | ${s.start}–${Math.round((s.start + s.dur) * 100) / 100} s | ${s.distance} / ${s.maxDistance} | ${s.verdict} |`
    ),
  ]
  return lines.join("\n")
}
