import { afterEach, describe, expect, it, vi } from "vitest"
import {
  resetSimulatorLatencyCache,
  simulatorSlowPathMs,
} from "@/simulator/simulatorLatency"

function setSearch(search: string) {
  window.history.replaceState({}, "", `/${search}`)
  resetSimulatorLatencyCache()
}

afterEach(() => {
  window.sessionStorage.clear()
  setSearch("")
})

describe("simulatorSlowPathMs", () => {
  it("holds only paths containing a listed substring", () => {
    setSearch("?simSlow=/chat-sidebar:8000,/api/v5/features:200")
    expect(simulatorSlowPathMs("/api/v3/users/u/chat-sidebar?kg=")).toBe(8000)
    expect(simulatorSlowPathMs("/api/v5/features")).toBe(200)
    expect(simulatorSlowPathMs("/api/v5/companies")).toBe(0)
  })

  it("anchors a rule ending in $ to the end of the path, ignoring the query", () => {
    setSearch("?simSlow=/api/v2/users/u$:500")
    expect(simulatorSlowPathMs("/api/v2/users/u?x=1")).toBe(500)
    expect(simulatorSlowPathMs("/api/v2/users/u/conversations")).toBe(0)
  })

  it("keeps the rules across a reload through sessionStorage", () => {
    setSearch("?simSlow=/chat-sidebar:900")
    // The first lookup on the page reads the query and stores it.
    expect(simulatorSlowPathMs("/api/v3/users/u/chat-sidebar")).toBe(900)
    setSearch("")
    expect(simulatorSlowPathMs("/api/v3/users/u/chat-sidebar")).toBe(900)
  })

  it("ignores malformed rules", () => {
    setSearch("?simSlow=nocolon,:5,/x:-1,/y:abc")
    expect(simulatorSlowPathMs("/x")).toBe(0)
    expect(simulatorSlowPathMs("/y")).toBe(0)
  })
})

describe("benchmark JSON wire model", () => {
  it("counts long UTF-8 bodies with bounded scratch and no response clone", async () => {
    const {
      simulatorUTF8ByteLength,
      simulatorJSONResponse,
      simulatorResponseBodyBytes,
    } = await import("./simulatorLatency")
    for (const text of [
      "",
      "a".repeat(65535) + "🌱é\ud800",
      "café 🌱".repeat(30_000),
    ]) {
      expect(simulatorUTF8ByteLength(text)).toBe(
        new TextEncoder().encode(text).byteLength
      )
    }
    const body = { text: "café 🌱".repeat(30_000) }
    const clone = vi
      .spyOn(Response.prototype, "clone")
      .mockImplementation(() => {
        throw new Error("Body cloning is forbidden in byte instrumentation")
      })
    try {
      const response = simulatorJSONResponse(body)
      expect(simulatorResponseBodyBytes(response)).toBe(
        new TextEncoder().encode(JSON.stringify(body)).byteLength
      )
      expect(await response.json()).toEqual(body)
      expect(clone).not.toHaveBeenCalled()
    } finally {
      clone.mockRestore()
    }
  })
  it("measures UTF-8 logical bytes and performs a real JSON decode only when opted in", async () => {
    const { beginSimulatorRequest, encodeSimulatorBody, decodeSimulatorBody } =
      await import("./simulatorLatency")
    setSearch("?simWire=1&simBytesPerSecond=50000")
    const record = beginSimulatorRequest("/api/test", "GET")!
    const body = {
      text: "Synthetic café 🌱",
      timestamp: new Date("2026-11-13T16:00:00Z"),
    }
    const encoded = encodeSimulatorBody(record, body)!
    expect(record.bodyBytes).toBe(new TextEncoder().encode(encoded).length)
    expect(decodeSimulatorBody(record, encoded, body)).toEqual({
      text: body.text,
      timestamp: body.timestamp.toISOString(),
    })
    expect(record.jsonParseMs).toBeGreaterThanOrEqual(0)
    setSearch("")
    // The in-flight request keeps its original wire profile across navigation.
    expect(encodeSimulatorBody(record, body)).toBe(encoded)
    const uninstrumented = beginSimulatorRequest("/api/other", "GET")!
    expect(encodeSimulatorBody(uninstrumented, body)).toBeUndefined()
    expect(decodeSimulatorBody(uninstrumented, undefined, body)).toBe(body)
  })
})

