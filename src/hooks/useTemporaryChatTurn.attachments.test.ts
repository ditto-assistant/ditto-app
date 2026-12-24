import { createRoot } from "solid-js"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import type { PromptV2Content } from "@/api/LLM"
import type { TemporaryChatAttachments } from "@/components/shell/temporaryChatComposer"

const promptMock = vi.fn<(opts: { input: PromptV2Content[] }) => Promise<void>>(
  async () => {}
)
const uploadMock = vi.fn()
const deleteMock = vi.fn(async (..._args: unknown[]) => ({
  deleted: 1,
  pending: 0,
}))

vi.mock("@/api/LLM", () => ({
  prompt: (opts: { input: PromptV2Content[] }) => promptMock(opts),
  cancelPrompt: vi.fn(async () => {}),
}))
vi.mock("@/api/temporaryUploads", () => ({
  uploadTemporaryChatAttachment: (...args: unknown[]) => uploadMock(...args),
  deleteTemporaryUploads: (...args: unknown[]) => deleteMock(...args),
}))
vi.mock("@/hooks/useAuth", () => ({
  useAuth: () => ({ user: () => ({ uid: "user-1" }) }),
}))
vi.mock("@/hooks/useActiveGraph", () => ({
  useActiveGraphKgID: () => () => "",
}))

const {
  useTemporaryChatTurn,
  ATTACHMENTS_ONLY_TEXT,
  temporaryChatTranscriptContext,
} = await import("./useTemporaryChatTurn")
const { temporaryChatAttachmentRestore } =
  await import("@/components/shell/temporaryChatComposer")
const {
  activeTemporaryChatID,
  findTemporaryChat,
  hydrateTemporaryChats,
  resetTemporaryChatsForTests,
} = await import("@/lib/temporaryChats")

const files = (
  partial: Partial<TemporaryChatAttachments>
): TemporaryChatAttachments => ({
  images: [],
  documents: [],
  audios: [],
  ...partial,
})

const png = () => new File(["png"], "zebra.png", { type: "image/png" })
const md = (name = "note.md") =>
  new File(["The secret fruit is kumquat."], name, { type: "text/markdown" })

/**
 * The hook lives in a root, but `send` runs outside it, as it does in the
 * app (from an effect callback): Solid refuses store writes inside an owned
 * scope.
 */
function mountTurn() {
  let dispose!: () => void
  const turn = createRoot((d) => {
    dispose = d
    return useTemporaryChatTurn()
  })
  return { turn, dispose }
}

async function runTurn(
  text: string,
  attachments?: TemporaryChatAttachments
): Promise<void> {
  const { turn, dispose } = mountTurn()
  try {
    await turn.send(text, attachments)
  } finally {
    dispose()
  }
}

const activeChat = () => findTemporaryChat(activeTemporaryChatID()!)!

/** Uploads resolve to a URL and key named after the file. */
function uploadsSucceed(): void {
  uploadMock.mockImplementation(
    async (item: File | string, _kind: string, contentType: string) => {
      const name = typeof item === "string" ? "camera.jpg" : item.name
      return {
        url: `https://content/user-1/attachments/temporary/${name}?sig`,
        storageKey: `user-1/attachments/temporary/${name}`,
        contentType: contentType || "image/png",
        originalFilename: name,
      }
    }
  )
}

