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

const { searchCardDigest, searchStepLabel, useSearchCardAnswer } =
  await import("./useSearchCardAnswer")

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

      // Card on screen, turn still open behind it. Status stays "working" —
      // the backend's two-phase answers mean the first card is often a status
      // card, and flipping to ready here hid the steps and Stop for phase two.
      expect(answer.card()).not.toBeNull()
      expect(answer.status()).toBe("working")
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

describe("useSearchCardAnswer surfaces what the turn is doing", () => {
  // The turn always streamed its tool calls; this surface dropped them, so a
  // long search showed one unchanging spinner and read as stuck.
  it("lists each tool call and marks it done as it finishes", async () => {
    mocks.prompt.mockImplementationOnce(
      async (opts: Record<string, unknown>) => {
        mocks.calls.push(opts)
        const started = opts.onToolCalls as (
          calls: Array<{ id: string; name: string; args: string }>
        ) => void
        const finished = opts.onToolCallCompleted as (
          id: string,
          name: string
        ) => void
        started([{ id: "t1", name: "search_memories", args: "{}" }])
        started([{ id: "t2", name: "list_artifacts", args: "{}" }])
        finished("t1", "search_memories")
        return ""
      }
    )

    await createRoot(async (dispose) => {
      const answer = useSearchCardAnswer()
      await answer.ask("launch plan")
      // In call order, with only the finished one marked done — the row still
      // running is the one the panel highlights.
      expect(answer.steps().map((step) => [step.label, step.status])).toEqual([
        ["Searching memories", "done"],
        ["Listing artifacts", "running"],
      ])
      dispose()
    })
  })

  // The first turn of a Search forces the gen_ui tool, so a simple search can
  // answer with NO tool calls at all. The server still retrieved memories for
  // it and streams what it seeded, so the panel always has one true row.
  it("leads with the memories the server seeded, before any tool runs", async () => {
    mocks.prompt.mockImplementationOnce(
      async (opts: Record<string, unknown>) => {
        mocks.calls.push(opts)
        ;(
          opts.onSeedMemories as (seed: {
            memories: Array<{ pairID: string }>
          }) => void
        )({ memories: [{ pairID: "a" }, { pairID: "b" }] })
        return ""
      }
    )
    await createRoot(async (dispose) => {
      const answer = useSearchCardAnswer()
      await answer.ask("launch plan")
      expect(answer.steps()).toHaveLength(1)
      expect(answer.steps()[0]).toMatchObject({
        label: "Recalled 2 memories",
        status: "done",
      })
      dispose()
    })
  })

  it("says memory, singular, for one", async () => {
    mocks.prompt.mockImplementationOnce(
      async (opts: Record<string, unknown>) => {
        mocks.calls.push(opts)
        ;(
          opts.onSeedMemories as (seed: {
            memories: Array<{ pairID: string }>
          }) => void
        )({ memories: [{ pairID: "a" }] })
        return ""
      }
    )
    await createRoot(async (dispose) => {
      const answer = useSearchCardAnswer()
      await answer.ask("launch plan")
      expect(answer.steps()[0].label).toBe("Recalled 1 memory")
      dispose()
    })
  })

  // An empty seed is not a step — a row saying "Recalled 0 memories" is worse
  // than no row.
  it("shows no row when nothing was seeded", async () => {
    mocks.prompt.mockImplementationOnce(
      async (opts: Record<string, unknown>) => {
        mocks.calls.push(opts)
        ;(
          opts.onSeedMemories as (seed: {
            memories: Array<{ pairID: string }>
          }) => void
        )({ memories: [] })
        return ""
      }
    )
    await createRoot(async (dispose) => {
      const answer = useSearchCardAnswer()
      await answer.ask("launch plan")
      expect(answer.steps()).toEqual([])
      dispose()
    })
  })

  it("keeps a call that is only announced when it completes", async () => {
    mocks.prompt.mockImplementationOnce(
      async (opts: Record<string, unknown>) => {
        mocks.calls.push(opts)
        ;(opts.onToolCallCompleted as (id: string, name: string) => void)(
          "solo",
          "fetch_memories"
        )
        return ""
      }
    )
    await createRoot(async (dispose) => {
      const answer = useSearchCardAnswer()
      await answer.ask("launch plan")
      // Dropping it would erase the only evidence the work happened.
      expect(answer.steps()).toEqual([
        {
          id: "solo",
          name: "fetch_memories",
          label: "Fetching memories",
          status: "done",
        },
      ])
      dispose()
    })
  })

  it("starts each search from an empty list", async () => {
    mocks.prompt.mockImplementation(async (opts: Record<string, unknown>) => {
      mocks.calls.push(opts)
      ;(
        opts.onToolCalls as (
          calls: Array<{ id: string; name: string; args: string }>
        ) => void
      )([{ id: "t1", name: "search_memories", args: "{}" }])
      return ""
    })
    await createRoot(async (dispose) => {
      const answer = useSearchCardAnswer()
      await answer.ask("first")
      await answer.ask("second")
      expect(answer.steps()).toHaveLength(1)
      answer.clear()
      expect(answer.steps()).toEqual([])
      dispose()
    })
  })
})

