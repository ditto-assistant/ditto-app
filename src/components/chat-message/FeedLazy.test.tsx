/**
 * DITTO-2802 consumer: a bounded-feed turn loads hidden detail only when the
 * reader opens it or it scrolls into view, every lazy read is cancellable,
 * and a 409 restarts the read against the turn's new revision.
 *
 * The real API modules run against the simulator's v5 routes (as the
 * simulator build aliases them), so every response is the contract mock's.
 * Every read is recorded at the transport, and the first test proves that
 * recorder sees a lazy read before any test relies on it reporting zero.
 */
import {
  QueryClient,
  QueryClientProvider,
  useInfiniteQuery,
} from "@tanstack/solid-query"
import {
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
} from "@solidjs/testing-library"
import { createSignal, Errored, Show } from "solid-js"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"

const sim = vi.hoisted(() => {
  type Table = Record<string, (...args: never[]) => unknown>
  const api: Table = {}
  const fetch: Table = {}
  const reads: string[] = []
  const forward =
    (table: Table, name: string) =>
    (...args: never[]) =>
      table[name]!(...args)
  return { api, fetch, forward, reads }
})
vi.mock("@/lib/fetchDittoAPI", () => ({
  fetchDittoAPI: sim.forward(sim.api, "fetchDittoAPI"),
  fetchDittoAPIOrThrow: (...args: never[]) => {
    const [url] = args as unknown as [string | ((uid: string) => string)]
    sim.reads.push(typeof url === "function" ? url("sim-user") : url)
    return sim.api.fetchDittoAPIOrThrow!(...args)
  },
  parseDittoErrorResponse: sim.forward(sim.api, "parseDittoErrorResponse"),
}))
vi.mock("@/lib/fetch", () => ({
  fetchWithDittoHeaders: sim.forward(sim.fetch, "fetchWithDittoHeaders"),
  fetchWithDittoHeadersForUser: sim.forward(
    sim.fetch,
    "fetchWithDittoHeadersForUser"
  ),
  fetchPresignedUpload: sim.forward(sim.fetch, "fetchPresignedUpload"),
  waitForAuthReady: sim.forward(sim.fetch, "waitForAuthReady"),
}))
vi.mock("@/hooks/useThreads", () => ({
  useThreads: () => ({ activeThreadId: () => "thread" }),
}))
vi.mock("@/hooks/useActiveGraph", () => ({
  useActiveGraphState: () => () => ({ ready: true, canWrite: true, kgID: "" }),
}))
vi.mock("@/hooks/useAuth", () => ({
  useAuth: () => ({ user: () => ({ uid: "sim-user" }) }),
}))
vi.mock("@/hooks/useArtifactViewer", () => ({
  useArtifactViewer: () => ({ viewArtifact: vi.fn() }),
}))
vi.mock("@/hooks/useImageViewerHandler", () => ({
  useImageViewerHandler: () => ({ handleImageClick: vi.fn() }),
}))
vi.mock("@/hooks/useSubjectViewer", () => ({
  useSubjectViewer: () => ({ viewSubjectById: vi.fn() }),
}))
vi.mock("@/hooks/useMemoryViewer", () => ({
  useMemoryViewer: () => ({
    isLoading: vi.fn(() => false),
    viewMemory: vi.fn(),
  }),
}))

import {
  type ConversationHistoryPage,
  feedAddress,
  fetchConversationHistoryPage,
  fetchFullPartText,
  resetConversationFeedAvailability,
} from "@/api/conversationFeed"
import type { ContentV2, Memory } from "@/types/memory"
import { DittoBackendError, DittoHTTPError } from "@/types/errors"
import { lazyReadStats, resetLazyReadStats } from "@/lib/lazyRead"
import * as simulatorFetch from "@/simulator/mockFetch"
import * as simulatorFetchDittoAPI from "@/simulator/mockFetchDittoAPI"
import { addSimulatorPartsConversation } from "@/simulator/mockChatState"
import {
  bumpSimulatorPairRevision,
  resetSimulatorPairRevisions,
} from "@/simulator/conversationFeed"
import MessagePartsRenderer from "./MessagePartsRenderer"
import RecalledMemories from "./RecalledMemories"
import {
  FeedDeferredPart,
  FeedDetails,
  FeedExpandedSide,
  FeedInferenceActivity,
  FeedPartDetail,
  FeedTextTail,
} from "./FeedLazy"
import { projectFeedInferenceTurns } from "@/lib/inferenceTrace"
import { resetFeedReloads } from "./feedChanged"

Object.assign(sim.api, simulatorFetchDittoAPI)
Object.assign(sim.fetch, simulatorFetch)

