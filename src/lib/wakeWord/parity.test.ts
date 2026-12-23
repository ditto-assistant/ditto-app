/**
 * The TypeScript frontend + shipped ONNX model must reproduce the Python
 * pipeline that trained and exported them. The fixture is written by
 * `python -m pipeline.export --app-dir <ditto-app>` in ditto_activation.
 */
import { readFileSync } from "node:fs"
import { join } from "node:path"
import { describe, expect, it } from "vitest"
import { createWakeWordFrontend } from "./frontend"
import { WAKE_WORD_MODEL } from "./model"
import type { WakeWordModelMetadata } from "./runtime"

interface ParityFixture {
  model: string
  tolerance: { features: number; prob: number }
  cases: {
    name: string
    label: number
    pcm16: string
    features: string
    prob: number
  }[]
}

const root = join(__dirname, "..", "..", "..")
const fixture = JSON.parse(
  readFileSync(
    join(__dirname, "__fixtures__", `${WAKE_WORD_MODEL}.parity.json`),
    "utf8"
  )
) as ParityFixture
const metadata = JSON.parse(
  readFileSync(
    join(root, "public", "wake-word", `${WAKE_WORD_MODEL}.json`),
    "utf8"
  )
) as WakeWordModelMetadata

function decode<T extends Int16Array | Float32Array>(
  b64: string,
  Kind: { new (buffer: ArrayBuffer): T }
): T {
  const bytes = Buffer.from(b64, "base64")
  return new Kind(
    bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength)
  )
}

const toWaveform = (pcm: Int16Array): Float32Array =>
  Float32Array.from(pcm, (v) => v / 32768)

describe("wake word parity with the training pipeline", () => {
  const frontend = createWakeWordFrontend(metadata.frontend)

  it("fixture and shipped model are the same version", () => {
    expect(fixture.model).toBe(metadata.model)
    expect(frontend.frames * metadata.frontend.nfilt).toBe(
      metadata.input.shape.slice(1).reduce((a, b) => a * b, 1)
    )
  })

  for (const testCase of fixture.cases) {
    it(`features match Python for ${testCase.name}`, () => {
      const expected = decode(testCase.features, Float32Array)
      const actual = frontend.features(
        toWaveform(decode(testCase.pcm16, Int16Array))
      )
      let maxDiff = 0
      for (let i = 0; i < expected.length; i++) {
        maxDiff = Math.max(maxDiff, Math.abs(expected[i] - actual[i]))
      }
      expect(maxDiff).toBeLessThan(fixture.tolerance.features)
    })
  }

  it("onnxruntime-web scores match Python", async () => {
    const ort = await import("onnxruntime-web/wasm")
    ort.env.wasm.numThreads = 1
    const model = readFileSync(join(root, "public", "wake-word", metadata.file))
    const session = await ort.InferenceSession.create(new Uint8Array(model))
    for (const testCase of fixture.cases) {
      const features = frontend.features(
        toWaveform(decode(testCase.pcm16, Int16Array))
      )
      const result = await session.run({
        [metadata.input.name]: new ort.Tensor("float32", features, [
          1,
          frontend.frames,
          metadata.frontend.nfilt,
          1,
        ]),
      })
      const prob = (result[metadata.output.name].data as Float32Array)[0]
      expect(Math.abs(prob - testCase.prob)).toBeLessThan(
        fixture.tolerance.prob
      )
    }
  })
})
