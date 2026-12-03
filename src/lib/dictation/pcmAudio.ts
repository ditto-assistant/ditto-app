export const DICTATION_SAMPLE_RATE = 16000

/**
 * Linearly resamples mono Float32 PCM from inputSampleRate to targetSampleRate.
 */
export function resampleFloat32(
  input: Float32Array,
  inputSampleRate: number,
  targetSampleRate: number
): Float32Array {
  if (
    input.length === 0 ||
    inputSampleRate <= 0 ||
    targetSampleRate <= 0 ||
    inputSampleRate === targetSampleRate
  ) {
    return input
  }

  const ratio = inputSampleRate / targetSampleRate
  const outputLength = Math.max(1, Math.round(input.length / ratio))
  const output = new Float32Array(outputLength)

  for (let i = 0; i < outputLength; i += 1) {
    const start = Math.floor(i * ratio)
    const end = Math.min(
      input.length,
      Math.max(start + 1, Math.floor((i + 1) * ratio))
    )
    let sum = 0
    for (let j = start; j < end; j += 1) {
      sum += input[j]!
    }
    output[i] = sum / (end - start)
  }

  return output
}

export function float32ToInt16Pcm(input: Float32Array): Int16Array {
  const output = new Int16Array(input.length)
  for (let i = 0; i < input.length; i += 1) {
    const clamped = Math.max(-1, Math.min(1, input[i]!))
    output[i] =
      clamped < 0 ? Math.round(clamped * 0x8000) : Math.round(clamped * 0x7fff)
  }
  return output
}

export function int16ToBase64(pcm: Int16Array): string {
  const bytes = new Uint8Array(pcm.buffer, pcm.byteOffset, pcm.byteLength)
  const chunkSize = 0x8000
  let binary = ""
  for (let i = 0; i < bytes.byteLength; i += chunkSize) {
    const slice = bytes.subarray(i, Math.min(i + chunkSize, bytes.byteLength))
    binary += String.fromCharCode(...slice)
  }
  return btoa(binary)
}

export function computeRmsLevel(samples: Float32Array): number {
  if (samples.length === 0) return 0
  let sum = 0
  for (let i = 0; i < samples.length; i += 1) {
    const sample = samples[i]!
    sum += sample * sample
  }
  const rms = Math.sqrt(sum / samples.length)
  return Math.min(1, rms * 3.5)
}

function writeAscii(view: DataView, offset: number, text: string): void {
  for (let i = 0; i < text.length; i += 1) {
    view.setUint8(offset + i, text.charCodeAt(i))
  }
}

/**
 * Encodes mono 16-bit little-endian PCM chunks into a standard WAV File
 * accepted by the batch /transcribe endpoint (Whisper and Google STT V2).
 */
export function encodePcm16ChunksToWavFile(
  chunks: readonly Int16Array[],
  sampleRate = DICTATION_SAMPLE_RATE,
  filename = `voice-dictation-${Date.now()}.wav`
): File {
  let totalSamples = 0
  for (const chunk of chunks) {
    totalSamples += chunk.length
  }

  const dataByteLength = totalSamples * 2
  const buffer = new ArrayBuffer(44 + dataByteLength)
  const view = new DataView(buffer)

  writeAscii(view, 0, "RIFF")
  view.setUint32(4, 36 + dataByteLength, true)
  writeAscii(view, 8, "WAVE")
  writeAscii(view, 12, "fmt ")
  view.setUint32(16, 16, true) // PCM fmt chunk size
  view.setUint16(20, 1, true) // PCM linear quantization
  view.setUint16(22, 1, true) // Mono
  view.setUint32(24, sampleRate, true)
  view.setUint32(28, sampleRate * 2, true) // ByteRate = sampleRate * numChannels * bitsPerSample/8
  view.setUint16(32, 2, true) // BlockAlign = numChannels * bitsPerSample/8
  view.setUint16(34, 16, true) // BitsPerSample
  writeAscii(view, 36, "data")
  view.setUint32(40, dataByteLength, true)

  const pcmOut = new Int16Array(buffer, 44, totalSamples)
  let offset = 0
  for (const chunk of chunks) {
    pcmOut.set(chunk, offset)
    offset += chunk.length
  }

  return new File([buffer], filename, { type: "audio/wav" })
}
