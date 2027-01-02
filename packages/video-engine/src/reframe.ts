/**
 * `video-engine reframe` and `video-engine thumbnail`: narrow cuts and cover
 * frames from the built 16:9 cut.
 *
 * The crop is a full-height window that pans sideways. It follows the
 * recorder's `cursor` and `focus` events (record-lib.ts), placed on the cut's
 * clock with build/timeline.json, so the cursor and the element it points at
 * or types into stay in frame. Moves ease in and out; a target already inside
 * the window (with a margin) does not move it. A target wider than the window
 * cannot fit: the window then keeps the cursor and as much of the element as
 * it can, and the result lists it under `warnings` for review.
 *
 * Captions are re-wrapped for the narrow frame into <stem>-<aspect>.srt, and
 * muxed into the MP4 as a soft track like the 16:9 cut's.
 */
import { spawnSync } from "node:child_process"
import {
  existsSync,
  readFileSync,
  renameSync,
  rmSync,
  statSync,
  writeFileSync,
} from "node:fs"
import { basename } from "node:path"

import { outputFile, workFile } from "./confine"
import { builtMp4 } from "./inspect"

/** The cut's frame and where build.py places the 1600x900 viewport in it. */
export const FRAME = { w: 1920, h: 1080 }
export const VIEWPORT_AT = { x: 160, y: 118 }
const FPS = 30

export const ASPECTS = {
  "9:16": { cropW: 608, outW: 1080, outH: 1920, slug: "9x16", maxLine: 24 },
  "1:1": { cropW: 1080, outW: 1080, outH: 1080, slug: "1x1", maxLine: 32 },
} as const
export type Aspect = keyof typeof ASPECTS

export class ReframeError extends Error {
  constructor(
    readonly code: string,
    message: string,
    readonly exitCode = 1
  ) {
    super(message)
  }
}

export interface Box {
  x: number
  y: number
  w: number
  h: number
}

/** A recorder event as events.json holds it. */
export interface RecEvent {
  t: number
  type: string
  data?: unknown
}

export interface TimelineScene {
  scene: string
  start: number
  dur: number
}

/** Something to keep in frame from time `t` on, in cut pixels. */
export interface Target {
  t: number
  /** When the cursor arrives; the pan finishes by then where it can. */
  arrive: number
  scene: string
  /** Horizontal extent that must stay visible. */
  left: number
  right: number
  /** The cursor's x, when the target came from a cursor move. */
  cursor?: number
}

export interface Warning {
  t: number
  scene: string
  reason: string
}

const num = (v: unknown): v is number =>
  typeof v === "number" && Number.isFinite(v)

function boxOf(v: unknown): Box | null {
  if (!v || typeof v !== "object") return null
  const b = v as Record<string, unknown>
  return num(b.x) && num(b.y) && num(b.w) && num(b.h) && b.w > 0 && b.h > 0
    ? { x: b.x, y: b.y, w: b.w, h: b.h }
    : null
}

/**
 * Targets on the cut's clock from each scene's events: a cursor move keeps
 * the cursor and its element; a focus keeps the focused element.
 */
export function targetsFor(
  timeline: TimelineScene[],
  eventsByScene: Record<string, RecEvent[]>
): Target[] {
  const out: Target[] = []
  for (const sc of timeline) {
    const end = sc.start + sc.dur
    for (const e of eventsByScene[sc.scene] ?? []) {
      if (e.type !== "cursor" && e.type !== "focus") continue
      const d = (e.data ?? {}) as Record<string, unknown>
      const box = boxOf(d.box)
      const t = sc.start + Math.max(0, e.t)
      if (t >= end) continue
      if (e.type === "cursor") {
        if (!num(d.x) || !num(d.y)) continue
        const cx = VIEWPORT_AT.x + d.x
        const ms = num(d.ms) ? Math.max(0, d.ms) : 650
        const left = box ? Math.min(cx, VIEWPORT_AT.x + box.x) : cx
        const right = box ? Math.max(cx, VIEWPORT_AT.x + box.x + box.w) : cx
        out.push({
          t,
          arrive: Math.min(end, t + ms / 1000),
          scene: sc.scene,
          left,
          right,
          cursor: cx,
        })
      } else if (box) {
        out.push({
          t,
          arrive: t,
          scene: sc.scene,
          left: VIEWPORT_AT.x + box.x,
          right: VIEWPORT_AT.x + box.x + box.w,
        })
      }
    }
  }
  return out.sort((a, b) => a.t - b.t)
}