// --- IntersectionObserver: nothing is on screen until a test says so ------------
const observed = new Set<{ cb: IntersectionObserverCallback; el: Element }>()
class FakeIntersectionObserver {
  private entries: { cb: IntersectionObserverCallback; el: Element }[] = []
  constructor(private cb: IntersectionObserverCallback) {}
  observe(el: Element) {
    const entry = { cb: this.cb, el }
    this.entries.push(entry)
    observed.add(entry)
  }
  disconnect() {
    for (const entry of this.entries) observed.delete(entry)
    this.entries = []
  }
  unobserve() {}
  takeRecords() {
    return []
  }
}
/** Scroll every observed element matching `selector` into view. */
function scrollIntoView(selector: string) {
  for (const entry of [...observed])
    if (entry.el.matches(selector))
      entry.cb(
        [
          {
            isIntersecting: true,
            target: entry.el,
          } as IntersectionObserverEntry,
        ],
        {} as IntersectionObserver
      )
}

const lazyReads = () =>
  sim.reads.filter((url) =>
    /\/conversations\/[^/?]+\/(activity|parts|recall)/.test(url)
  )

let session = ""
let sessionSeq = 0
beforeEach(() => {
  vi.stubGlobal("IntersectionObserver", FakeIntersectionObserver)
  vi.stubGlobal(
    "fetch",
    vi.fn().mockRejectedValue(new Error("Network escaped"))
  )
  sim.reads.length = 0
  observed.clear()
  resetLazyReadStats()
  resetSimulatorPairRevisions()
  resetConversationFeedAvailability()
  resetFeedReloads()
  session = `feed-lazy-${++sessionSeq}`
})
afterEach(() => {
  cleanup()
  vi.unstubAllGlobals()
})

const text = (content: string): ContentV2 => ({ type: "text", content })
const call = (id: string, name: string): ContentV2 => ({
  type: "tool_call",
  content: "",
  toolCall: { id, name, args: JSON.stringify({ step: id }) },
})
const result = (id: string, output: string): ContentV2 => ({
  type: "tool_result",
  content: "",
  toolCallResponse: { id, output },
})
const work = (n: number) =>
  Array.from({ length: n }, (_, i) => [
    call(`c${i}`, "Bash"),
    result(`c${i}`, `ok ${i}`),
  ]).flat()

/** Store a pair in the simulator and read it back through the v5 feed. */
async function feedTurn(
  output: ContentV2[],
  input = [text("Go")]
): Promise<Memory> {
  const pair = addSimulatorPartsConversation(session, input, output)
  const page = await fetchConversationHistoryPage({
    uid: "sim-user",
    graphID: "",
    sessionID: session,
    cursor: "",
  })
  const turn = page.items.find((item) => item.id === pair.id)!
  expect(turn.feed).toBeDefined()
  sim.reads.length = 0
  return turn
}

const client = () =>
  new QueryClient({ defaultOptions: { queries: { retry: false } } })

function renderTurn(turn: Memory, queryClient = client()) {
  return render(() => (
    <QueryClientProvider client={queryClient}>
      <MessagePartsRenderer
        parts={turn.output ?? []}
        keyPrefix="out"
        compactAssistant
        feed={{
          address: {
            pairId: turn.id,
            graph: turn.feed!.graph,
            session: turn.feed!.session,
            revision: turn.feed!.revision,
          },
          summary: turn.feed!,
          side: "output",
        }}
      />
    </QueryClientProvider>
  ))
}

describe("the read recorder", () => {
  it("sees a lazy read (control for every zero below)", async () => {
    const turn = await feedTurn([...work(3), text("Done")])
    render(() => (
      <QueryClientProvider client={client()}>
        <FeedPartDetail
          address={{
            pairId: turn.id,
            graph: "",
            session,
            revision: turn.feed!.revision,
          }}
          index={0}
          renderParts={() => null}
        />
      </QueryClientProvider>
    ))
    await waitFor(() => expect(lazyReads()).toHaveLength(1))
    expect(lazyReads()[0]).toMatch(/\/parts\/0\?/)
  })
})

