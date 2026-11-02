import { afterEach, describe, expect, it, vi } from "vitest"
import { encodeValidatedDocxFileInWorker } from "./docxImport"

class MockWorker {
  static instances: MockWorker[] = []
  onmessage: ((event: MessageEvent) => void) | null = null
  onerror: (() => void) | null = null
  posted: unknown
  terminated = false

  constructor() {
    MockWorker.instances.push(this)
  }
  postMessage(value: unknown) {
    this.posted = value
  }
  terminate() {
    this.terminated = true
  }
}

afterEach(() => {
  vi.unstubAllGlobals()
  MockWorker.instances = []
})

describe("encodeValidatedDocxFileInWorker", () => {
  it("hands the File to a worker and returns only validated base64", async () => {
    vi.stubGlobal("Worker", MockWorker)
    const file = new File(["PK"], "report.docx")
    const pending = encodeValidatedDocxFileInWorker(file)
    const worker = MockWorker.instances[0]
    expect(worker.posted).toEqual({ file })
    worker.onmessage?.({
      data: { ok: true, contentBase64: "UEsDBA==" },
    } as MessageEvent)
    await expect(pending).resolves.toBe("UEsDBA==")
    expect(worker.terminated).toBe(true)
  })

  it("terminates the worker when its caller aborts", async () => {
    vi.stubGlobal("Worker", MockWorker)
    const controller = new AbortController()
    const pending = encodeValidatedDocxFileInWorker(
      new File(["PK"], "report.docx"),
      controller.signal
    )
    const worker = MockWorker.instances[0]
    controller.abort()
    await expect(pending).rejects.toMatchObject({ name: "AbortError" })
    expect(worker.terminated).toBe(true)
  })
})