describe("useTemporaryChatTurn attachments", () => {
  beforeEach(() => {
    localStorage.clear()
    resetTemporaryChatsForTests()
    hydrateTemporaryChats("user-1")
    promptMock.mockClear()
    uploadMock.mockReset()
    deleteMock.mockClear()
  })
  afterEach(() => resetTemporaryChatsForTests())

  // DITTO-834 + DITTO-2499: an image and a .md attached in a Temporary Chat
  // were never sent; the model answered "I don't see an attachment" on the
  // very first turn. They go up as temporary uploads and reach the model.
  it("sends an image and a Markdown file to the model on the first turn", async () => {
    uploadsSucceed()

    await runTurn(
      "What is the secret fruit?",
      files({ images: [png()], documents: [md()] })
    )

    expect(uploadMock).toHaveBeenCalledTimes(2)
    const chat = activeChat()
    const [, imageKind, , options] = uploadMock.mock.calls[0]!
    expect(imageKind).toBe("image")
    expect(options).toMatchObject({ expiresAt: chat.expiresAt })
    const [, docKind, docType] = uploadMock.mock.calls[1]!
    expect([docKind, docType]).toEqual(["file", "text/markdown"])

    expect(promptMock).toHaveBeenCalledTimes(1)
    const input = promptMock.mock.calls[0]![0].input
    // The message stays the first text part (the backend embeds it).
    expect(input[0]).toEqual({
      type: "text",
      content: "What is the secret fruit?",
    })
    expect(input).toContainEqual({
      type: "image",
      content: "https://content/user-1/attachments/temporary/zebra.png?sig",
      originalFilename: "zebra.png",
    })
    expect(input).toContainEqual({
      type: "text/markdown",
      content: "https://content/user-1/attachments/temporary/note.md?sig",
      originalFilename: "note.md",
    })
    // The sent bubble shows them, and the chat remembers what to delete.
    expect(chat.messages.at(-1)?.input.map((part) => part.type)).toEqual([
      "text",
      "image",
      "text/markdown",
    ])
    expect(chat.uploads).toEqual([
      "user-1/attachments/temporary/zebra.png",
      "user-1/attachments/temporary/note.md",
    ])
  })

  it("sends files without text using the attachment wording", async () => {
    uploadsSucceed()

    await runTurn("  ", files({ images: [png()] }))

    const input = promptMock.mock.calls[0]![0].input
    expect(input[0]).toEqual({ type: "text", content: ATTACHMENTS_ONLY_TEXT })
    expect(input[1]?.type).toBe("image")
  })

  it("names a files-only chat after its file, not the generic title", async () => {
    uploadsSucceed()

    await runTurn("", files({ documents: [md("plan.md")] }))
    expect(activeChat().title).toBe("plan.md")

    await runTurn("and what next?")
    expect(activeChat().title).toBe("plan.md")
  })

  // DITTO-2499: a saved chat keeps Markdown in its rebuilt history; a
  // temporary chat has none on the server, so it carries the file itself.
  it("carries an earlier Markdown file into a follow-up", async () => {
    uploadsSucceed()
    await runTurn("Read this", files({ documents: [md()] }))
    promptMock.mockClear()

    await runTurn("And what fruit was it again?")

    const input = promptMock.mock.calls[0]![0].input
    expect(input[0]).toEqual({
      type: "text",
      content: "And what fruit was it again?",
    })
    expect(input).toContainEqual({
      type: "text/markdown",
      content: "https://content/user-1/attachments/temporary/note.md?sig",
      originalFilename: "note.md",
    })
    const context = input.at(-1)!.content
    expect(context).toContain("User: Read this (attached: note.md)")
  })

  it.each([
    ["sample.vtt", "text/vtt"],
    ["sample.srt", "application/x-subrip"],
  ])("carries %s into a follow-up", async (name, type) => {
    uploadsSucceed()
    const file = new File(["Hello"], name, { type })
    await runTurn("Read this", files({ documents: [file] }))
    promptMock.mockClear()
    await runTurn("Repeat it")
    expect(promptMock.mock.calls[0]![0].input).toContainEqual({
      type,
      content: `https://content/user-1/attachments/temporary/${name}?sig`,
      originalFilename: name,
    })
  })

  it("does not send a turn without its files when an upload fails", async () => {
    uploadMock.mockResolvedValueOnce(new Error("HTTP 500"))
    const before = temporaryChatAttachmentRestore().seq
    const picked = files({ images: [png()] })

    await runTurn("look", picked)

    expect(promptMock).not.toHaveBeenCalled()
    const message = activeChat().messages.at(-1)
    expect(message?.status).toBe("error")
    expect(message?.error).toContain("couldn't be uploaded")
    // The raw failure never reaches the screen.
    expect(message?.error).not.toContain("HTTP 500")
    // The files go back to the composer, for this chat only.
    const restore = temporaryChatAttachmentRestore()
    expect(restore.seq).toBe(before + 1)
    expect(restore.chatID).toBe(activeTemporaryChatID())
    expect(restore.attachments).toBe(picked)
  })

  it("records the uploads that did finish when a sibling fails", async () => {
    uploadsSucceed()
    uploadMock.mockResolvedValueOnce(new Error("network"))

    await runTurn("look", files({ images: [png()], documents: [md()] }))

    expect(promptMock).not.toHaveBeenCalled()
    expect(activeChat().uploads).toEqual([
      "user-1/attachments/temporary/note.md",
    ])
  })

  it("aborts in-flight uploads when the turn is stopped", async () => {
    let signal: AbortSignal | undefined
    uploadMock.mockImplementationOnce(
      (
        _item: unknown,
        _kind: string,
        _type: string,
        options: { signal: AbortSignal }
      ) => {
        signal = options.signal
        return new Promise(() => {})
      }
    )

    const { turn, dispose } = mountTurn()
    void turn.send("look", files({ images: [png()] }))
    await Promise.resolve()
    turn.cancel()
    expect(signal?.aborted).toBe(true)
    dispose()
    expect(promptMock).not.toHaveBeenCalled()
  })

  // A text-only turn is on screen from Send; one with files must be too, or
  // Stop during the upload loses the words that were already sent.
  it("keeps the sent words when Stop interrupts the upload", async () => {
    uploadMock.mockImplementationOnce(() => new Promise(() => {}))
    const { turn, dispose } = mountTurn()
    void turn.send("look at this", files({ images: [png()] }))
    await Promise.resolve()

    turn.cancel()
    dispose()

    const messages = activeChat().messages
    expect(messages).toHaveLength(1)
    expect(messages[0]!.input).toEqual([
      { type: "text", content: "look at this" },
    ])
    expect(messages[0]!.status).toBe("done")
    expect(promptMock).not.toHaveBeenCalled()
  })

  // A file that finishes uploading after its turn was cancelled (its session
  // ended) is never sent and never swept by a session end: delete it now.
  it("deletes an upload that finished after its turn was cancelled", async () => {
    let finish!: (value: unknown) => void
    uploadMock.mockImplementationOnce(
      () => new Promise((resolve) => (finish = resolve))
    )
    const { turn, dispose } = mountTurn()
    const sent = turn.send("look", files({ images: [png()] }))
    await Promise.resolve()
    const chatID = activeTemporaryChatID()!

    turn.cancelChat(chatID)
    finish({
      url: "https://content/late.png?sig",
      storageKey: "user-1/attachments/temporary/late.png",
      contentType: "image/png",
      originalFilename: "late.png",
    })
    await sent
    await vi.waitFor(() =>
      expect(deleteMock).toHaveBeenCalledWith(
        ["user-1/attachments/temporary/late.png"],
        expect.anything()
      )
    )
    dispose()

    expect(promptMock).not.toHaveBeenCalled()
    expect(findTemporaryChat(chatID)!.uploads).toEqual([])
  })

  it("cancels only the turn of the chat whose session is ending", async () => {
    let signal: AbortSignal | undefined
    uploadMock.mockImplementationOnce(
      (
        _item: unknown,
        _kind: string,
        _type: string,
        options: { signal: AbortSignal }
      ) => {
        signal = options.signal
        return new Promise(() => {})
      }
    )
    const { turn, dispose } = mountTurn()
    void turn.send("look", files({ images: [png()] }))
    await Promise.resolve()

    turn.cancelChat("some-other-chat")
    expect(signal?.aborted).toBe(false)
    turn.cancelChat(activeTemporaryChatID()!)
    expect(signal?.aborted).toBe(true)
    dispose()
  })

  it("caps the attachment names a transcript turn carries", () => {
    const parts = Array.from({ length: 8 }, (_, index) => ({
      type: "text/markdown" as const,
      content: "https://content/x",
      originalFilename: `${"long-name-".repeat(20)}${index}.md`,
    }))
    const context = temporaryChatTranscriptContext([
      {
        id: "m",
        timestamp: 0,
        input: [{ type: "text", content: "read these" }, ...parts],
        output: [{ type: "text", content: "ok" }],
        status: "done",
      },
    ])!
    expect(context).toContain("and 3 more")
    expect(context).not.toContain("5.md")
    expect(context.length).toBeLessThan(600)
  })

  it("keeps text-only turns unchanged", async () => {
    await runTurn("hello")

    expect(uploadMock).not.toHaveBeenCalled()
    expect(promptMock.mock.calls[0]![0].input).toEqual([
      { type: "text", content: "hello" },
    ])
  })
})