const clamp = (v: number, lo: number, hi: number) =>
  Math.min(hi, Math.max(lo, v))

/** Smoothstep-like cubic ease, 0..1 -> 0..1 with zero slope at both ends. */
export const ease = (u: number) => {
  const x = clamp(u, 0, 1)
  return x < 0.5 ? 4 * x * x * x : 1 - (-2 * x + 2) ** 3 / 2
}

/** Margin kept between a target and the window's edges, in cut pixels. */
const MARGIN = 24

/**
 * The window's left edge that keeps the target in view, moving as little as
 * possible from `from`. null: it already fits with the margin.
 */
export function placeFor(
  target: Target,
  from: number,
  cropW: number
): { x: number; fits: boolean } | null {
  const maxX = FRAME.w - cropW
  const width = target.right - target.left
  if (width + 2 * MARGIN <= cropW) {
    if (target.left - MARGIN >= from && target.right + MARGIN <= from + cropW)
      return null
    // Smallest move that brings the whole target in with its margin.
    const x =
      target.left - MARGIN < from
        ? target.left - MARGIN
        : target.right + MARGIN - cropW
    return { x: clamp(x, 0, maxX), fits: true }
  }
  if (width <= cropW) {
    // Fits without the full margin: center it.
    return {
      x: clamp((target.left + target.right - cropW) / 2, 0, maxX),
      fits: true,
    }
  }
  // Wider than the window: keep the cursor, and as much element as possible
  // on its side (the element's start, where labels and inputs begin).
  const c = target.cursor ?? (target.left + target.right) / 2
  const x = clamp(
    Math.max(target.left, c - cropW + MARGIN),
    c - cropW + MARGIN,
    c - MARGIN
  )
  return { x: clamp(x, 0, maxX), fits: false }
}

interface Move {
  t0: number
  t1: number
  from: number
  to: number
  /** A later move took over here; the window holds this move's curve until then. */
  stop?: number
}

/**
 * Pan length for a move of `dx` pixels: quick for nudges, never a snap. The
 * ease peaks at 3x the average speed, so 600 px/s averages 1800 px/s at most.
 */
export const PAN_PX_PER_SEC = 600
export const panSec = (dx: number) =>
  clamp(Math.abs(dx) / PAN_PX_PER_SEC, 0.4, 1.4)

export interface CropPath {
  /** Window left edge at time t. */
  at(t: number): number
  moves: Move[]
  warnings: Warning[]
}

/**
 * The window's path over the cut. Each scene starts with a hard cut, so the
 * window jumps to the scene's first target there; later targets ease. A move
 * starts at the target's time and ends by the cursor's arrival where the pan
 * is short enough, else runs its full length; a new target mid-move starts
 * from wherever the window is.
 */
export function cropPath(
  timeline: TimelineScene[],
  targets: Target[],
  cropW: number
): CropPath {
  const center = (FRAME.w - cropW) / 2
  const moves: Move[] = []
  const warnings: Warning[] = []
  const pos = (t: number) => {
    let x = center
    for (const m of moves) {
      if (t < m.t0) break
      const u = Math.min(t, m.stop ?? t)
      x =
        u >= m.t1
          ? m.to
          : m.from + (m.to - m.from) * ease((u - m.t0) / (m.t1 - m.t0))
    }
    return x
  }
  for (const sc of timeline) {
    const own = targets.filter((g) => g.scene === sc.scene)
    let x = center
    if (own.length) {
      const first = placeFor(own[0], center, cropW)
      x = first ? first.x : center
    }
    // The cut: an instant move at the scene's start.
    moves.push({ t0: sc.start, t1: sc.start, from: x, to: x })
    for (const g of own) {
      const now = pos(g.t)
      const p = placeFor(g, now, cropW)
      if (p && !p.fits)
        warnings.push({
          t: Math.round(g.t * 1000) / 1000,
          scene: g.scene,
          reason: "the element is wider than the frame; the cursor is kept",
        })
      if (!p || Math.abs(p.x - now) < 1) continue
      const len = panSec(p.x - now)
      const t1 = Math.min(sc.start + sc.dur, Math.max(g.t + len, g.arrive))
      // A move still running at g.t stops where it is; this one goes on from there.
      const last = moves[moves.length - 1]
      if (last.t1 > g.t) last.stop = g.t
      moves.push({ t0: g.t, t1: Math.max(t1, g.t + 0.001), from: now, to: p.x })
    }
  }
  // Intro and outro (outside every scene) sit centered.
  const first = timeline[0]
  if (first && first.start > 0)
    moves.unshift({ t0: 0, t1: 0, from: center, to: center })
  const lastScene = timeline[timeline.length - 1]
  if (lastScene)
    moves.push({
      t0: lastScene.start + lastScene.dur,
      t1: lastScene.start + lastScene.dur,
      from: center,
      to: center,
    })
  return { at: pos, moves, warnings }
}

