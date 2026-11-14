/**
 * One shared player for the Home card and /week, so playback started on Home
 * keeps going when the surface opens. Plain module state drives the audio;
 * signals mirror it for the UI.
 *
 * Audio unlock: browsers (iOS Safari above all) only start an AudioContext
 * from a user gesture, so the context is created inside the first play tap,
 * resumed there, and primed with one silent sample.
 */
import { createSignal } from "solid-js"
import {
  buildScore,
  encodeWav,
  type ScoreNote,
  type WeekProgression,
} from "./weekMusic"
import {
  createGraph,
  EXPORT_TAIL_SECONDS,
  scheduleScore,
  type SynthBuses,
} from "./weekSynth"

type AudioContextCtor = typeof AudioContext

const [playing, setPlaying] = createSignal(false)
const [position, writePosition] = createSignal(0)
const [looping, setLooping] = createSignal(false)
const [exporting, setExporting] = createSignal(false)
const [loadedKey, setLoadedKey] = createSignal<string | null>(null)

export { exporting, loadedKey, looping, playing, position }

interface Pass {
  gains: GainNode[]
  nodes: Array<{ stop: (when?: number) => void }>
  /** Context time at which `from` sounds. */
  startAt: number
  from: number
}

let ctx: AudioContext | null = null
let buses: SynthBuses | null = null
let progression: WeekProgression | null = null
let score: ScoreNote[] = []
let current: Pass | null = null
let queued: Pass | null = null
let frame = 0
let timer: ReturnType<typeof setInterval> | null = null
let isPlaying = false
let isLooping = false
let resting = 0
/** Mirrors `position` without waiting for a reactive flush. */
let pos = 0
let currentKey: string | null = null
const setPosition = (seconds: number) => {
  pos = seconds
  writePosition(seconds)
}

export const audioSupported = () =>
  typeof window !== "undefined" &&
  !!(
    window.AudioContext ??
    (window as unknown as { webkitAudioContext?: AudioContextCtor })
      .webkitAudioContext
  )

function context(): AudioContext | null {
  if (ctx) return ctx
  if (!audioSupported()) return null
  const Ctor =
    window.AudioContext ??
    (window as unknown as { webkitAudioContext: AudioContextCtor })
      .webkitAudioContext
  ctx = new Ctor({ latencyHint: "interactive" })
  // Let Safari play through the ringer switch, like a music app.
  try {
    const session = (
      navigator as unknown as { audioSession?: { type: string } }
    ).audioSession
    if (session) session.type = "playback"
  } catch {
    // Older browsers have no audio session.
  }
  buses = createGraph(ctx, ctx.destination)
  const silent = ctx.createBuffer(1, 1, ctx.sampleRate)
  const primer = ctx.createBufferSource()
  primer.buffer = silent
  primer.connect(ctx.destination)
  primer.start()
  return ctx
}

/** Load a week. Keeps playing only when it is the same week. */
export function loadProgression(key: string, next: WeekProgression) {
  if (currentKey === key && progression) {
    progression = next
    score = buildScore(next)
    return
  }
  stop()
  progression = next
  score = buildScore(next)
  resting = 0
  setPosition(0)
  currentKey = key
  setLoadedKey(key)
}

function startPass(at: number, from: number): Pass | null {
  if (!ctx || !buses) return null
  const vibeGain = ctx.createGain()
  const bedGain = ctx.createGain()
  vibeGain.connect(buses.vibe)
  bedGain.connect(buses.bed)
  const nodes = scheduleScore(
    ctx,
    { vibe: vibeGain, bed: bedGain, send: buses.send },
    score,
    at,
    from
  )
  return { gains: [vibeGain, bedGain], nodes, startAt: at, from }
}