describe("nothing loads until it is opened or seen", () => {
  it("a collapsed Details row and off-screen cut/deferred parts read nothing", async () => {
    const card = JSON.stringify({ kind: "view", rows: "r".repeat(40_000) })
    const turn = await feedTurn([
      ...work(40),
      call("v", "show_table"),
      result("v", card),
      text(`${"long answer ".repeat(3000)}`),
    ])
    const [cut] = (turn.output ?? []).filter((part) => part.truncated)
    const [deferred] = (turn.output ?? []).filter((part) => part.deferred)
    expect(cut && deferred).toBeTruthy()
    renderTurn(turn)
    expect(await screen.findByTestId("feed-details")).toBeTruthy()
    expect(screen.getByTestId("feed-deferred-part")).toBeTruthy()
    // Give any eager read a chance to start.
    await new Promise((resolve) => setTimeout(resolve, 20))
    expect(lazyReads()).toEqual([])
    expect(lazyReadStats.started).toBe(0)
    expect(screen.queryAllByTestId("feed-activity-row")).toHaveLength(0)
  })

  it("opening Details reads one activity page; a row reads its part; closing aborts", async () => {
    const turn = await feedTurn([...work(30), text("Done")])
    renderTurn(turn)
    const trigger = (await screen.findByTestId("feed-details")).querySelector(
      "button"
    )!
    expect(trigger.getAttribute("aria-expanded")).toBe("false")
    fireEvent.click(trigger)
    await waitFor(() =>
      expect(screen.getAllByTestId("feed-activity-row")).toHaveLength(20)
    )
    expect(lazyReads()).toHaveLength(1)
    expect(lazyReads()[0]).toMatch(/\/activity\?limit=20/)
    fireEvent.click(
      screen.getAllByTestId("feed-activity-row")[2]!.querySelector("button")!
    )
    await waitFor(() => expect(lazyReads()).toHaveLength(2))
    expect(lazyReads()[1]).toMatch(/\/parts\/4\?side=output&revision=1/)
    await waitFor(() =>
      expect(screen.getByTestId("feed-part-detail").textContent).toContain(
        "ok 2"
      )
    )
    // Collapse: rows are dropped, and nothing stays in flight.
    fireEvent.click(trigger)
    await waitFor(() =>
      expect(screen.queryAllByTestId("feed-activity-row")).toHaveLength(0)
    )
    expect(lazyReadStats.inFlight).toBe(0)
  })

  it("renders failed feed activity rows collapsed with distinct status styling and expands to full details", async () => {
    const turn = await feedTurn([
      call("ok-1", "search_web"),
      result("ok-1", JSON.stringify({ results: [] })),
      call("fail-1", "search_web"),
      result(
        "fail-1",
        JSON.stringify({
          error: "Upstream timeout while querying search index",
        })
      ),
      call("orphan-1", "search_web"),
      text("Finished with one error."),
    ])
    renderTurn(turn)
    const detailsTrigger = (
      await screen.findByTestId("feed-details")
    ).querySelector("button")!
    fireEvent.click(detailsTrigger)
    await waitFor(() =>
      expect(screen.getAllByTestId("feed-activity-row")).toHaveLength(3)
    )
    const rows = screen.getAllByTestId("feed-activity-row")
    const okRow = rows[0]!
    const failRow = rows[1]!
    const noResultRow = rows[2]!

    expect(okRow).toHaveAttribute("data-tool-status", "done")
    expect(failRow).toHaveAttribute("data-tool-status", "error")
    expect(noResultRow).toHaveAttribute("data-tool-status", "no_result")
    const okBtn = okRow.querySelector("button")!
    const failBtn = failRow.querySelector("button")!
    expect(okBtn).toHaveAttribute("aria-expanded", "false")
    expect(failBtn).toHaveAttribute("aria-expanded", "false")
    expect(failBtn.textContent).toContain("Failed")
    expect(failBtn.className).toContain("hover:bg-red-500/10")
    expect(okBtn.className).not.toContain("hover:bg-red-500/10")
    expect(
      screen.queryByText(/Upstream timeout while querying search index/)
    ).not.toBeInTheDocument()

    fireEvent.click(failBtn)
    await waitFor(() =>
      expect(screen.getByTestId("feed-part-detail").textContent).toContain(
        "Upstream timeout while querying search index"
      )
    )
    expect(failBtn).toHaveAttribute("aria-expanded", "true")
  })

  it("closing Details while its page is loading aborts the read", async () => {
    const turn = await feedTurn([...work(30), text("Done")])
    let release!: () => void
    const gate = new Promise<void>((resolve) => (release = resolve))
    const real = sim.api.fetchDittoAPIOrThrow!
    let signal: AbortSignal | undefined
    sim.api.fetchDittoAPIOrThrow = (async (...args: never[]) => {
      const [url, , options] = args as unknown as [
        unknown,
        unknown,
        { signal?: AbortSignal },
      ]
      if (typeof url === "function" && /\/activity/.test(url("u"))) {
        signal = options?.signal
        await gate
      }
      return real(...args)
    }) as never
    try {
      renderTurn(turn)
      const trigger = (await screen.findByTestId("feed-details")).querySelector(
        "button"
      )!
      fireEvent.click(trigger)
      await waitFor(() => expect(lazyReadStats.inFlight).toBe(1))
      fireEvent.click(trigger)
      await waitFor(() => expect(signal?.aborted).toBe(true))
      expect(lazyReadStats.aborted).toBe(1)
      expect(lazyReadStats.inFlight).toBe(0)
    } finally {
      release()
      sim.api.fetchDittoAPIOrThrow = real
    }
  })

  it("a cut answer reads its rest only when its end scrolls into view", async () => {
    const answer = `${"paragraph of the answer. ".repeat(1500)}THE END`
    const turn = await feedTurn([text(answer)])
    renderTurn(turn)
    await screen.findByTestId("feed-text-tail")
    await new Promise((resolve) => setTimeout(resolve, 20))
    expect(lazyReads()).toEqual([])
    expect(document.body.textContent).not.toContain("THE END")
    scrollIntoView('[data-testid="feed-text-tail"]')
    await waitFor(() => expect(document.body.textContent).toContain("THE END"))
    expect(lazyReads()).toHaveLength(1)
    const shown = turn.output![0]!.truncated!.shownBytes
    expect(lazyReads()[0]).toMatch(new RegExp(`/parts/0\\?.*offset=${shown}`))
  })

  it("a deferred part loads when it scrolls into view", async () => {
    const big = `{"kind":"view_like","body":"${"b".repeat(40_000)}"}`
    const turn = await feedTurn([
      call("v", "fetch_page"),
      result("v", big),
      text("See above."),
    ])
    renderTurn(turn)
    await screen.findByTestId("feed-deferred-part")
    expect(lazyReads()).toEqual([])
    scrollIntoView('[data-testid="feed-deferred-part"]')
    await waitFor(() =>
      expect(screen.queryByTestId("feed-deferred-part")).toBeNull()
    )
    expect(lazyReads()).toHaveLength(1)
    expect(lazyReads()[0]).toMatch(/\/parts\/1\?/)
  })

  it("an answerless turn opens Details by default but reads only once it is on screen", async () => {
    const turn = await feedTurn(work(5))
    renderTurn(turn)
    const details = await screen.findByTestId("feed-details")
    expect(details.getAttribute("data-feed-details-open")).toBe("true")
    await new Promise((resolve) => setTimeout(resolve, 20))
    expect(lazyReads()).toEqual([])
    scrollIntoView('[data-testid="feed-details"]')
    await waitFor(() =>
      expect(screen.getAllByTestId("feed-activity-row")).toHaveLength(5)
    )
    expect(lazyReads()).toHaveLength(1)
  })

  it("Recalled N memories is a count until opened; the list loads from /recall", async () => {
    const pair = addSimulatorPartsConversation(
      session,
      [text("hi")],
      [text("Hello")]
    )
    pair.seedMemories = [
      { pairID: "m1", preview: "First recalled thing" },
      { pairID: "m2", preview: "Second recalled thing" },
    ]
    const page = await fetchConversationHistoryPage({
      uid: "sim-user",
      graphID: "",
      sessionID: session,
      cursor: "",
    })
    const turn = page.items.find((item) => item.id === pair.id)!
    expect(turn.seedMemories).toBeUndefined()
    expect(turn.feed!.seedMemoryCount).toBe(2)
    sim.reads.length = 0
    render(() => (
      <QueryClientProvider client={client()}>
        <RecalledMemories
          parts={turn.output}
          starting={false}
          feedCount={turn.feed!.seedMemoryCount}
          feedAddress={{
            pairId: turn.id,
            graph: "",
            session,
            revision: turn.feed!.revision,
          }}
        />
      </QueryClientProvider>
    ))
    expect(
      (await screen.findByTestId("recalled-memories-trigger")).textContent
    ).toContain("2 memories")
    expect(lazyReads()).toEqual([])
    fireEvent.click(screen.getByTestId("recalled-memories-trigger"))
    await waitFor(() =>
      expect(document.body.textContent).toContain("Second recalled thing")
    )
    expect(lazyReads()).toHaveLength(1)
    expect(lazyReads()[0]).toMatch(/\/recall\?/)
  })
})