describe("searchStepLabel", () => {
  it("reads tool names as work in progress", () => {
    expect(searchStepLabel("search_memories")).toBe("Searching memories")
    expect(searchStepLabel("list_artifacts")).toBe("Listing artifacts")
    // MCP-prefixed names keep only the tool itself.
    expect(searchStepLabel("heyditto__fetch_memories")).toBe(
      "Fetching memories"
    )
  })

  it("falls back to plain words rather than inventing a tense", () => {
    expect(searchStepLabel("weather_lookup")).toBe("Weather lookup")
    expect(searchStepLabel("")).toBe("Working")
  })
})

describe("useSearchCardAnswer carries the search flow's own context", () => {
  const cardFor = (title: string): string =>
    JSON.stringify({
      kind: "gen_ui",
      version: "1",
      uiId: `ui-${title}`,
      placement: "inline",
      presentation: "status",
      state: "complete",
      eyebrow: "DITTO",
      title,
      summary: `About ${title}.`,
      sections: [
        {
          type: "facts",
          title: "Places",
          body: "",
          items: [
            {
              id: "p1",
              label: "Sakura House",
              value: "https://example.com/sakura",
              description: "Florence, AL",
              status: "complete",
            },
          ],
        },
      ],
      actions: [],
      inputs: [],
    })

  // The reported bug: search turns are sessionless, so session-scoped
  // short-term memory has nothing for them and every follow-up arrived cold —
  // answering a card's question re-asked the original from scratch.
  it("sends the prior exchange with a follow-up ask", async () => {
    mocks.prompt.mockImplementation(async (opts: Record<string, unknown>) => {
      mocks.calls.push(opts)
      ;(opts.onToolResult as (r: { id: string; output: string }) => void)({
        id: "t",
        output: cardFor("Japanese near Muscle Shoals"),
      })
      return ""
    })
    await createRoot(async (dispose) => {
      const answer = useSearchCardAnswer()
      await answer.ask("japanese food near muscle shoals")
      await answer.ask("which one is closest to downtown?")

      const followUp = mocks.calls[1] as { input: Array<{ content: string }> }
      expect(followUp.input).toHaveLength(2)
      // THE QUERY MUST BE THE FIRST TEXT PART. The backend's UserTextInput()
      // takes the first text part as "the" query and feeds it to retrieval
      // embedding AND the search-history writer. With the context first,
      // history stored the entire context blob as the query — which then
      // rendered as a wall of text in the recents chips, the queued bubble,
      // and the composer on restore — and retrieval embedded the blob instead
      // of the user's question.
      expect(followUp.input[0].content).toBe(
        "which one is closest to downtown?"
      )
      expect(followUp.input[1].content).toContain("in this search session")
      expect(followUp.input[1].content).toContain(
        "japanese food near muscle shoals"
      )
      expect(followUp.input[1].content).toContain("Sakura House")
      dispose()
    })
  })

  it("starts a first ask with no context part", async () => {
    await createRoot(async (dispose) => {
      const answer = useSearchCardAnswer()
      await answer.ask("first question")
      const first = mocks.calls[0] as { input: Array<{ content: string }> }
      expect(first.input).toHaveLength(1)
      expect(first.input[0].content).toBe("first question")
      dispose()
    })
  })

  // The browser caught what the first version of this test missed: the
  // surface calls clear() on EVERY query edit, so clear() must keep the flow's
  // context or typing a follow-up erases it right before it is sent.
  it("keeps the flow across clear(), which runs on every keystroke", async () => {
    mocks.prompt.mockImplementation(async (opts: Record<string, unknown>) => {
      mocks.calls.push(opts)
      ;(opts.onToolResult as (r: { id: string; output: string }) => void)({
        id: "t",
        output: cardFor("First answer"),
      })
      return ""
    })
    await createRoot(async (dispose) => {
      const answer = useSearchCardAnswer()
      await answer.ask("first question")
      answer.clear() // what typing does
      await answer.ask("a follow-up")
      const followUp = mocks.calls[1] as { input: Array<{ content: string }> }
      expect(followUp.input).toHaveLength(2)
      expect(followUp.input[0].content).toBe("a follow-up")
      expect(followUp.input[1].content).toContain("first question")
      dispose()
    })
  })

  it("forgets the flow on reset, like New search", async () => {
    mocks.prompt.mockImplementation(async (opts: Record<string, unknown>) => {
      mocks.calls.push(opts)
      ;(opts.onToolResult as (r: { id: string; output: string }) => void)({
        id: "t",
        output: cardFor("Old flow"),
      })
      return ""
    })
    await createRoot(async (dispose) => {
      const answer = useSearchCardAnswer()
      await answer.ask("old topic")
      answer.reset()
      await answer.ask("new topic")
      const fresh = mocks.calls[1] as { input: Array<{ content: string }> }
      expect(fresh.input).toHaveLength(1)
      expect(fresh.input[0].content).toBe("new topic")
      dispose()
    })
  })

  // Reopening a history entry seeds the flow, so "tell me more about the
  // second one" works on a restored search too.
  it("seeds the flow from a restored card", async () => {
    await createRoot(async (dispose) => {
      const answer = useSearchCardAnswer()
      answer.restore("japanese food", cardFor("Japanese near Muscle Shoals"))
      await answer.ask("more like the first one")
      const followUp = mocks.calls[0] as { input: Array<{ content: string }> }
      expect(followUp.input).toHaveLength(2)
      expect(followUp.input[0].content).toBe("more like the first one")
      expect(followUp.input[1].content).toContain("Sakura House")
      dispose()
    })
  })
})