function silence(pass: Pass | null) {
  if (!pass || !ctx) return
  const now = ctx.currentTime
  for (const gain of pass.gains) {
    gain.gain.cancelScheduledValues(now)
    gain.gain.setValueAtTime(gain.gain.value, now)
    gain.gain.linearRampToValueAtTime(0, now + 0.08)
  }
  for (const node of pass.nodes) {
    try {
      node.stop(now + 0.1)
    } catch {
      // Already stopped.
    }
  }
  setTimeout(() => pass.gains.forEach((gain) => gain.disconnect()), 400)
}

function total() {
  return progression?.totalSeconds ?? 0
}

function tick() {
  if (!ctx || !current || !isPlaying) return
  const now = ctx.currentTime
  // A queued loop pass takes over once its downbeat arrives.
  if (queued && now >= queued.startAt) {
    const finished = current
    current = queued
    queued = null
    setTimeout(() => finished.gains.forEach((g) => g.disconnect()), 4000)
  }
  const at = current.from + (now - current.startAt)
  const length = total()
  if (isLooping && !queued && at > length - 0.6) {
    queued = startPass(current.startAt + (length - current.from), 0)
  }
  if (!isLooping && at >= length) {
    isPlaying = false
    setPlaying(false)
    resting = 0
    setPosition(0)
    const finished = current
    current = null
    stopClock()
    setTimeout(() => finished.gains.forEach((g) => g.disconnect()), 4000)
    return
  }
  setPosition(Math.max(0, Math.min(length, at)))
}

function startClock() {
  stopClock()
  const loop = () => {
    tick()
    if (isPlaying) frame = requestAnimationFrame(loop)
  }
  frame = requestAnimationFrame(loop)
  // rAF pauses in background tabs; the interval keeps loops scheduled.
  timer = setInterval(tick, 120)
}

function stopClock() {
  cancelAnimationFrame(frame)
  if (timer) clearInterval(timer)
  timer = null
}

/** Must be called from a user gesture the first time. */
export async function play(from = resting) {
  if (!progression) return false
  const audio = context()
  if (!audio) return false
  if (audio.state !== "running") {
    try {
      await audio.resume()
    } catch {
      return false
    }
  }
  silence(current)
  silence(queued)
  queued = null
  const start = from >= total() - 0.05 ? 0 : Math.max(0, from)
  current = startPass(audio.currentTime + 0.06, start)
  isPlaying = true
  setPlaying(true)
  startClock()
  return true
}

export function pause() {
  if (!isPlaying) return
  resting = pos
  isPlaying = false
  setPlaying(false)
  silence(current)
  silence(queued)
  current = null
  queued = null
  stopClock()
}

export function stop() {
  pause()
  resting = 0
  setPosition(0)
}

export function toggle() {
  if (isPlaying) {
    pause()
    return Promise.resolve(true)
  }
  return play()
}

export function seek(seconds: number) {
  const clamped = Math.max(0, Math.min(total(), seconds))
  resting = clamped
  setPosition(clamped)
  if (isPlaying) void play(clamped)
}

export function setLoop(on: boolean) {
  isLooping = on
  setLooping(on)
  if (!on && queued) {
    silence(queued)
    queued = null
  }
}

/** Render the week offline and encode it as a WAV blob. */
export async function renderWav(): Promise<Blob | null> {
  if (!progression || typeof OfflineAudioContext === "undefined") return null
  setExporting(true)
  try {
    const rate = 44_100
    const length = Math.ceil(
      (progression.totalSeconds + EXPORT_TAIL_SECONDS) * rate
    )
    const offline = new OfflineAudioContext(2, length, rate)
    const graph = createGraph(offline, offline.destination)
    scheduleScore(offline, graph, score, 0.05, 0)
    const rendered = await offline.startRendering()
    const channels = Array.from({ length: rendered.numberOfChannels }, (_, i) =>
      rendered.getChannelData(i)
    )
    return new Blob([encodeWav(channels, rate)], { type: "audio/wav" })
  } finally {
    setExporting(false)
  }
}
