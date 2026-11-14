/**
 * "Your Week in Chords": the pure mapping from a week of memory aggregates to
 * a seven-bar chord progression and a playable score. No audio, no DOM; the
 * synth (weekSynth.ts) and the surface only read what this file returns.
 *
 * The mapping, one bar per day:
 * - the day's dominant subject picks the chord root. The week's most present
 *   subject is the tonic, and the others are seated on the circle of fifths
 *   so that subjects sharing days sit next to each other and unrelated ones
 *   sit far away;
 * - the day's tone picks the quality: calm maj7, joyful add9, tense m7,
 *   chaotic 7sus4;
 * - memory density picks the arpeggio speed (2 to 8 notes a bar);
 * - a day with no memories is a rest;
 * - the last sounding bar resolves: a calm or joyful week comes home to the
 *   tonic, a chaotic week hangs on an unresolved sus4.
 */

export type WeekTone = "calm" | "tense" | "joyful" | "chaotic"
export const WEEK_TONES: readonly WeekTone[] = [
  "calm",
  "joyful",
  "tense",
  "chaotic",
]

export interface WeekSubjectInput {
  id: string
  label: string
  count: number
}

export interface WeekDayInput {
  date: string
  memoryCount: number
  /** The day's subjects, most present first (the first one is dominant). */
  subjects: WeekSubjectInput[]
  tone: WeekTone | null
  caption: string | null
}

export type ChordQuality = "maj7" | "add9" | "m7" | "7sus4" | "sus4"

export interface WeekBar {
  index: number
  date: string
  rest: boolean
  tone: WeekTone | null
  subject: { id: string; label: string } | null
  /** Seat on the circle of fifths relative to the tonic (0). */
  slot: number
  rootPc: number
  rootName: string
  quality: ChordQuality
  /** Display name, e.g. "Am7". Empty for a rest. */
  name: string
  /** Arpeggio notes per bar. 0 for a rest. */
  steps: number
  /** MIDI notes of the arpeggio, in playing order. */
  arpeggio: number[]
  /** MIDI notes of the sustained pad chord. */
  pad: number[]
  bass: number
  caption: string | null
  memoryCount: number
  /** Set on the final sounding bar only. */
  cadence: "home" | "unresolved" | null
}

export interface WeekProgression {
  key: { pc: number; name: string }
  weekTone: WeekTone
  bpm: number
  barSeconds: number
  totalSeconds: number
  bars: WeekBar[]
}

export interface ScoreNote {
  voice: "vibe" | "pad" | "bass"
  midi: number
  /** Seconds from the start of the progression. */
  start: number
  duration: number
  velocity: number
  bar: number
  /** Arpeggio step within the bar, for the visual. -1 for pad and bass. */
  step: number
}

export const PITCH_NAMES = [
  "C",
  "Db",
  "D",
  "Eb",
  "E",
  "F",
  "Gb",
  "G",
  "Ab",
  "A",
  "Bb",
  "B",
] as const

/** Keys that sit well on a vibraphone, picked by the tonic subject. */
const KEY_CHOICES = [5, 10, 3, 0, 7, 2, 8] as const

const INTERVALS: Record<ChordQuality, number[]> = {
  maj7: [0, 4, 7, 11],
  add9: [0, 4, 7, 14],
  m7: [0, 3, 7, 10],
  "7sus4": [0, 5, 7, 10],
  sus4: [0, 5, 7, 12],
}

const SUFFIX: Record<ChordQuality, string> = {
  maj7: "maj7",
  add9: "add9",
  m7: "m7",
  "7sus4": "7sus4",
  sus4: "sus4",
}

const TONE_QUALITY: Record<WeekTone, ChordQuality> = {
  calm: "maj7",
  joyful: "add9",
  tense: "m7",
  chaotic: "7sus4",
}

export const DEFAULT_BPM = 84

const mod12 = (n: number) => ((n % 12) + 12) % 12

/** Stable, platform-independent string hash (FNV-1a). */
export function stableHash(text: string): number {
  let hash = 0x811c9dc5
  for (let i = 0; i < text.length; i++) {
    hash ^= text.charCodeAt(i)
    hash = Math.imul(hash, 0x01000193)
  }
  return hash >>> 0
}