describe("useSearchCardAnswer and two-phase answers", () => {
  const statusCard = JSON.stringify({
    kind: "gen_ui",
    version: "1",
    uiId: "ui-status",
    placement: "inline",
    presentation: "status",
    state: "working",
    eyebrow: "NEARBY SEARCH",
    title: "Finding Japanese food",
    summary: "Looking things up.",
    sections: [],
    actions: [],
    inputs: [],
  })
  const answerCard = JSON.stringify({
    kind: "gen_ui",
    version: "1",
    uiId: "ui-answer",
    placement: "inline",
    presentation: "status",
    state: "complete",
    eyebrow: "RESULTS",
    title: "Five places nearby",
    summary: "",
    sections: [
      {
        type: "facts",
        title: "Places",
        body: "",
        items: [
          {
            id: "p1",
            label: "Sakura House",
            value: "https://example.com/sakura",
            description: "",
            status: "complete",
          },
        ],
      },
    ],
    actions: [],
    inputs: [],
  })

  // The backend's answer policy makes searches two-phase: a brief status card
  // while it gathers, then the real answer. Flipping to "ready" on the FIRST
  // card hid the live steps and the Stop button for all of phase two — the
  // user stared at a static "Working" card with no evidence anything moved.
  it("stays working through the interim card and digests only the final one", async () => {
    let releaseTurn: () => void = () => {}
    mocks.prompt.mockImplementationOnce(
      async (opts: Record<string, unknown>) => {
        mocks.calls.push(opts)
        const emit = opts.onToolResult as (r: {
          id: string
          output: string
        }) => void
        emit({ id: "t1", output: statusCard })
        await new Promise<void>((resolve) => {
          releaseTurn = resolve
        })
        emit({ id: "t2", output: answerCard })
        return ""
      }
    )
    await createRoot(async (dispose) => {
      const answer = useSearchCardAnswer()
      const pending = answer.ask("japanese food near muscle shoals")
      await Promise.resolve()
      await Promise.resolve()

      // Phase two: interim card visible, still working, Stop still live.
      expect(answer.card()).toBe(statusCard)
      expect(answer.status()).toBe("working")

      releaseTurn()
      await pending
      expect(answer.card()).toBe(answerCard)
      expect(answer.status()).toBe("ready")

      // The follow-up context carries the FINAL card, not "working on it".
      await answer.ask("which one is closest?")
      const followUp = mocks.calls[1] as { input: Array<{ content: string }> }
      expect(followUp.input[0].content).toBe("which one is closest?")
      expect(followUp.input[1].content).toContain("Sakura House")
      expect(followUp.input[1].content).not.toContain("Looking things up")
      dispose()
    })
  })
})

