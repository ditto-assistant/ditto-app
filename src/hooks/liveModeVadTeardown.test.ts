import { createRequire } from "node:module"
import type { MicVAD } from "@ricky0123/vad-web"
import { afterEach, describe, expect, it, vi } from "vitest"

// Exercise the patched installed implementation, not the hook's MicVAD mock.
// Constructor injection avoids fetching an actual ONNX model or microphone.
const require = createRequire(import.meta.url)
const RealMicVAD = (
  require("@ricky0123/vad-web/dist/real-time-vad.js") as {
    MicVAD: typeof MicVAD
  }
).MicVAD

function fixture() {
  const track = { stop: vi.fn() }
  const stream = { getTracks: () => [track] }
  const source = { connect: vi.fn(), disconnect: vi.fn() }
  const processor = { connect: vi.fn(), disconnect: vi.fn() }
  const context = {
    sampleRate: 48000,
    destination: {},
    createScriptProcessor: vi.fn(() => processor),
    close: vi.fn(async () => {}),
  }
  const options = {
    getStream: vi.fn(async () => stream),
    pauseStream: vi.fn(async () => {
      track.stop()
    }),
    processorType: "ScriptProcessor",
    onSpeechEnd: vi.fn(),
  }
  const model = { release: vi.fn(async () => {}) }
  const frameProcessor = { resume: vi.fn(), pause: vi.fn() }
  const vad = Reflect.construct(RealMicVAD, [
    options,
    frameProcessor,
    model,
    512,
  ]) as MicVAD
  vi.stubGlobal(
    "AudioContext",
    vi.fn(function () {
      return context
    })
  )
  vi.stubGlobal(
    "MediaStreamAudioSourceNode",
    vi.fn(function () {
      return source
    })
  )
  return { vad, options, model, source, processor, context, track }
}

afterEach(() => vi.unstubAllGlobals())

describe("Live Mode VAD dependency teardown", () => {
  it("releases a loaded model canceled before microphone initialization, once", async () => {
    const { vad, model, options } = fixture()
    await vad.destroy()
    await vad.destroy()
    expect(model.release).toHaveBeenCalledOnce()
    expect(options.getStream).not.toHaveBeenCalled()
  })

  it("releases a model after microphone permission rejection", async () => {
    const { vad, model, options } = fixture()
    const denied = new DOMException("denied", "NotAllowedError")
    options.getStream.mockRejectedValueOnce(denied)
    await expect(vad.start()).rejects.toBe(denied)
    await vad.destroy()
    expect(model.release).toHaveBeenCalledOnce()
  })

  it("stops tracks and releases the model/context after partial node setup fails", async () => {
    const { vad, model, options, context, track } = fixture()
    context.createScriptProcessor.mockImplementationOnce(() => {
      throw new Error("processor unavailable")
    })
    await expect(vad.start()).rejects.toThrow("processor unavailable")
    await vad.destroy()
    expect(options.pauseStream).toHaveBeenCalledOnce()
    expect(track.stop).toHaveBeenCalledOnce()
    expect(model.release).toHaveBeenCalledOnce()
    expect(context.close).toHaveBeenCalledOnce()
  })

  it("leaves a caller-owned audio context open while releasing model and nodes", async () => {
    const { vad, model, options, context, source, processor } = fixture()
    Object.assign(options, { audioContext: context })
    await vad.start()
    await vad.destroy()
    expect(source.disconnect).toHaveBeenCalledOnce()
    expect(processor.disconnect).toHaveBeenCalledOnce()
    expect(model.release).toHaveBeenCalledOnce()
    expect(context.close).not.toHaveBeenCalled()
  })

  it("disconnects initialized nodes and releases the model/context even if stream pause fails", async () => {
    const { vad, model, options, context, source, processor } = fixture()
    await vad.start()
    options.pauseStream.mockRejectedValueOnce(new Error("pause failed"))
    await expect(vad.destroy()).rejects.toThrow("pause failed")
    expect(source.disconnect).toHaveBeenCalledOnce()
    expect(processor.disconnect).toHaveBeenCalledOnce()
    expect(model.release).toHaveBeenCalledOnce()
    expect(context.close).toHaveBeenCalledOnce()
  })
})