export const chordName = (rootPc: number, quality: ChordQuality) =>
  `${PITCH_NAMES[mod12(rootPc)]}${SUFFIX[quality]}`

/** Arpeggio notes per bar from the day's share of the busiest day. */
export function arpeggioSteps(count: number, maxCount: number): number {
  if (count <= 0 || maxCount <= 0) return 0
  const ratio = count / maxCount
  if (ratio >= 0.85) return 8
  if (ratio >= 0.6) return 6
  if (ratio >= 0.4) return 4
  if (ratio >= 0.2) return 3
  return 2
}

/**
 * The week's overall tone when the server did not name one: two or more
 * chaotic days make a chaotic week; otherwise the most common sounding tone,
 * ties going to the more restless one.
 */
export function inferWeekTone(days: WeekDayInput[]): WeekTone {
  const sounding = days.filter((day) => day.memoryCount > 0)
  const counts = new Map<WeekTone, number>()
  for (const day of sounding) {
    const tone = day.tone ?? "calm"
    counts.set(tone, (counts.get(tone) ?? 0) + 1)
  }
  if ((counts.get("chaotic") ?? 0) >= 2) return "chaotic"
  const order: WeekTone[] = ["chaotic", "tense", "joyful", "calm"]
  let best: WeekTone = "calm"
  let bestCount = 0
  for (const tone of order) {
    const count = counts.get(tone) ?? 0
    if (count > bestCount) {
      best = tone
      bestCount = count
    }
  }
  return best
}

/** How many days two subjects share across the week. */
function affinity(days: WeekDayInput[]) {
  const pairs = new Map<string, number>()
  const key = (a: string, b: string) =>
    a < b ? `${a}\u0000${b}` : `${b}\u0000${a}`
  for (const day of days) {
    const ids = [...new Set(day.subjects.map((subject) => subject.id))]
    for (let i = 0; i < ids.length; i++)
      for (let j = i + 1; j < ids.length; j++) {
        const k = key(ids[i], ids[j])
        pairs.set(k, (pairs.get(k) ?? 0) + 1)
      }
  }
  return (a: string, b: string) => pairs.get(key(a, b)) ?? 0
}

/** Candidate seats, dominant side first: 1, -1, 2, -2, ... */
const SEATS = [1, -1, 2, -2, 3, -3, 4, -4, 5, -5, 6]

/**
 * Seat each dominant subject on the circle of fifths. The tonic subject is
 * 0. Every other subject takes the free seat that minimises distance to the
 * subjects it shares days with, keeps away from those it never meets, and
 * stays near home. Deterministic for a given input.
 */
export function seatSubjects(days: WeekDayInput[]): Map<string, number> {
  const totals = new Map<string, number>()
  for (const day of days)
    for (const subject of day.subjects)
      totals.set(subject.id, (totals.get(subject.id) ?? 0) + subject.count)
  const dominant = [
    ...new Set(
      days
        .filter((day) => day.memoryCount > 0 && day.subjects.length > 0)
        .map((day) => day.subjects[0].id)
    ),
  ]
  const ranked = [...totals.keys()].sort(
    (a, b) => (totals.get(b) ?? 0) - (totals.get(a) ?? 0) || (a < b ? -1 : 1)
  )
  const seats = new Map<string, number>()
  if (ranked.length === 0) return seats
  const tonic = ranked[0]
  seats.set(tonic, 0)
  const near = affinity(days)
  const order = dominant
    .filter((id) => id !== tonic)
    .sort(
      (a, b) =>
        near(b, tonic) - near(a, tonic) ||
        (totals.get(b) ?? 0) - (totals.get(a) ?? 0) ||
        (a < b ? -1 : 1)
    )
  for (const id of order) {
    let bestSeat = 0
    let bestCost = Number.POSITIVE_INFINITY
    const taken = new Set(seats.values())
    for (const seat of SEATS) {
      if (taken.has(seat)) continue
      let cost = 0.25 * Math.abs(seat)
      for (const [other, otherSeat] of seats) {
        const shared = near(id, other)
        const distance = Math.abs(seat - otherSeat)
        cost += shared > 0 ? shared * distance : 2 / distance
      }
      if (cost < bestCost - 1e-9) {
        bestCost = cost
        bestSeat = seat
      }
    }
    seats.set(id, bestSeat)
  }
  return seats
}