describe("useSearchCardAnswer never ends on the interim card", () => {
  const interim = JSON.stringify({
    kind: "gen_ui",
    version: "1",
    uiId: "ui-interim",
    placement: "inline",
    presentation: "status",
    state: "working",
    eyebrow: "SEARCHING",
    title: "Looking things up",
    summary: "Will replace this with direct links.",
    sections: [
      {
        type: "progress",
        title: "Progress",
        body: "",
        items: [
          {
            id: "g",
            label: "Find nearby food",
            value: "",
            description: "",
            status: "working",
          },
        ],
      },
    ],
    actions: [],
    inputs: [],
  })

  // The reported bug, exactly: the model sent the status card, wrote its
  // findings as prose (which this surface discards), and the search sat on
  // "Working" forever — the user had to refresh to escape.
  it("wraps trailing prose in a card when the model never re-rendered", async () => {
    mocks.prompt.mockImplementationOnce(
      async (opts: Record<string, unknown>) => {
        mocks.calls.push(opts)
        ;(opts.onToolResult as (r: { id: string; output: string }) => void)({
          id: "t1",
          output: interim,
        })
        ;(opts.textCallback as (chunk: string) => void)(
          "Here are two places: Sakura House on Woodward Ave and Tokyo Grill."
        )
        return ""
      }
    )
    await createRoot(async (dispose) => {
      const answer = useSearchCardAnswer()
      await answer.ask("japanese food near muscle shoals")
      expect(answer.status()).toBe("ready")
      expect(answer.card()).toContain("Sakura House")
      expect(answer.card()).not.toBe(interim)
      dispose()
    })
  })

  it("admits failure instead of pretending a status card is an answer", async () => {
    mocks.prompt.mockImplementationOnce(
      async (opts: Record<string, unknown>) => {
        mocks.calls.push(opts)
        ;(opts.onToolResult as (r: { id: string; output: string }) => void)({
          id: "t1",
          output: interim,
        })
        return ""
      }
    )
    await createRoot(async (dispose) => {
      const answer = useSearchCardAnswer()
      await answer.ask("japanese food near muscle shoals")
      expect(answer.status()).toBe("error")
      expect(answer.error()).toContain("didn’t finish")
      dispose()
    })
  })
})

describe("searchCardDigest", () => {
  it("keeps the parts a follow-up needs and drops the transport", () => {
    const digest = searchCardDigest(
      JSON.stringify({
        title: "Results",
        summary: "Five places.",
        sections: [
          {
            title: "Places",
            body: "",
            items: [{ label: "Sakura House", description: "Florence" }],
          },
        ],
      })
    )
    expect(digest).toContain("Results")
    expect(digest).toContain("- Sakura House — Florence")
    expect(digest).not.toContain("uiId")
  })

  it("returns nothing for a card that does not parse", () => {
    expect(searchCardDigest("not json")).toBe("")
  })
})