/** A thread feed through a real QueryClient, rendering one pair from it. */
function mountFeed(pairId: string) {
  const queryClient = client()
  function Feed() {
    const query = useInfiniteQuery<ConversationHistoryPage>(() => ({
      queryKey: ["conversations", "sim-user", "", session],
      queryFn: ({ signal }) =>
        fetchConversationHistoryPage({
          uid: "sim-user",
          graphID: "",
          sessionID: session,
          cursor: "",
          signal,
        }),
      initialPageParam: "",
      getNextPageParam: () => undefined,
    }))
    const turn = () =>
      query.isSuccess
        ? query.data?.pages[0]?.items.find((item) => item.id === pairId)
        : undefined
    return (
      <Show when={turn()}>
        {(memory) => (
          <>
            <span data-testid="revision">{memory().feed!.revision}</span>
            <MessagePartsRenderer
              parts={memory().output ?? []}
              keyPrefix="out"
              compactAssistant
              feed={{
                // Rebuilt on every emission, as the chat feed does.
                address: {
                  pairId: memory().id,
                  graph: "",
                  session,
                  revision: memory().feed!.revision,
                },
                summary: memory().feed!,
                side: "output",
              }}
            />
          </>
        )}
      </Show>
    )
  }
  render(() => (
    <QueryClientProvider client={queryClient}>
      <Feed />
    </QueryClientProvider>
  ))
  return queryClient
}

