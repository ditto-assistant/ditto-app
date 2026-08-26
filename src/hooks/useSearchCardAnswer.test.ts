import { createRoot } from "solid-js"
import { afterEach, describe, expect, it, vi } from "vitest"

const mocks = vi.hoisted(() => ({
  calls: [] as Array<Record<string, unknown>>,
  createThread: vi.fn(),
  prompt: vi.fn(async (opts: Record<string, unknown>) => {
    mocks.calls.push(opts)
    return ""
  }),
}))

vi.mock("@/api/LLM", () => ({ prompt: mocks.prompt }))
vi.mock("@/hooks/useAuth", () => ({
  useAuth: () => ({ user: () => ({ uid: "u1" }) }),
}))
vi.mock("@/hooks/useActiveGraph", () => ({
  useActiveGraphKgID: () => () => "",
}))
// If the hook ever reaches for threads again, this fails loudly rather than
// silently creating one.
vi.mock("@/hooks/useThreads", () => ({
  useThreads: () => {
    throw new Error("Search must not touch threads")
  },
}))

const { useSearchCardAnswer } = await import("./useSearchCardAnswer")

afterEach(() => {
  mocks.calls.length = 0
  vi.clearAllMocks()
})

describe("useSearchCardAnswer is sessionless", () => {
  // The reported bug: every search left a "Search" thread behind. Search turns
  // are meant to produce a card and nothing else.
  it("never creates a thread", async () => {
    await createRoot(async (dispose) => {
      const answer = useSearchCardAnswer()
      await answer.ask("first")
      await answer.ask("second")
      dispose()
    })
    expect(mocks.createThread).not.toHaveBeenCalled()
    expect(mocks.calls).toHaveLength(2)
  })

  // The backend keys its skip-persistence path off this surface context, so
  // sending it is what makes the turn ephemeral rather than merely untargeted.
  it("sends no session and tags the turn as a Search card", async () => {
    await createRoot(async (dispose) => {
      const answer = useSearchCardAnswer()
      await answer.ask("hello")
      dispose()
    })
    expect(mocks.calls[0].sessionId).toBeNull()
    expect(mocks.calls[0].surfaceContext).toMatchObject({
      kind: "search_card",
    })
  })

  it("exposes no session id to deep link into", async () => {
    await createRoot(async (dispose) => {
      const answer = useSearchCardAnswer()
      await answer.ask("hello")
      expect(answer.sessionID()).toBeNull()
      dispose()
    })
  })
})

describe("useSearchCardAnswer claims card responses", () => {
  // Regression guard: an earlier refactor silently dropped this registration,
  // which is what produces "The active composer is not ready" on this surface.
  it("claims a reply typed against the working placeholder", async () => {
    const { onGenUIResponse: _unused } = await import("@/lib/genUIEvents")
    const { requestGenUIResponse } = await import("@/lib/genUIEvents")
    const { PROVISIONAL_CARD_UI_ID } =
      await import("@/components/v2/v2SearchCardMerge")

    await createRoot(async (dispose) => {
      useSearchCardAnswer()
      const receipt = await requestGenUIResponse({
        uiId: PROVISIONAL_CARD_UI_ID,
        actionId: "free_text_reply",
        response: "Japanese food",
        a2uiAction: {} as never,
      })
      expect(receipt.status).toBe("started")
      dispose()
    })
  })

  it("leaves another surface's card alone", async () => {
    const { requestGenUIResponse } = await import("@/lib/genUIEvents")
    await createRoot(async (dispose) => {
      useSearchCardAnswer()
      const receipt = await requestGenUIResponse({
        uiId: "ui_some_chat_card",
        actionId: "approve",
        response: "yes",
        a2uiAction: {} as never,
      })
      // Unclaimed here, so the chat composer can take it.
      expect(receipt.status).toBe("unavailable")
      dispose()
    })
  })
})

describe("useSearchCardAnswer always ends in a card", () => {
  // The model can answer in prose despite the forced tool choice, and the flag
  // may be off entirely. Either way the answer is real, so it must not be
  // dropped on a surface that only renders cards.
  it("wraps a prose answer in a card instead of failing", async () => {
    mocks.prompt.mockImplementationOnce(
      async (opts: Record<string, unknown>) => {
        mocks.calls.push(opts)
        const cb = opts.textCallback as ((text: string) => void) | undefined
        cb?.("Bittensor is a decentralized network.")
        return ""
      }
    )

    await createRoot(async (dispose) => {
      const answer = useSearchCardAnswer()
      await answer.ask("what is bittensor")

      expect(answer.status()).toBe("ready")
      expect(answer.card()).toContain("decentralized network")
      dispose()
    })
  })

  it("only errors when there was no answer at all", async () => {
    await createRoot(async (dispose) => {
      const answer = useSearchCardAnswer()
      await answer.ask("silent")
      expect(answer.status()).toBe("error")
      dispose()
    })
  })
})