/** ffmpeg sendcmd lines setting the crop's x once per frame where it moves. */
export function sendcmds(path: CropPath, durationSec: number): string {
  const lines: string[] = []
  let prev = Number.NaN
  const frames = Math.ceil(durationSec * FPS)
  for (let i = 0; i <= frames; i++) {
    const t = i / FPS
    const x = Math.round(path.at(t) / 2) * 2
    if (x === prev) continue
    prev = x
    lines.push(`${t.toFixed(4)} crop x ${x};`)
  }
  return lines.join("\n") + "\n"
}

// ---------------------------------------------------------------- captions

interface Cue {
  start: string
  end: string
  text: string
}

export function parseSrt(srt: string): Cue[] {
  return srt
    .replace(/^﻿/, "")
    .replace(/\r\n/g, "\n")
    .split(/\n{2,}/)
    .map((b) => b.trim().split("\n"))
    .filter((l) => l.length >= 3 && l[1].includes("-->"))
    .map((l) => {
      const [start, end] = l[1].split("-->").map((s) => s.trim())
      return { start, end, text: l.slice(2).join(" ") }
    })
}

const srtSec = (s: string) => {
  const m = /^(\d+):(\d+):(\d+)[,.](\d+)$/.exec(s)
  return m ? +m[1] * 3600 + +m[2] * 60 + +m[3] + +m[4] / 1000 : 0
}
const srtTs = (t: number) => {
  const ms = Math.max(0, Math.round(t * 1000))
  const p = (n: number, w = 2) => String(n).padStart(w, "0")
  return `${p(Math.floor(ms / 3600000))}:${p(Math.floor(ms / 60000) % 60)}:${p(Math.floor(ms / 1000) % 60)},${p(ms % 1000, 3)}`
}

/** Greedy word wrap to lines of at most `max` characters. */
export function wrapLines(text: string, max: number): string[] {
  const lines: string[] = []
  let cur = ""
  for (const word of text.split(/\s+/).filter(Boolean)) {
    for (let i = 0; i < word.length; i += max) {
      const piece = word.slice(i, i + max)
      if (cur && cur.length + 1 + piece.length > max) {
        lines.push(cur)
        cur = piece
      } else cur = cur ? `${cur} ${piece}` : piece
    }
  }
  if (cur) lines.push(cur)
  return lines
}

/**
 * Re-wraps captions for a narrow frame: at most two lines of `maxLine`
 * characters per cue. A cue that needs more is split into consecutive cues,
 * its time shared by character count.
 */
export function rewrapSrt(srt: string, maxLine: number): string {
  const out: { a: number; b: number; text: string }[] = []
  for (const cue of parseSrt(srt)) {
    const lines = wrapLines(cue.text, maxLine)
    const a = srtSec(cue.start)
    const b = srtSec(cue.end)
    const groups: string[][] = []
    for (let i = 0; i < lines.length; i += 2) groups.push(lines.slice(i, i + 2))
    const total = groups.reduce((s, g) => s + g.join(" ").length, 0) || 1
    let t = a
    groups.forEach((g, i) => {
      const end =
        i === groups.length - 1 ? b : t + ((b - a) * g.join(" ").length) / total
      out.push({ a: t, b: end, text: g.join("\n") })
      t = end
    })
  }
  return out
    .map((c, i) => `${i + 1}\n${srtTs(c.a)} --> ${srtTs(c.b)}\n${c.text}\n`)
    .join("\n")
}

