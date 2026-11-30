/**
 * HeyDitto wake word feature frontend: per-window loudness normalisation and
 * a log mel filterbank. A 1:1 port of `pipeline/frontend.py` in the
 * ditto_activation repo (itself bit-compatible with
 * `python_speech_features.logfbank(sig, 16000, nfilt=32)`). The parity test
 * checks this file against features exported by that pipeline, so change both
 * together.
 */

export interface WakeWordFrontendConfig {
  sampleRate: number
  windowSamples: number
  frameLength: number
  frameStep: number
  nfft: number
  nfilt: number
  preemphasis: number
  targetRms: number
  maxGain: number
}

/** numpy float64 machine epsilon: the floor psf substitutes for empty bins. */
const EPS = 2.220446049250313e-16

export function frameCount(config: WakeWordFrontendConfig): number {
  return (
    1 +
    Math.ceil((config.windowSamples - config.frameLength) / config.frameStep)
  )
}

const hz2mel = (hz: number): number => 2595 * Math.log10(1 + hz / 700)
const mel2hz = (mel: number): number => 700 * (10 ** (mel / 2595) - 1)

/** (nfilt x nfft/2+1) triangular filters, flattened row-major. */
export function melFilterbank(config: WakeWordFrontendConfig): Float64Array {
  const { nfilt, nfft, sampleRate } = config
  const bins = nfft / 2 + 1
  const low = hz2mel(0)
  const high = hz2mel(sampleRate / 2)
  const points = Array.from(
    { length: nfilt + 2 },
    (_, i) => low + ((high - low) * i) / (nfilt + 1)
  ).map((mel) => Math.floor(((nfft + 1) * mel2hz(mel)) / sampleRate))
  const fb = new Float64Array(nfilt * bins)
  for (let j = 0; j < nfilt; j++) {
    const [a, b, c] = [points[j], points[j + 1], points[j + 2]]
    for (let i = a; i < b; i++) fb[j * bins + i] = (i - a) / (b - a)
    for (let i = b; i < c; i++) fb[j * bins + i] = (c - i) / (c - b)
  }
  return fb
}

/** In-place iterative radix-2 complex FFT. `n` must be a power of two. */
function fft(
  re: Float64Array,
  im: Float64Array,
  cos: Float64Array,
  sin: Float64Array
): void {
  const n = re.length
  for (let i = 1, j = 0; i < n; i++) {
    let bit = n >> 1
    for (; j & bit; bit >>= 1) j ^= bit
    j ^= bit
    if (i < j) {
      ;[re[i], re[j]] = [re[j], re[i]]
      ;[im[i], im[j]] = [im[j], im[i]]
    }
  }
  for (let size = 2; size <= n; size <<= 1) {
    const half = size >> 1
    const step = n / size
    for (let start = 0; start < n; start += size) {
      for (let k = 0; k < half; k++) {
        const wr = cos[k * step]
        const wi = -sin[k * step]
        const a = start + k
        const b = a + half
        const tr = re[b] * wr - im[b] * wi
        const ti = re[b] * wi + im[b] * wr
        re[b] = re[a] - tr
        im[b] = im[a] - ti
        re[a] += tr
        im[a] += ti
      }
    }
  }
}

export interface WakeWordFrontend {
  readonly frames: number
  /**
   * Window of `windowSamples` floats -> Float32Array(frames * nfilt).
   *
   * Pass `position`, the absolute index of `window[0]` in a continuous
   * stream, to reuse frames from earlier windows: a 100 ms hop moves the
   * window by 10 frames, so only those (plus the two edge frames) are
   * recomputed. Loudness normalisation is a per-window gain, which is a
   * constant `2 * log(gain)` offset in the log domain, so cached frames hold
   * unnormalised energies and the gain is applied on the way out. Omit
   * `position` for an independent window (the parity fixtures).
   */
  features(
    window: Float32Array,
    out?: Float32Array,
    position?: number
  ): Float32Array
}

export function createWakeWordFrontend(
  config: WakeWordFrontendConfig
): WakeWordFrontend {
  const frames = frameCount(config)
  const { nfft, nfilt, frameLength, frameStep, windowSamples } = config
  const bins = nfft / 2 + 1
  const fb = melFilterbank(config)
  const cos = new Float64Array(nfft / 2)
  const sin = new Float64Array(nfft / 2)
  for (let k = 0; k < nfft / 2; k++) {
    cos[k] = Math.cos((2 * Math.PI * k) / nfft)
    sin[k] = Math.sin((2 * Math.PI * k) / nfft)
  }
  const padded = new Float64Array((frames - 1) * frameStep + frameLength)
  const re = new Float64Array(nfft)
  const im = new Float64Array(nfft)
  const power = new Float64Array(bins)
  // Unnormalised filterbank energies by absolute frame number, slot =
  // frame % frames. Only frames that lie wholly inside a window and do not
  // start at its first sample are cached: the first frame's pre-emphasis has
  // no predecessor and the last frame runs into zero padding, so both depend
  // on where the window sits.
  const cache = new Float64Array(frames * nfilt)
  const cachedFrame = new Float64Array(frames).fill(-1)
  const lastInterior = Math.floor((windowSamples - frameLength) / frameStep)

  /** Filterbank energies of the frame at `offset` in `padded`, into `dest`. */
  const energies = (offset: number, dest: Float64Array, at: number): void => {
    re.fill(0)
    im.fill(0)
    for (let i = 0; i < frameLength; i++) re[i] = padded[offset + i]
    fft(re, im, cos, sin)
    for (let k = 0; k < bins; k++) {
      power[k] = (re[k] * re[k] + im[k] * im[k]) / nfft
    }
    for (let j = 0; j < nfilt; j++) {
      let sum = 0
      const row = j * bins
      for (let k = 0; k < bins; k++) sum += power[k] * fb[row + k]
      dest[at + j] = sum
    }
  }
  const scratch = new Float64Array(nfilt)

  return {
    frames,
    features(window, out = new Float32Array(frames * nfilt), position) {
      const n = Math.min(window.length, windowSamples)
      let energy = 0
      for (let i = 0; i < n; i++) energy += window[i] * window[i]
      const rms = Math.sqrt(energy / windowSamples)
      const gain = Math.min(
        config.targetRms / Math.max(rms, 1e-12),
        config.maxGain
      )
      // Pre-emphasise the raw signal; samples past the window stay zero. The
      // gain is linear, so it scales every frame's power by gain^2.
      padded.fill(0)
      let previous = 0
      for (let i = 0; i < windowSamples; i++) {
        const sample = i < n ? window[i] : 0
        padded[i] = i === 0 ? sample : sample - config.preemphasis * previous
        previous = sample
      }
      const offset = 2 * Math.log(gain)
      const streaming =
        position !== undefined &&
        n === windowSamples &&
        Number.isInteger(position / frameStep)
      const firstFrame = streaming ? position / frameStep : 0
      for (let f = 0; f < frames; f++) {
        let source = scratch
        let at = 0
        if (streaming && f > 0 && f <= lastInterior) {
          const absolute = firstFrame + f
          const slot = absolute % frames
          at = slot * nfilt
          source = cache
          if (cachedFrame[slot] !== absolute) {
            energies(f * frameStep, cache, at)
            cachedFrame[slot] = absolute
          }
        } else {
          energies(f * frameStep, scratch, 0)
        }
        for (let j = 0; j < nfilt; j++) {
          const sum = source[at + j]
          out[f * nfilt + j] =
            sum === 0 ? Math.log(EPS) : Math.log(sum) + offset
        }
      }
      return out
    },
  }
}
