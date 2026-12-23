import { describe, expect, it } from "vitest"
import {
  computeRmsLevel,
  DICTATION_SAMPLE_RATE,
  encodePcm16ChunksToWavFile,
  float32ToInt16Pcm,
  int16ToBase64,
  resampleFloat32,
} from "./pcmAudio"

describe("pcmAudio", () => {
  it("resamples 48 kHz audio down to 16 kHz and passes through matching rates", () => {
    const input48k = new Float32Array(480)
    for (let i = 0; i < input48k.length; i += 1) {
      input48k[i] = Math.sin((2 * Math.PI * i) / 48)
    }
    const resampled = resampleFloat32(input48k, 48000, DICTATION_SAMPLE_RATE)
    expect(resampled.length).toBe(160)

    const sameRate = new Float32Array([0.1, 0.2, 0.3])
    expect(resampleFloat32(sameRate, 16000, 16000)).toBe(sameRate)
  })

  it("attenuates out-of-band frequencies above output Nyquist when downsampling while preserving speech band", () => {
    // 1 kHz speech-band tone at 48 kHz should pass through cleanly
    const speech48k = new Float32Array(960)
    for (let i = 0; i < speech48k.length; i += 1) {
      speech48k[i] = Math.sin((2 * Math.PI * 1000 * i) / 48000)
    }
    const speech16k = resampleFloat32(speech48k, 48000, DICTATION_SAMPLE_RATE)
    expect(computeRmsLevel(speech16k.subarray(20, 300))).toBeGreaterThan(0.9)

    // 12 kHz and 16 kHz tones are above the 8 kHz Nyquist of 16 kHz PCM and
    // must be strongly attenuated by the windowed-sinc anti-aliasing filter
    // across the full chunk, including reflected chunk edges.
    const rawRms = (samples: Float32Array) => {
      let sum = 0
      for (let i = 0; i < samples.length; i += 1) {
        sum += samples[i]! * samples[i]!
      }
      return Math.sqrt(sum / samples.length)
    }

    for (const freq of [12000, 16000]) {
      const highFreq48k = new Float32Array(960)
      for (let i = 0; i < highFreq48k.length; i += 1) {
        highFreq48k[i] = Math.sin((2 * Math.PI * freq * i) / 48000)
      }
      const downsampled = resampleFloat32(
        highFreq48k,
        48000,
        DICTATION_SAMPLE_RATE
      )
      expect(rawRms(downsampled)).toBeLessThan(0.03)
      expect(rawRms(downsampled.subarray(0, 8))).toBeLessThan(0.15)
      expect(rawRms(downsampled.subarray(-8))).toBeLessThan(0.15)
    }
  })

  it("converts Float32 samples to clamped Int16 PCM and base64", () => {
    const pcm = float32ToInt16Pcm(new Float32Array([-1.5, -1, 0, 1, 1.5]))
    expect(Array.from(pcm)).toEqual([-32768, -32768, 0, 32767, 32767])

    const b64 = int16ToBase64(pcm)
    const decoded = atob(b64)
    expect(decoded.length).toBe(pcm.byteLength)
  })

  it("encodes Int16 PCM chunks into a valid 16 kHz mono WAV File", async () => {
    const chunk1 = new Int16Array([0, 1000, -1000])
    const chunk2 = new Int16Array([500, -500])
    const file = encodePcm16ChunksToWavFile(
      [chunk1, chunk2],
      16000,
      "test-dictation.wav"
    )

    expect(file.name).toBe("test-dictation.wav")
    expect(file.type).toBe("audio/wav")
    expect(file.size).toBe(44 + 5 * 2)

    const buffer = await file.arrayBuffer()
    const view = new DataView(buffer)
    const riff = String.fromCharCode(
      view.getUint8(0),
      view.getUint8(1),
      view.getUint8(2),
      view.getUint8(3)
    )
    const wave = String.fromCharCode(
      view.getUint8(8),
      view.getUint8(9),
      view.getUint8(10),
      view.getUint8(11)
    )
    expect(riff).toBe("RIFF")
    expect(wave).toBe("WAVE")
    expect(view.getUint16(20, true)).toBe(1) // PCM
    expect(view.getUint16(22, true)).toBe(1) // mono
    expect(view.getUint32(24, true)).toBe(16000) // sampleRate
    expect(view.getUint16(34, true)).toBe(16) // bitsPerSample
    expect(view.getUint32(40, true)).toBe(10) // 5 samples * 2 bytes
    expect(Array.from(new Int16Array(buffer, 44, 5))).toEqual([
      0, 1000, -1000, 500, -500,
    ])
  })

  it("computes normalized RMS levels", () => {
    expect(computeRmsLevel(new Float32Array([0, 0, 0]))).toBe(0)
    expect(computeRmsLevel(new Float32Array([1, -1, 1, -1]))).toBe(1)
    const quiet = computeRmsLevel(new Float32Array([0.05, -0.05]))
    expect(quiet).toBeGreaterThan(0)
    expect(quiet).toBeLessThan(1)
  })
})