// ---------------------------------------------------------------- commands

function readJSON<T>(file: string, what: string): T {
  if (!existsSync(file))
    throw new ReframeError(
      "result_missing",
      `no ${what} at ${file}; run video-engine build first`
    )
  return JSON.parse(readFileSync(file, "utf8")) as T
}

function ffmpeg(args: string[], what: string) {
  const r = spawnSync("ffmpeg", ["-y", "-v", "error", ...args], {
    encoding: "utf8",
    maxBuffer: 16 * 1024 * 1024,
  })
  if (r.status !== 0)
    throw new ReframeError(
      "step_failed",
      `${what} failed: ${(r.stderr || "").trim().slice(-400)}`
    )
}

function durationOf(mp4: string): number {
  const r = spawnSync(
    "ffprobe",
    ["-v", "error", "-show_entries", "format=duration", "-of", "csv=p=0", mp4],
    { encoding: "utf8" }
  )
  const d = Number.parseFloat(r.stdout)
  if (r.status !== 0 || !Number.isFinite(d))
    throw new ReframeError(
      "step_failed",
      `ffprobe could not read ${basename(mp4)}`
    )
  return d
}

interface Loaded {
  mp4: string
  srt: string | null
  timeline: TimelineScene[]
  path: (cropW: number) => CropPath
}

function load(work: string, manifest: { output?: string }): Loaded {
  let mp4: string
  try {
    mp4 = builtMp4(work, manifest)
  } catch {
    throw new ReframeError(
      "result_missing",
      "no built cut; run video-engine build first"
    )
  }
  const timeline = readJSON<TimelineScene[]>(
    workFile(work, "build/timeline.json"),
    "build/timeline.json"
  )
  const events: Record<string, RecEvent[]> = {}
  for (const sc of timeline) {
    const f = workFile(work, "rec", sc.scene, "events.json")
    events[sc.scene] = existsSync(f)
      ? (JSON.parse(readFileSync(f, "utf8")) as RecEvent[])
      : []
  }
  const targets = targetsFor(timeline, events)
  const srt = workFile(work, mp4.replace(/\.mp4$/i, ".srt"))
  return {
    mp4,
    srt: existsSync(srt) ? srt : null,
    timeline,
    path: (cropW) => cropPath(timeline, targets, cropW),
  }
}

export interface ReframeResult {
  aspect: Aspect
  mp4: string
  srt: string | null
  width: number
  height: number
  durationSec: number
  moves: number
  warnings: Warning[]
}

