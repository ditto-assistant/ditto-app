import { createRoot } from "solid-js"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import type { PromptV2Content } from "@/api/LLM"

const promptMock = vi.fn<(opts: { input: PromptV2Content[] }) => Promise<void>>(
  async () => {}
)
const uploadImageMock = vi.fn()

vi.mock("@/api/LLM", () => ({
  prompt: (opts: { input: PromptV2Content[] }) => promptMock(opts),
  cancelPrompt: vi.fn(async () => {}),
}))
vi.mock("@/api/userContent", () => ({
  uploadImage: (...args: unknown[]) => uploadImageMock(...args),
}))
vi.mock("@/hooks/useAuth", () => ({
  useAuth: () => ({ user: () => ({ uid: "user-1" }) }),
}))
vi.mock("@/hooks/useActiveGraph", () => ({
  useActiveGraphKgID: () => () => "",
}))

const { useTemporaryChatTurn } = await import("./useTemporaryChatTurn")
const { v2TemporaryChatImageRestore } =
  await import("@/components/v2/v2TemporaryChatComposer")
const {
  activeTemporaryChatID,
  findTemporaryChat,
  resetTemporaryChatsForTests,
} = await import("@/lib/temporaryChats")

function runTurn(text: string, images: Array<File | string>): Promise<void> {
  return createRoot(async (dispose) => {
    try {
      await useTemporaryChatTurn().send(text, images)
    } finally {
      dispose()
    }
  })
}

const lastMessage = () => {
  const id = activeTemporaryChatID()
  const chat = id ? findTemporaryChat(id) : undefined
  return chat?.messages.at(-1)
}

describe("useTemporaryChatTurn images", () => {
  beforeEach(() => {
    resetTemporaryChatsForTests()
    promptMock.mockClear()
    uploadImageMock.mockReset()
  })
  afterEach(() => resetTemporaryChatsForTests())

  // DITTO-834: images picked in the composer were silently dropped from a
  // Temporary Chat turn; only the text reached the model.
  it("sends selected images with the text, uploaded as temporary uploads", async () => {
    uploadImageMock.mockResolvedValueOnce("https://content/user-1/a.png")
    uploadImageMock.mockResolvedValueOnce("https://content/user-1/b.png")
    const picked = new File(["x"], "a.png", { type: "image/png" })

    await runTurn("what is this?", [picked, "data:image/png;base64,AAAA"])

    expect(uploadImageMock).toHaveBeenCalledTimes(2)
    const [, options] = uploadImageMock.mock.calls[0]!
    const chat = findTemporaryChat(activeTemporaryChatID()!)!
    expect(options).toEqual({
      temporary: { kind: "temporary_chat", expiresAt: chat.expiresAt },
      signal: expect.any(AbortSignal),
    })
    expect(promptMock).toHaveBeenCalledTimes(1)
    const input = promptMock.mock.calls[0]![0].input
    // The message stays the first text part (the backend embeds it).
    expect(input[0]).toEqual({ type: "text", content: "what is this?" })
    expect(input.filter((part) => part.type === "image")).toEqual([
      { type: "image", content: "https://content/user-1/a.png" },
      { type: "image", content: "https://content/user-1/b.png" },
    ])
    expect(lastMessage()?.input.filter((p) => p.type === "image")).toHaveLength(
      2
    )
  })

  it("sends images without text using the attachment wording", async () => {
    uploadImageMock.mockResolvedValueOnce("https://content/user-1/a.png")

    await runTurn("   ", [new File(["x"], "a.png", { type: "image/png" })])

    const input = promptMock.mock.calls[0]![0].input
    expect(input[0]?.type).toBe("text")
    expect(input[0]?.content).toBeTruthy()
    expect(input[1]).toEqual({
      type: "image",
      content: "https://content/user-1/a.png",
    })
  })

  it("does not send a turn without its images when an upload fails", async () => {
    uploadImageMock.mockResolvedValueOnce(new Error("HTTP 500"))

    await runTurn("look", [new File(["x"], "a.png", { type: "image/png" })])

    expect(promptMock).not.toHaveBeenCalled()
    const message = lastMessage()
    expect(message?.status).toBe("error")
    expect(message?.error).toContain("couldn't be uploaded")
    // The raw failure never reaches the screen.
    expect(message?.error).not.toContain("HTTP 500")
  })

  it("hands the images back to the composer when an upload fails", async () => {
    const picked = new File(["x"], "a.png", { type: "image/png" })
    uploadImageMock.mockRejectedValueOnce(new Error("network"))
    const before = v2TemporaryChatImageRestore().seq

    await runTurn("look", [picked])

    expect(v2TemporaryChatImageRestore().seq).toBe(before + 1)
    expect(v2TemporaryChatImageRestore().images).toEqual([picked])
    expect(promptMock).not.toHaveBeenCalled()
  })

  it("aborts in-flight uploads when the turn is stopped", async () => {
    let signal: AbortSignal | undefined
    uploadImageMock.mockImplementationOnce(
      (_image: unknown, options: { signal: AbortSignal }) => {
        signal = options.signal
        return new Promise(() => {})
      }
    )

    await createRoot(async (dispose) => {
      const turn = useTemporaryChatTurn()
      void turn.send("look", [new File(["x"], "a.png", { type: "image/png" })])
      await Promise.resolve()
      turn.cancel()
      expect(signal?.aborted).toBe(true)
      dispose()
    })
    expect(promptMock).not.toHaveBeenCalled()
  })

  it("keeps text-only turns unchanged", async () => {
    await runTurn("hello", [])

    expect(uploadImageMock).not.toHaveBeenCalled()
    expect(promptMock.mock.calls[0]![0].input).toEqual([
      { type: "text", content: "hello" },
    ])
  })
})