const feedReads = () =>
  sim.reads.filter((url) =>
    url.includes("/api/v5/users/sim-user/conversations?")
  )
const settle = () => new Promise((resolve) => setTimeout(resolve, 50))

describe("failure states", () => {
  it("reads a compiled conditional address for a deferred result", async () => {
    const body = JSON.stringify({ kind: "view", rows: "r".repeat(40_000) })
    const turn = await feedTurn([
      call("v", "show_table"),
      result("v", body),
      text("Done"),
    ])
    const part = turn.output!.find((item) => item.deferred)!
    expect(part).toBeDefined()
    const address = {
      pairId: turn.id,
      graph: "",
      session,
      revision: turn.feed!.revision,
    }
    const [pending] = createSignal(false)
    render(() => (
      <QueryClientProvider client={client()}>
        <Errored fallback={<p>Deferred result failed</p>}>
          <FeedDeferredPart
            address={pending() ? { ...address, revision: "pending" } : address}
            part={part}
            side="output"
            render={(full) => (
              <p data-testid="restored-result">
                {full.toolCallResponse?.output}
              </p>
            )}
          />
        </Errored>
      </QueryClientProvider>
    ))
    await screen.findByTestId("feed-deferred-part")
    scrollIntoView('[data-testid="feed-deferred-part"]')
    await waitFor(() =>
      expect(screen.getByTestId("restored-result").textContent).toBe(body)
    )
    expect(screen.queryByText("Deferred result failed")).toBeNull()
  })

  it("reads a compiled conditional address for a text tail", async () => {
    const body = "long answer ".repeat(3000)
    const turn = await feedTurn([text(body)])
    const part = turn.output!.find((item) => item.truncated)!
    expect(part).toBeDefined()
    const address = {
      pairId: turn.id,
      graph: "",
      session,
      revision: turn.feed!.revision,
    }
    const [pending] = createSignal(false)
    const [tail, setTail] = createSignal("")
    render(() => (
      <QueryClientProvider client={client()}>
        <Errored fallback={<p>Text tail failed</p>}>
          <FeedTextTail
            address={pending() ? { ...address, revision: "pending" } : address}
            part={part}
            side="output"
            onText={setTail}
          />
          <p data-testid="restored-tail">{tail()}</p>
        </Errored>
      </QueryClientProvider>
    ))
    await screen.findByTestId("feed-text-tail")
    scrollIntoView('[data-testid="feed-text-tail"]')
    await waitFor(() =>
      expect(screen.getByTestId("restored-tail").textContent).toBe(
        body.slice(part.truncated!.shownBytes)
      )
    )
    expect(screen.queryByText("Text tail failed")).toBeNull()
  })

  it("reads a compiled conditional address in the owned phase", async () => {
    const turn = await feedTurn([...work(30), text("Done")])
    const address = {
      pairId: turn.id,
      graph: "",
      session,
      revision: turn.feed!.revision,
    }
    const [pending] = createSignal(false)
    render(() => (
      <QueryClientProvider client={client()}>
        <Errored fallback={<p>Activity failed</p>}>
          <FeedDetails
            compact={false}
            // ChatFeed supplies a conditional feed prop. Its compiled getter
            // may create a memo, so it cannot be read in an effect's apply phase.
            address={pending() ? { ...address, revision: "pending" } : address}
            summary={turn.feed!.activity!}
            skip={new Set()}
            toolLabel={(name) => name}
            renderParts={() => null}
          />
        </Errored>
      </QueryClientProvider>
    ))
    fireEvent.click(screen.getByRole("button", { name: /^Details/ }))
    await waitFor(() =>
      expect(screen.getAllByTestId("feed-activity-row")).toHaveLength(20)
    )
    expect(
      screen.getByRole("button", { name: "Show more activity" })
    ).toBeTruthy()
  })

  it("a failed activity page can be retried in place", async () => {
    const turn = await feedTurn([...work(30), text("Done")])
    const real = sim.api.fetchDittoAPIOrThrow!
    let failures = 1
    sim.api.fetchDittoAPIOrThrow = ((...args: never[]) => {
      const [url] = args as unknown as [(uid: string) => string]
      if (/\/activity\?/.test(url("u")) && failures-- > 0)
        return Promise.reject(new Error("network blip"))
      return real(...args)
    }) as never
    try {
      renderTurn(turn)
      fireEvent.click(
        (await screen.findByTestId("feed-details")).querySelector("button")!
      )
      const retry = await screen.findByRole("button", { name: "Retry" })
      expect(screen.queryAllByTestId("feed-activity-row")).toHaveLength(0)
      fireEvent.click(retry)
      await waitFor(() =>
        expect(screen.getAllByTestId("feed-activity-row")).toHaveLength(20)
      )
      expect(
        lazyReads().filter((url) => /\/activity\?/.test(url))
      ).toHaveLength(2)
    } finally {
      sim.api.fetchDittoAPIOrThrow = real
    }
  })

  it("a filter change draws no rows or cursor from the previous filter", async () => {
    const turn = await feedTurn([...work(40), text("Done")])
    const real = sim.api.fetchDittoAPIOrThrow!
    let hold = false
    sim.api.fetchDittoAPIOrThrow = ((...args: never[]) => {
      const [url] = args as unknown as [(uid: string) => string]
      // The filtered page never arrives, so only the old page could be drawn.
      if (hold && /\/activity\?/.test(url("u"))) return new Promise(() => {})
      return real(...args)
    }) as never
    try {
      render(() => (
        <QueryClientProvider client={client()}>
          <FeedInferenceActivity
            address={{
              pairId: turn.id,
              graph: turn.feed!.graph,
              session: turn.feed!.session,
              revision: turn.feed!.revision,
            }}
            summary={turn.feed!.activity!}
            skip={new Set()}
            toolLabel={(name) => name}
            renderParts={() => null}
          />
        </QueryClientProvider>
      ))
      fireEvent.click(screen.getByRole("button", { name: "Show activity" }))
      await waitFor(() =>
        expect(screen.getAllByTestId("feed-activity-row")).toHaveLength(25)
      )
      expect(
        screen.getByRole("button", { name: "Show more activity" })
      ).toBeTruthy()
      hold = true
      fireEvent.input(screen.getByLabelText("Filter activity"), {
        target: { value: "Bash" },
      })
      await waitFor(
        () => expect(screen.getByText("Loading activity…")).toBeTruthy(),
        { timeout: 2000 }
      )
      expect(screen.queryAllByTestId("feed-activity-row")).toHaveLength(0)
      expect(
        screen.queryByRole("button", { name: "Show more activity" })
      ).toBeNull()
    } finally {
      sim.api.fetchDittoAPIOrThrow = real
    }
  })

  it("a failed expanded-side read can be retried in place", async () => {
    const turn = await feedTurn([
      text("Asked the model for a title"),
      text("Title"),
    ])
    const real = sim.api.fetchDittoAPIOrThrow!
    let failures = 1
    sim.api.fetchDittoAPIOrThrow = ((...args: never[]) => {
      const [url] = args as unknown as [(uid: string) => string]
      if (/\/parts\?.*limit=48/.test(url("u")) && failures-- > 0)
        return Promise.reject(new Error("network blip"))
      return real(...args)
    }) as never
    try {
      render(() => (
        <QueryClientProvider client={client()}>
          <FeedExpandedSide
            address={{
              pairId: turn.id,
              graph: turn.feed!.graph,
              session: turn.feed!.session,
              revision: turn.feed!.revision,
            }}
            side="output"
            renderParts={(parts) => (
              <p data-testid="expanded-parts">{parts.length}</p>
            )}
          />
        </QueryClientProvider>
      ))
      fireEvent.click(await screen.findByRole("button", { name: "Retry" }))
      expect(
        (await screen.findByTestId("expanded-parts")).textContent
      ).not.toBe("0")
      expect(
        lazyReads().filter((url) => /\/parts\?.*limit=48/.test(url))
      ).toHaveLength(2)
    } finally {
      sim.api.fetchDittoAPIOrThrow = real
    }
  })

  it("a cut text without an index says the rest can't be loaded", async () => {
    const answer = `${"paragraph of the answer. ".repeat(1500)}THE END`
    const turn = await feedTurn([text(answer)])
    const part = turn.output![0]!
    expect(part.truncated).toBeDefined()
    delete part.index
    renderTurn(turn)
    expect(await screen.findByText("This item can't be loaded.")).toBeTruthy()
    scrollIntoView('[data-testid="feed-text-tail"]')
    await settle()
    expect(lazyReads()).toEqual([])
  })
})