export function reframe(opts: {
  work: string
  manifest: { output?: string }
  aspect: Aspect
}): ReframeResult {
  const spec = ASPECTS[opts.aspect]
  const cut = load(opts.work, opts.manifest)
  const duration = durationOf(cut.mp4)
  const path = cut.path(spec.cropW)
  const output = (file: string) => outputFile(opts.work, file)
  const cmds = output(`build/reframe-${spec.slug}.cmd`)
  writeFileSync(cmds, sendcmds(path, duration))
  const stem = cut.mp4.replace(/\.mp4$/i, "")
  const out = output(`${stem}-${spec.slug}.mp4`)
  const tmp = output(`${stem}-${spec.slug}.part.mp4`)
  // Captions go to a temp file too: a failed encode leaves the last good
  // MP4 and SRT pair as it was, and no partial files behind.
  const srt = cut.srt ? output(`${stem}-${spec.slug}.srt`) : null
  const srtTmp = srt ? output(`${stem}-${spec.slug}.part.srt`) : null
  if (cut.srt && srtTmp)
    writeFileSync(
      srtTmp,
      rewrapSrt(readFileSync(cut.srt, "utf8"), spec.maxLine)
    )
  const x0 = Math.round(path.at(0) / 2) * 2
  const vf = `sendcmd=f='${cmds.replace(/'/g, "'\\''")}',crop=${spec.cropW}:${FRAME.h}:${x0}:0,scale=${spec.outW}:${spec.outH}:flags=lanczos,setsar=1,format=yuv420p`
  try {
    ffmpeg(
      [
        "-i",
        cut.mp4,
        ...(srtTmp ? ["-i", srtTmp] : []),
        "-map",
        "0:v:0",
        "-map",
        "0:a:0?",
        ...(srtTmp
          ? [
              "-map",
              "1:s",
              "-c:s",
              "mov_text",
              "-metadata:s:s:0",
              "language=eng",
            ]
          : []),
        "-vf",
        vf,
        "-c:v",
        "libx264",
        "-preset",
        "medium",
        "-crf",
        "20",
        "-r",
        String(FPS),
        "-c:a",
        "copy",
        "-movflags",
        "+faststart",
        tmp,
      ],
      "reframe"
    )
  } catch (e) {
    rmSync(tmp, { force: true })
    if (srtTmp) rmSync(srtTmp, { force: true })
    throw e
  }
  renameSync(tmp, out)
  if (srt && srtTmp) renameSync(srtTmp, srt)
  writeFileSync(
    output(`build/reframe-${spec.slug}.json`),
    JSON.stringify(
      {
        aspect: opts.aspect,
        cropW: spec.cropW,
        moves: path.moves,
        warnings: path.warnings,
      },
      null,
      1
    )
  )
  return {
    aspect: opts.aspect,
    mp4: out,
    srt,
    width: spec.outW,
    height: spec.outH,
    durationSec: Math.round(durationOf(out) * 1000) / 1000,
    moves: path.moves.length,
    warnings: path.warnings,
  }
}

/**
 * The cover frame's time: `at` when given (clamped into the cut), else the
 * midpoint of the longest scene, which is usually the feature itself rather
 * than a setup or sign-off scene.
 */
export function thumbnailTime(
  timeline: TimelineScene[],
  duration: number,
  at?: number
): number {
  if (at !== undefined) return clamp(at, 0, Math.max(0, duration - 0.05))
  const longest = [...timeline].sort((a, b) => b.dur - a.dur)[0]
  return longest ? longest.start + longest.dur / 2 : duration / 2
}

export const MAX_THUMB_BYTES = 2 * 1024 * 1024

export interface ThumbnailResult {
  t: number
  scene: string | null
  landscape: string
  portrait: string
}

export function thumbnail(opts: {
  work: string
  manifest: { output?: string }
  at?: number
}): ThumbnailResult {
  const cut = load(opts.work, opts.manifest)
  const duration = durationOf(cut.mp4)
  const t = thumbnailTime(cut.timeline, duration, opts.at)
  const scene =
    cut.timeline.find((s) => t >= s.start && t < s.start + s.dur)?.scene ?? null
  const stem = cut.mp4.replace(/\.mp4$/i, "")
  const x = Math.round(cut.path(ASPECTS["9:16"].cropW).at(t) / 2) * 2
  const shots = [
    {
      file: outputFile(opts.work, `${stem}-thumb.jpg`),
      vf: "scale=1280:720:flags=lanczos",
    },
    {
      file: outputFile(opts.work, `${stem}-thumb-9x16.jpg`),
      vf: `crop=${ASPECTS["9:16"].cropW}:${FRAME.h}:${x}:0,scale=720:1280:flags=lanczos`,
    },
  ]
  for (const shot of shots) {
    // Quality steps down until the JPEG fits the Library's thumbnail budget.
    for (const q of [2, 4, 6, 9, 13]) {
      ffmpeg(
        [
          "-ss",
          t.toFixed(3),
          "-i",
          cut.mp4,
          "-frames:v",
          "1",
          "-vf",
          shot.vf,
          "-q:v",
          String(q),
          shot.file,
        ],
        "thumbnail"
      )
      if (statSync(shot.file).size <= MAX_THUMB_BYTES) break
    }
    if (statSync(shot.file).size > MAX_THUMB_BYTES) {
      rmSync(shot.file, { force: true })
      throw new ReframeError(
        "step_failed",
        `${basename(shot.file)} stays over ${MAX_THUMB_BYTES} bytes`
      )
    }
  }
  return {
    t: Math.round(t * 1000) / 1000,
    scene,
    landscape: shots[0].file,
    portrait: shots[1].file,
  }
}
