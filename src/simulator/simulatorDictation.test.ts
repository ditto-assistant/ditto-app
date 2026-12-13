import { afterEach, describe, expect, it, vi } from "vitest"
import {
  dictationWordsFromAlignment,
  heardText,
  pacedWords,
  resetSimulatorDictation,
  ScriptedDictationSocket,
  SIM_DICTATION_WS_URL,
  setSimulatorDictationScript,
  simulatorBatchTranscript,
  simulatorDictationScript,
  simulatorRealtimeToken,
} from "./simulatorDictation"

const LINE = "Make a page and send it."

function openSocket(words = pacedWords({ text: LINE, leadInMs: 100 })) {
  let now = 0
  const clock = () => now
  const socket = new ScriptedDictationSocket(
    SIM_DICTATION_WS_URL,
    { text: LINE, words },
    clock,
    0
  )
  const messages: Record<string, unknown>[] = []
  socket.onmessage = (event) =>
    messages.push(JSON.parse(String(event.data)) as Record<string, unknown>)
  const advance = async (ms: number) => {
    now += ms
    await vi.advanceTimersByTimeAsync(ms)
  }
  return { socket, messages, advance }
}

describe("simulated dictation", () => {
  afterEach(() => {
    vi.useRealTimers()
    resetSimulatorDictation()
  })

  it("stays off until a script is set", () => {
    expect(simulatorRealtimeToken()).toBeNull()
    expect(simulatorBatchTranscript()).toBeNull()
    setSimulatorDictationScript({ text: LINE })
    expect(simulatorRealtimeToken()).toMatchObject({
      wsUrl: SIM_DICTATION_WS_URL,
      commitStrategy: "vad",
    })
    expect(simulatorBatchTranscript()).toBe(LINE)
    // An omitted word list is paced from the text.
    expect(simulatorDictationScript()?.words?.map((w) => w.text)).toEqual(
      LINE.split(" ")
    )
  })

  it("times words from an ElevenLabs character alignment", () => {
    const text = "Hi there"
    const alignment = { text, start: [0, 0.1, 0.2, 0.25, 0.3, 0.4, 0.5, 0.6] }
    expect(dictationWordsFromAlignment(alignment, 500)).toEqual([
      { text: "Hi", atMs: 500 },
      { text: "there", atMs: 750 },
    ])
    expect(heardText({ text, words: [{ text: "Hi", atMs: 0 }] }, 10)).toBe("Hi")
  })

  it("reveals the line as it is spoken, then commits it once", async () => {
    vi.useFakeTimers()
    const { messages, advance } = openSocket()
    await advance(30)
    expect(messages[0]).toMatchObject({ message_type: "session_started" })

    await advance(500) // 100 ms lead-in, 380 ms per word
    expect(messages.at(-1)).toEqual({
      message_type: "partial_transcript",
      text: "Make a",
    })

    await advance(3_000)
    const committed = messages.filter(
      (m) => m.message_type === "committed_transcript"
    )
    expect(committed).toEqual([
      { message_type: "committed_transcript", text: LINE },
    ])
    const partials = messages
      .filter((m) => m.message_type === "partial_transcript")
      .map((m) => m.text)
    expect(partials.at(-1)).toBe(LINE)
  })

  it("commits what was heard when the client stops early", async () => {
    vi.useFakeTimers()
    const { socket, messages, advance } = openSocket()
    await advance(500)
    socket.send(JSON.stringify({ audio_base_64: "", commit: true }))
    expect(messages.at(-1)?.message_type).toBe("partial_transcript")
    await advance(60)
    expect(messages.at(-1)).toEqual({
      message_type: "committed_transcript",
      text: "Make a",
    })
    socket.close()
    await advance(5_000)
    expect(messages.at(-1)?.message_type).toBe("committed_transcript")
  })

  it("is an EventTarget, so WebSocket wrappers can subclass it", async () => {
    vi.useFakeTimers()
    const { socket, advance } = openSocket()
    const seen: string[] = []
    socket.addEventListener("message", (event) =>
      seen.push(JSON.parse((event as MessageEvent).data).message_type)
    )
    await advance(30)
    expect(seen).toEqual(["session_started"])
  })
})
