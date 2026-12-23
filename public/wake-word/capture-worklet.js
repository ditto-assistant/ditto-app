// HeyDitto wake word capture: mono mic audio -> 16 kHz Float32 chunks.
// Runs in an AudioWorkletGlobalScope (`sampleRate` is the context rate). When
// the context already runs at 16 kHz this only re-chunks; otherwise it
// box-filters and linearly resamples, which is plenty for 32 mel bands < 8 kHz.
class WakeWordCapture extends AudioWorkletProcessor {
  constructor(options) {
    super()
    const opts = (options && options.processorOptions) || {}
    this.targetRate = opts.targetRate || 16000
    this.chunk = opts.chunkSamples || 1600
    this.ratio = sampleRate / this.targetRate
    this.out = new Float32Array(this.chunk)
    this.filled = 0
    this.pos = 0 // fractional read position into `carry`
    this.carry = new Float32Array(0)
  }

  emit(value) {
    this.out[this.filled++] = value
    if (this.filled === this.chunk) {
      this.port.postMessage(this.out, [this.out.buffer])
      this.out = new Float32Array(this.chunk)
      this.filled = 0
    }
  }

  process(inputs) {
    const input = inputs[0]
    if (!input || input.length === 0) return true
    const frames = input[0].length
    const mono = new Float32Array(frames)
    for (let c = 0; c < input.length; c++) {
      const ch = input[c]
      for (let i = 0; i < frames; i++) mono[i] += ch[i] / input.length
    }
    if (this.ratio === 1) {
      for (let i = 0; i < frames; i++) this.emit(mono[i])
      return true
    }
    const data = new Float32Array(this.carry.length + frames)
    data.set(this.carry)
    data.set(mono, this.carry.length)
    // Average at least every input sample a 16 kHz output sample covers
    // (2 at 22.05 kHz, 3 at 44.1/48 kHz) so content above 8 kHz is damped.
    const span = Math.max(1, Math.ceil(this.ratio))
    while (this.pos + span < data.length) {
      const i = Math.floor(this.pos)
      let acc = 0
      for (let k = 0; k < span; k++) acc += data[i + k]
      const frac = this.pos - i
      const next = (acc - data[i] + data[i + span]) / span
      this.emit((acc / span) * (1 - frac) + next * frac)
      this.pos += this.ratio
    }
    const keep = Math.floor(this.pos)
    this.carry = data.slice(keep)
    this.pos -= keep
    return true
  }
}

registerProcessor("heyditto-wake-word-capture", WakeWordCapture)