describe("409 restart", () => {
  it("a changed turn reloads the thread's feed once and the read restarts at the new revision", async () => {
    const pair = addSimulatorPartsConversation(
      session,
      [text("Go")],
      [...work(4), text("Done")]
    )
    mountFeed(pair.id)
    expect((await screen.findByTestId("revision")).textContent).toBe("1")
    fireEvent.click(screen.getByTestId("feed-details").querySelector("button")!)
    await waitFor(() =>
      expect(screen.getAllByTestId("feed-activity-row")).toHaveLength(4)
    )
    // The Router turn grows in place: the server's revision moves on.
    bumpSimulatorPairRevision(pair.id)
    sim.reads.length = 0
    fireEvent.click(
      screen.getAllByTestId("feed-activity-row")[0]!.querySelector("button")!
    )
    // The stale read is refused, the thread's feed is read again...
    await waitFor(() =>
      expect(screen.getByTestId("revision").textContent).toBe("2")
    )
    // ...and reads restart against the new revision and succeed.
    await waitFor(() =>
      expect(screen.getByTestId("feed-part-detail").textContent).toContain(
        "ok 0"
      )
    )
    await settle()
    const parts = (revision: number) =>
      lazyReads().filter((url) =>
        new RegExp(`/parts/0\\?.*revision=${revision}`).test(url)
      ).length
    // Bounded: one refused read, one reload, one successful read.
    expect([parts(1), feedReads().length, parts(2)]).toEqual([1, 1, 1])
  })

  it("a feed refetch at an unchanged revision restarts no open read", async () => {
    const pair = addSimulatorPartsConversation(
      session,
      [text("Go")],
      [...work(4), text("Done")]
    )
    const queryClient = mountFeed(pair.id)
    await screen.findByTestId("revision")
    fireEvent.click(screen.getByTestId("feed-details").querySelector("button")!)
    await waitFor(() =>
      expect(screen.getAllByTestId("feed-activity-row")).toHaveLength(4)
    )
    fireEvent.click(
      screen.getAllByTestId("feed-activity-row")[1]!.querySelector("button")!
    )
    await waitFor(() =>
      expect(screen.getByTestId("feed-part-detail").textContent).toContain(
        "ok 1"
      )
    )
    sim.reads.length = 0
    // What a socket frame does to the thread's feed.
    await queryClient.invalidateQueries({ queryKey: ["conversations"] })
    await waitFor(() => expect(feedReads()).toHaveLength(1))
    await settle()
    expect(lazyReads()).toEqual([])
    expect(lazyReadStats.aborted).toBe(0)
    expect(screen.getByTestId("feed-part-detail").textContent).toContain("ok 1")
  })
})

