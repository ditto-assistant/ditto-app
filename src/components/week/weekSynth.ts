/**
 * Web Audio voices for "Your Week in Chords": a warm vibraphone (sine
 * partials at the bar's 1 : 4 : 10 ratios, soft mallet attack, motor
 * tremolo), a filtered pad, a round bass, and a convolution reverb whose
 * impulse is generated, not downloaded. The same graph renders live and into
 * an OfflineAudioContext for the WAV export, so the file is what you heard.
 */
import { midiToHz, type ScoreNote } from "./weekMusic"

export interface SynthBuses {
  /** Dry input of the vibraphone voice (goes through the tremolo). */
  vibe: AudioNode
  /** Pad and bass input. */
  bed: AudioNode
  /** Reverb send. */
  send: AudioNode
}

/** Deterministic noise so every export of the same week is identical. */
function mulberry32(seed: number) {
  let a = seed >>> 0
  return () => {
    a = (a + 0x6d2b79f5) >>> 0
    let t = a
    t = Math.imul(t ^ (t >>> 15), t | 1)
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61)
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296
  }
}

/** A soft, dark stereo hall: decaying noise with a gentle pre-delay. */
export function createImpulse(ctx: BaseAudioContext, seconds = 3.2) {
  const rate = ctx.sampleRate
  const length = Math.floor(rate * seconds)
  const impulse = ctx.createBuffer(2, length, rate)
  const random = mulberry32(0x5eed)
  const preDelay = Math.floor(rate * 0.018)
  for (let channel = 0; channel < 2; channel++) {
    const data = impulse.getChannelData(channel)
    let low = 0
    for (let i = preDelay; i < length; i++) {
      const t = (i - preDelay) / (length - preDelay)
      // One-pole lowpass on the noise keeps the tail warm, not hissy.
      low += 0.35 * (random() * 2 - 1 - low)
      data[i] = low * (1 - t) ** 2.6 * 0.9
    }
  }
  return impulse
}

/** The master chain: buses -> tremolo / reverb -> compressor -> out. */
export function createGraph(
  ctx: BaseAudioContext,
  destination: AudioNode
): SynthBuses {
  const master = ctx.createGain()
  master.gain.value = 0.82
  const compressor = ctx.createDynamicsCompressor()
  compressor.threshold.value = -14
  compressor.ratio.value = 3
  compressor.attack.value = 0.01
  compressor.release.value = 0.25
  master.connect(compressor).connect(destination)

  // Motor tremolo: the vibraphone's slow, round amplitude wobble.
  const tremolo = ctx.createGain()
  tremolo.gain.value = 0.8
  const lfo = ctx.createOscillator()
  lfo.frequency.value = 5.2
  const depth = ctx.createGain()
  depth.gain.value = 0.2
  lfo.connect(depth).connect(tremolo.gain)
  lfo.start()
  tremolo.connect(master)

  const reverb = ctx.createConvolver()
  reverb.buffer = createImpulse(ctx)
  const wet = ctx.createGain()
  wet.gain.value = 0.42
  reverb.connect(wet).connect(master)

  const send = ctx.createGain()
  send.connect(reverb)
  tremolo.connect(send)

  const bed = ctx.createGain()
  bed.connect(master)
  const bedSend = ctx.createGain()
  bedSend.gain.value = 0.7
  bed.connect(bedSend).connect(send)

  return { vibe: tremolo, bed, send }
}

const PARTIALS = [
  { ratio: 1, gain: 1, decay: 1 },
  { ratio: 3.98, gain: 0.2, decay: 0.32 },
  { ratio: 9.85, gain: 0.05, decay: 0.12 },
]

type Stoppable = { stop: (when?: number) => void }

function vibe(
  ctx: BaseAudioContext,
  out: AudioNode,
  note: ScoreNote,
  at: number,
  nodes: Stoppable[]
) {
  const base = midiToHz(note.midi)
  // Higher bars ring shorter, as on the instrument.
  const ring = note.duration * (1.15 - Math.min(0.5, (note.midi - 53) / 72))
  for (const partial of PARTIALS) {
    const frequency = base * partial.ratio
    if (frequency > ctx.sampleRate / 2.2) continue
    const osc = ctx.createOscillator()
    osc.type = "sine"
    osc.frequency.value = frequency
    const env = ctx.createGain()
    const peak = 0.16 * note.velocity * partial.gain
    const decay = Math.max(0.08, ring * partial.decay)
    env.gain.setValueAtTime(0, at)
    env.gain.linearRampToValueAtTime(peak, at + 0.012)
    env.gain.exponentialRampToValueAtTime(0.0001, at + 0.012 + decay)
    osc.connect(env).connect(out)
    osc.start(at)
    osc.stop(at + 0.05 + decay)
    nodes.push(osc)
  }
}

function pad(
  ctx: BaseAudioContext,
  out: AudioNode,
  note: ScoreNote,
  at: number,
  nodes: Stoppable[]
) {
  const filter = ctx.createBiquadFilter()
  filter.type = "lowpass"
  filter.frequency.value = 950
  filter.Q.value = 0.4
  const env = ctx.createGain()
  const level = 0.035 * note.velocity
  const release = 0.9
  env.gain.setValueAtTime(0, at)
  env.gain.linearRampToValueAtTime(level, at + 0.55)
  env.gain.setValueAtTime(level, at + Math.max(0.6, note.duration - 0.2))
  env.gain.linearRampToValueAtTime(0, at + note.duration + release)
  filter.connect(env).connect(out)
  for (const detune of [-7, 6]) {
    const osc = ctx.createOscillator()
    osc.type = "triangle"
    osc.frequency.value = midiToHz(note.midi)
    osc.detune.value = detune
    osc.connect(filter)
    osc.start(at)
    osc.stop(at + note.duration + release + 0.05)
    nodes.push(osc)
  }
}

function bass(
  ctx: BaseAudioContext,
  out: AudioNode,
  note: ScoreNote,
  at: number,
  nodes: Stoppable[]
) {
  const osc = ctx.createOscillator()
  osc.type = "sine"
  osc.frequency.value = midiToHz(note.midi)
  const env = ctx.createGain()
  const level = 0.2 * note.velocity
  env.gain.setValueAtTime(0, at)
  env.gain.linearRampToValueAtTime(level, at + 0.04)
  env.gain.exponentialRampToValueAtTime(0.0001, at + note.duration)
  osc.connect(env).connect(out)
  osc.start(at)
  osc.stop(at + note.duration + 0.05)
  nodes.push(osc)
}

/**
 * Schedule the score on a context. `at` is the context time of position
 * `from` (seconds into the progression); notes that start earlier are
 * skipped. Returns every source so a caller can silence them.
 */
export function scheduleScore(
  ctx: BaseAudioContext,
  buses: SynthBuses,
  notes: ScoreNote[],
  at: number,
  from = 0
): Stoppable[] {
  const nodes: Stoppable[] = []
  for (const note of notes) {
    if (note.start < from - 0.001) continue
    const when = at + (note.start - from)
    if (note.voice === "vibe") vibe(ctx, buses.vibe, note, when, nodes)
    else if (note.voice === "pad") pad(ctx, buses.bed, note, when, nodes)
    else bass(ctx, buses.bed, note, when, nodes)
  }
  return nodes
}

/** Seconds of reverb and ring after the last bar in an export. */
export const EXPORT_TAIL_SECONDS = 3.5