/** The MIDI root in the vibraphone's warm middle (F3 to E4). */
const rootMidi = (pc: number) => 53 + mod12(pc - 5)

function voice(rootPc: number, quality: ChordQuality, steps: number) {
  const root = rootMidi(rootPc)
  const chord = INTERVALS[quality].map((interval) => root + interval)
  const ladder = [...chord, ...chord.map((note) => note + 12)]
  const indices =
    steps === 2 ? [0, 2] : Array.from({ length: steps }, (_, i) => i)
  return {
    arpeggio: indices.map((i) => ladder[i % ladder.length]),
    pad: chord.slice(0, 3).map((note) => note - 12),
    bass: root - 24,
  }
}

export interface BuildOptions {
  bpm?: number
  weekTone?: WeekTone | null
}

/** Data in, progression out. Always seven bars when given seven days. */
export function buildProgression(
  days: WeekDayInput[],
  options: BuildOptions = {}
): WeekProgression {
  const bpm = options.bpm ?? DEFAULT_BPM
  const barSeconds = 240 / bpm
  const weekTone = options.weekTone ?? inferWeekTone(days)
  const seats = seatSubjects(days)
  const tonicId = [...seats].find(([, seat]) => seat === 0)?.[0]
  const keyPc = tonicId
    ? KEY_CHOICES[stableHash(tonicId) % KEY_CHOICES.length]
    : 5
  const maxCount = Math.max(0, ...days.map((day) => day.memoryCount))
  const lastSounding = days.reduce(
    (last, day, index) => (day.memoryCount > 0 ? index : last),
    -1
  )

  const bars = days.map((day, index): WeekBar => {
    const subject = day.subjects[0]
    const rest = day.memoryCount <= 0
    const tone = rest ? null : (day.tone ?? "calm")
    let slot = subject ? (seats.get(subject.id) ?? 0) : 0
    let quality: ChordQuality = tone ? TONE_QUALITY[tone] : "maj7"
    let cadence: WeekBar["cadence"] = null
    if (!rest && index === lastSounding) {
      if (weekTone === "chaotic") {
        quality = "sus4"
        cadence = "unresolved"
      } else if (weekTone === "calm" || weekTone === "joyful") {
        slot = 0
        quality = weekTone === "calm" ? "maj7" : "add9"
        cadence = "home"
      }
    }
    const rootPc = mod12(keyPc + 7 * slot)
    const steps = rest ? 0 : arpeggioSteps(day.memoryCount, maxCount)
    const voiced = rest
      ? { arpeggio: [], pad: [], bass: 0 }
      : voice(rootPc, quality, steps)
    return {
      index,
      date: day.date,
      rest,
      tone,
      subject: subject ? { id: subject.id, label: subject.label } : null,
      slot,
      rootPc,
      rootName: PITCH_NAMES[rootPc],
      quality,
      name: rest ? "" : chordName(rootPc, quality),
      steps,
      ...voiced,
      caption: day.caption,
      memoryCount: day.memoryCount,
      cadence,
    }
  })

  return {
    key: { pc: keyPc, name: PITCH_NAMES[keyPc] },
    weekTone,
    bpm,
    barSeconds,
    totalSeconds: barSeconds * bars.length,
    bars,
  }
}