describe("benchmark transport fidelity", () => {
  it("cancels delayed bodies when the real fetch signal aborts", async () => {
    const { beginSimulatorRequest, finishSimulatorRequest } =
      await import("./simulatorLatency")
    setSearch("?simWire=1&simLatency=10000")
    const record = beginSimulatorRequest("/api/test", "GET")!
    const controller = new AbortController()
    const answer = finishSimulatorRequest(record, controller.signal)
    setSearch("")
    controller.abort()
    await expect(answer).rejects.toMatchObject({ name: "AbortError" })
    expect(record.aborted).toBe(true)
    expect(record.end).toBeGreaterThanOrEqual(record.start)
  })
  it("waits the latency before the answer is built, then only its transfer", async () => {
    const {
      awaitSimulatorLatency,
      beginSimulatorRequest,
      encodeSimulatorBody,
      finishSimulatorRequest,
    } = await import("./simulatorLatency")
    vi.useFakeTimers()
    try {
      setSearch("?simWire=1&simLatency=1000&simBytesPerSecond=1000")
      const record = beginSimulatorRequest("/api/test", "GET")!
      let arrived = false
      const waiting = awaitSimulatorLatency(record).then(() => {
        arrived = true
      })
      await vi.advanceTimersByTimeAsync(999)
      expect(arrived).toBe(false)
      await vi.advanceTimersByTimeAsync(1)
      await waiting
      expect(arrived).toBe(true)
      // 1,000 bytes at 1,000 B/s: one second of transfer, and no second wait
      // for the latency already paid.
      encodeSimulatorBody(record, { text: "x".repeat(989) })
      expect(record.bodyBytes).toBe(1000)
      let finished = false
      const finishing = finishSimulatorRequest(record).then(() => {
        finished = true
      })
      await vi.advanceTimersByTimeAsync(999)
      expect(finished).toBe(false)
      await vi.advanceTimersByTimeAsync(1)
      await finishing
      expect(finished).toBe(true)
    } finally {
      vi.useRealTimers()
    }
  })
  it("leaves the latency to finishSimulatorRequest without the benchmark transport", async () => {
    const {
      awaitSimulatorLatency,
      beginSimulatorRequest,
      finishSimulatorRequest,
    } = await import("./simulatorLatency")
    vi.useFakeTimers()
    try {
      setSearch("?simLatency=1000")
      const record = beginSimulatorRequest("/api/test", "GET")!
      // Resolves without any timer: nothing waits before the answer.
      await awaitSimulatorLatency(record)
      let finished = false
      const finishing = finishSimulatorRequest(record).then(() => {
        finished = true
      })
      await vi.advanceTimersByTimeAsync(999)
      expect(finished).toBe(false)
      await vi.advanceTimersByTimeAsync(1)
      await finishing
      expect(finished).toBe(true)
    } finally {
      vi.useRealTimers()
    }
  })
  it("cancels a request still waiting for its latency", async () => {
    const { awaitSimulatorLatency, beginSimulatorRequest } =
      await import("./simulatorLatency")
    setSearch("?simWire=1&simLatency=10000")
    const record = beginSimulatorRequest("/api/test", "GET")!
    const controller = new AbortController()
    const waiting = awaitSimulatorLatency(record, controller.signal)
    controller.abort()
    await expect(waiting).rejects.toMatchObject({ name: "AbortError" })
    expect(record.aborted).toBe(true)
  })
  it("records native text-path JSON parsing against the original response", async () => {
    const {
      beginSimulatorRequest,
      associateSimulatorResponse,
      parseSimulatorResponseText,
    } = await import("./simulatorLatency")
    setSearch("?simWire=1")
    const record = beginSimulatorRequest("/api/test", "GET")!
    const response = new Response('{"items":[]}')
    associateSimulatorResponse(response, record)
    expect(parseSimulatorResponseText(response, await response.text())).toEqual(
      { items: [] }
    )
    expect(record.jsonParseMs).toBeGreaterThanOrEqual(0)
  })
})