describe("a new revision starts lazy content again", () => {
  it("a cut answer's tail restarts from its prefix, never shown twice", async () => {
    const answer = `${"paragraph of the answer. ".repeat(1500)}THE END`
    const pair = addSimulatorPartsConversation(
      session,
      [text("Go")],
      [text(answer)]
    )
    const queryClient = mountFeed(pair.id)
    await screen.findByTestId("feed-text-tail")
    scrollIntoView('[data-testid="feed-text-tail"]')
    await waitFor(() => expect(document.body.textContent).toContain("THE END"))
    bumpSimulatorPairRevision(pair.id)
    sim.reads.length = 0
    await queryClient.invalidateQueries({ queryKey: ["conversations"] })
    await waitFor(() =>
      expect(screen.getByTestId("revision").textContent).toBe("2")
    )
    await waitFor(() =>
      expect(lazyReads().some((url) => /revision=2/.test(url))).toBe(true)
    )
    await waitFor(() => expect(document.body.textContent).toContain("THE END"))
    await settle()
    expect(document.body.textContent!.split("THE END")).toHaveLength(2)
    const tails = lazyReads()
    expect(tails).toHaveLength(1)
    expect(tails[0]).toMatch(/\/parts\/0\?.*revision=2.*offset=\d+/)
  })

  it("a failed chunk can be retried at the same offset", async () => {
    const args = JSON.stringify({ blob: "a".repeat(300_000) })
    const turn = await feedTurn([
      {
        type: "tool_call",
        content: "",
        toolCall: { id: "big", name: "Write", args },
      },
      result("big", "ok"),
      text("Done"),
    ])
    const real = sim.api.fetchDittoAPIOrThrow!
    let failures = 1
    sim.api.fetchDittoAPIOrThrow = ((...args: never[]) => {
      const [url] = args as unknown as [(uid: string) => string]
      if (/offset=/.test(url("u")) && failures-- > 0)
        return Promise.reject(new Error("network blip"))
      return real(...args)
    }) as never
    try {
      render(() => (
        <QueryClientProvider client={client()}>
          <FeedPartDetail
            address={{
              pairId: turn.id,
              graph: "",
              session,
              revision: turn.feed!.revision,
            }}
            index={0}
            renderParts={() => null}
          />
        </QueryClientProvider>
      ))
      const more = await screen.findByRole("button", { name: /Load more/ })
      fireEvent.click(more)
      await waitFor(() => expect(lazyReadStats.settled).toBe(2))
      expect(screen.getByText("Couldn't load this.")).toBeTruthy()
      fireEvent.click(screen.getByRole("button", { name: /Load more/ }))
      // The whole 300 KB argument: 19 sections of 16,000 characters.
      await waitFor(() =>
        expect(document.body.textContent).toContain("Text section 1 of 19")
      )
      expect(
        screen.queryByRole("button", { name: /Load more|Loading/ })
      ).toBeNull()
      expect(lazyReads().filter((url) => /offset=/.test(url))).toHaveLength(2)
    } finally {
      sim.api.fetchDittoAPIOrThrow = real
    }
  })

  it("a superseded feed turn is hidden even when the feed sent none of its output", () => {
    const presentation = projectFeedInferenceTurns([
      { id: "old", output: [], feed: {} },
      {
        id: "new",
        output: [],
        feed: { inference: { supersedesOutputOf: "old" } },
      },
    ])
    expect(presentation.get("old")).toMatchObject({
      superseded: true,
      skipOutput: 0,
    })
  })
})

