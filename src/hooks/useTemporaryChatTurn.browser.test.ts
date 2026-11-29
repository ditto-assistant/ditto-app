import { createRoot } from "solid-js"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import type { prompt } from "@/api/LLM"

type PromptOptions = Parameters<typeof prompt>[0]
type ToolProgressArg = Parameters<
  NonNullable<PromptOptions["onToolCallProgress"]>
>[0]

const promptMock = vi.fn<(opts: PromptOptions) => Promise<void>>(async () => {})
const autoOpenBrowserMock = vi.fn()
const rearmBrowserAutoOpenMock = vi.fn()

vi.mock("@/api/LLM", () => ({
  prompt: (opts: PromptOptions) => promptMock(opts),
  cancelPrompt: vi.fn(async () => {}),
}))
vi.mock("@/api/temporaryUploads", () => ({
  uploadTemporaryChatAttachment: vi.fn(),
  deleteTemporaryUploads: vi.fn(async () => ({ deleted: 0, pending: 0 })),
}))
vi.mock("@/hooks/useAuth", () => ({
  useAuth: () => ({ user: () => ({ uid: "user-1" }) }),
}))
vi.mock("@/hooks/useActiveGraph", () => ({
  useActiveGraphKgID: () => () => "",
}))
vi.mock("@/hooks/useHomeScreen", () => ({
  autoOpenBrowser: (...args: unknown[]) => autoOpenBrowserMock(...args),
  rearmBrowserAutoOpen: () => rearmBrowserAutoOpenMock(),
}))

const { useTemporaryChatTurn } = await import("./useTemporaryChatTurn")
const {
  activeTemporaryChatID,
  findTemporaryChat,
  hydrateTemporaryChats,
  resetTemporaryChatsForTests,
} = await import("@/lib/temporaryChats")

const desktopSession = {
  id: "ditto-c-temp123",
  viewUrl: "/api/v5/browser/sessions/ditto-c-temp123/view/?ticket=tok1",
  mode: "desktop" as const,
  page: { title: "Example Domain", url: "https://example.com" },
}

const progressEvent = {
  type: "browser_session",
  session: desktopSession,
} as unknown as ToolProgressArg

function mountTurn() {
  let dispose!: () => void
  const turn = createRoot((d) => {
    dispose = d
    return useTemporaryChatTurn()
  })
  return { turn, dispose }
}

describe("useTemporaryChatTurn live desktop takeover (FB-112)", () => {
  beforeEach(() => {
    localStorage.clear()
    resetTemporaryChatsForTests()
    hydrateTemporaryChats("user-1")
    promptMock.mockReset()
    autoOpenBrowserMock.mockReset()
    rearmBrowserAutoOpenMock.mockReset()
  })
  afterEach(() => resetTemporaryChatsForTests())

  it("rearms auto-open and opens live desktop viewer on mid-script browser_session progress and run_code result", async () => {
    promptMock.mockImplementation(async (opts) => {
      opts.onToolCalls?.([{ id: "call-1", name: "run_code", args: "{}" }])
      opts.onToolCallProgress?.(progressEvent)
      opts.onToolResult?.({
        id: "call-1",
        output: JSON.stringify({
          browser: desktopSession,
          return: { ok: true },
        }),
      })
    })

    const { turn, dispose } = mountTurn()
    try {
      await turn.send("Open example.com for live takeover")
    } finally {
      dispose()
    }

    expect(rearmBrowserAutoOpenMock).toHaveBeenCalledTimes(1)
    expect(autoOpenBrowserMock).toHaveBeenCalledTimes(2)
    expect(autoOpenBrowserMock).toHaveBeenNthCalledWith(1, desktopSession)
    expect(autoOpenBrowserMock).toHaveBeenNthCalledWith(2, desktopSession)

    const chat = findTemporaryChat(activeTemporaryChatID()!)!
    expect(chat.messages).toHaveLength(1)
    const toolResult = chat.messages[0]!.output.find(
      (part) => part.type === "tool_result"
    )
    expect(toolResult?.toolCallResponse?.output).toContain("ditto-c-temp123")
  })

  it("ignores late browser_session progress and tool results after the turn is cancelled", async () => {
    let capturedOpts!: PromptOptions
    let finishPrompt!: () => void
    promptMock.mockImplementation(
      (opts) =>
        new Promise<void>((resolve) => {
          capturedOpts = opts
          finishPrompt = resolve
        })
    )

    const { turn, dispose } = mountTurn()
    try {
      const sending = turn.send("Open example.com")
      await Promise.resolve()
      turn.cancel()

      capturedOpts.onToolCallProgress?.(progressEvent)
      capturedOpts.onToolResult?.({
        id: "call-1",
        output: JSON.stringify({ browser: desktopSession }),
      })

      finishPrompt()
      await sending
    } finally {
      dispose()
    }

    expect(autoOpenBrowserMock).not.toHaveBeenCalled()
  })
})
