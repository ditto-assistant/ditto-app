import { createRoot } from "solid-js"
import { afterEach, describe, expect, it, vi } from "vitest"

const mocks = vi.hoisted(() => ({
  calls: [] as Array<Record<string, unknown>>,
  createThread: vi.fn(),
  cancelPrompt: vi.fn(async () => true),
  prompt: vi.fn(async (opts: Record<string, unknown>) => {
    mocks.calls.push(opts)
    return ""
  }),
}))

vi.mock("@/api/LLM", () => ({
  prompt: mocks.prompt,
  cancelPrompt: mocks.cancelPrompt,
}))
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

describe("useSearchCardAnswer cancellation", () => {
  it("echoes the submitted query for the queued bubble", async () => {
    await createRoot(async (dispose) => {
      const answer = useSearchCardAnswer()
      await answer.ask("  places to eat  ")
      expect(answer.askedQuery()).toBe("places to eat")
      dispose()
    })
  })

  // A smart search can take a while. Stopping must return the surface without
  // waiting the turn out, and must not let a late response overwrite what the
  // user sees afterwards.
  it("stops a running turn and ignores its late response", async () => {
    let release: (() => void) | undefined
    mocks.prompt.mockImplementationOnce(
      async (opts: Record<string, unknown>) => {
        mocks.calls.push(opts)
        await new Promise<void>((resolve) => {
          release = resolve
        })
        const cb = opts.textCallback as ((text: string) => void) | undefined
        cb?.("late answer")
        return ""
      }
    )

    await createRoot(async (dispose) => {
      const answer = useSearchCardAnswer()
      const pending = answer.ask("slow query")
      expect(answer.status()).toBe("working")

      answer.cancel()
      expect(answer.status()).toBe("idle")

      release?.()
      await pending
      // The orphaned turn must not resurrect a card after the user stopped.
      expect(answer.status()).toBe("idle")
      expect(answer.card()).toBeNull()
      dispose()
    })
  })

  it("keeps the query after stopping so it can be retried", async () => {
    let release: (() => void) | undefined
    mocks.prompt.mockImplementationOnce(async () => {
      await new Promise<void>((resolve) => {
        release = resolve
      })
      return ""
    })

    await createRoot(async (dispose) => {
      const answer = useSearchCardAnswer()
      const pending = answer.ask("retry me")
      answer.cancel()
      expect(answer.askedQuery()).toBe("retry me")
      release?.()
      await pending
      dispose()
    })
  })

  it("ignores stop when nothing is running", async () => {
    await createRoot(async (dispose) => {
      const answer = useSearchCardAnswer()
      answer.cancel()
      expect(answer.status()).toBe("idle")
      dispose()
    })
  })
})

describe("useSearchCardAnswer and the single-prompt lock", () => {
  const readyCard = JSON.stringify({
    kind: "gen_ui",
    version: "1",
    uiId: "ui_search_1",
    placement: "inline",
    presentation: "choice",
    state: "attention",
    eyebrow: "RESTAURANT SEARCH",
    title: "What are you craving?",
    summary: "",
    sections: [],
    actions: [],
    inputs: [],
  })

  // The reported failure: filling in a card and submitting it answered
  // "HTTP 409: already streaming".
  //
  // The card renders the moment the gen_ui tool result streams in, but the turn
  // keeps running until the stream ends — so the card is interactive while its
  // own prompt is still open. The old guard only cancelled when
  // `status() === "working"`, and by then status was "ready", so the submit
  // went out on top of a live turn and tripped the backend's lock.
  it("cancels a turn still streaming behind a card that already rendered", async () => {
    let releaseFirstTurn: () => void = () => {}
    mocks.prompt.mockImplementationOnce(
      async (opts: Record<string, unknown>) => {
        mocks.calls.push(opts)
        ;(opts.onToolResult as (result: { output: string }) => void)?.({
          output: readyCard,
        })
        await new Promise<void>((resolve) => {
          releaseFirstTurn = resolve
        })
        return ""
      }
    )

    await createRoot(async (dispose) => {
      const answer = useSearchCardAnswer()
      void answer.ask("food near me")
      await Promise.resolve()
      await Promise.resolve()

      // Card on screen, turn still open behind it.
      expect(answer.status()).toBe("ready")
      expect(mocks.cancelPrompt).not.toHaveBeenCalled()

      void answer.ask("Find food near me with these details.")
      await Promise.resolve()
      await Promise.resolve()

      expect(mocks.cancelPrompt).toHaveBeenCalled()
      releaseFirstTurn()
      dispose()
    })
  })
})