describe("Copy and Edit", () => {
  it("read a deferred text from its first byte", async () => {
    const body = "Hello world. ".repeat(100)
    const turn = await feedTurn([
      {
        type: "text",
        content: body,
        annotations: { notes: "n".repeat(20_000) },
      } as ContentV2,
    ])
    const part = turn.output![0]!
    expect([!!part.deferred, part.content]).toEqual([true, ""])
    expect(await fetchFullPartText(feedAddress(turn)!, part, "output")).toBe(
      body
    )
  })
})

describe("older backends", () => {
  it("falls back to v2 when the v5 route is missing, and stops asking v5", async () => {
    addSimulatorPartsConversation(session, [text("Go")], [text("Hi")])
    const real = sim.api.fetchDittoAPIOrThrow!
    sim.api.fetchDittoAPIOrThrow = ((...args: never[]) => {
      const [url] = args as unknown as [(uid: string) => string]
      if (url("u").startsWith("/api/v5/"))
        return Promise.reject(
          new DittoHTTPError(404, "HTTP 404: 404 page not found")
        )
      return real(...args)
    }) as never
    try {
      const first = await fetchConversationHistoryPage({
        uid: "sim-user",
        graphID: "",
        sessionID: session,
        cursor: "",
      })
      expect(first.items[0]?.feed).toBeUndefined()
      expect(first.items[0]?.output?.[0]?.content).toBe("Hi")
      await fetchConversationHistoryPage({
        uid: "sim-user",
        graphID: "",
        sessionID: session,
        cursor: "",
      })
      expect(sim.reads.map((url) => url.split("?")[0])).toEqual([
        "/api/v5/users/sim-user/conversations",
        "/api/v2/users/sim-user/conversations",
        "/api/v2/users/sim-user/conversations",
      ])
    } finally {
      sim.api.fetchDittoAPIOrThrow = real
    }
  })

  it("does not fall back on a contract error from the feed", async () => {
    const real = sim.api.fetchDittoAPIOrThrow!
    sim.api.fetchDittoAPIOrThrow = (() =>
      Promise.reject(
        new DittoBackendError({
          status: 404,
          message: "This conversation is unavailable.",
          code: "conversation_not_found",
        })
      )) as never
    try {
      await expect(
        fetchConversationHistoryPage({
          uid: "sim-user",
          graphID: "",
          sessionID: session,
          cursor: "",
        })
      ).rejects.toBeInstanceOf(DittoBackendError)
      expect(sim.reads).toHaveLength(1)
    } finally {
      sim.api.fetchDittoAPIOrThrow = real
    }
  })
})