/** Every note of the progression, sorted by start time. */
export function buildScore(progression: WeekProgression): ScoreNote[] {
  const notes: ScoreNote[] = []
  const { barSeconds } = progression
  for (const bar of progression.bars) {
    if (bar.rest) continue
    const start = bar.index * barSeconds
    const ring = bar.cadence ? barSeconds * 1.6 : barSeconds
    notes.push({
      voice: "bass",
      midi: bar.bass,
      start,
      duration: ring * 0.95,
      velocity: 0.5,
      bar: bar.index,
      step: -1,
    })
    for (const midi of bar.pad)
      notes.push({
        voice: "pad",
        midi,
        start,
        duration: ring,
        velocity: 0.45,
        bar: bar.index,
        step: -1,
      })
    const stepSeconds = barSeconds / bar.steps
    bar.arpeggio.forEach((midi, step) =>
      notes.push({
        voice: "vibe",
        midi,
        start: start + step * stepSeconds,
        duration: Math.min(2.6, Math.max(1.2, stepSeconds * 3)),
        velocity: step === 0 ? 0.8 : 0.55 + 0.1 * ((step * 3) % 2),
        bar: bar.index,
        step,
      })
    )
  }
  return notes.sort((a, b) => a.start - b.start || a.midi - b.midi)
}

/** The bar playing at a position, clamped to the progression. */
export function barAt(progression: WeekProgression, seconds: number): number {
  const index = Math.floor(seconds / progression.barSeconds)
  return Math.max(0, Math.min(progression.bars.length - 1, index))
}

/** The arpeggio step sounding at a position within its bar, or -1. */
export function stepAt(progression: WeekProgression, seconds: number): number {
  const bar = progression.bars[barAt(progression, seconds)]
  if (!bar || bar.rest || bar.steps === 0) return -1
  const within = seconds - bar.index * progression.barSeconds
  return Math.max(
    0,
    Math.min(
      bar.steps - 1,
      Math.floor(within / (progression.barSeconds / bar.steps))
    )
  )
}

export const midiToHz = (midi: number) => 440 * 2 ** ((midi - 69) / 12)

/**
 * Encode channels as a 16-bit PCM WAV file. Samples are clamped to [-1, 1].
 * Channels must share one length.
 */
export function encodeWav(
  channels: Float32Array[],
  sampleRate: number
): ArrayBuffer {
  const channelCount = Math.max(1, channels.length)
  const frames = channels[0]?.length ?? 0
  const bytesPerSample = 2
  const dataBytes = frames * channelCount * bytesPerSample
  const buffer = new ArrayBuffer(44 + dataBytes)
  const view = new DataView(buffer)
  const ascii = (offset: number, text: string) => {
    for (let i = 0; i < text.length; i++)
      view.setUint8(offset + i, text.charCodeAt(i))
  }
  ascii(0, "RIFF")
  view.setUint32(4, 36 + dataBytes, true)
  ascii(8, "WAVE")
  ascii(12, "fmt ")
  view.setUint32(16, 16, true)
  view.setUint16(20, 1, true)
  view.setUint16(22, channelCount, true)
  view.setUint32(24, sampleRate, true)
  view.setUint32(28, sampleRate * channelCount * bytesPerSample, true)
  view.setUint16(32, channelCount * bytesPerSample, true)
  view.setUint16(34, 16, true)
  ascii(36, "data")
  view.setUint32(40, dataBytes, true)
  let offset = 44
  for (let frame = 0; frame < frames; frame++)
    for (let channel = 0; channel < channelCount; channel++) {
      const sample = Math.max(-1, Math.min(1, channels[channel]?.[frame] ?? 0))
      view.setInt16(
        offset,
        sample < 0 ? sample * 0x8000 : sample * 0x7fff,
        true
      )
      offset += bytesPerSample
    }
  return buffer
}

/**
 * A small deterministic envelope for the Home card's mini waveform: one
 * value in [0, 1] per point, shaped by each bar's density and rests.
 */
export function waveformPoints(
  progression: WeekProgression,
  pointsPerBar = 6
): number[] {
  const points: number[] = []
  for (const bar of progression.bars)
    for (let i = 0; i < pointsPerBar; i++) {
      if (bar.rest) {
        points.push(0.06)
        continue
      }
      const pulse = (i * bar.steps) / pointsPerBar
      const fall = 1 - (pulse - Math.floor(pulse))
      const level = 0.25 + 0.75 * (bar.steps / 8)
      points.push(Math.max(0.1, Math.min(1, level * (0.55 + 0.45 * fall))))
    }
  return points
}
