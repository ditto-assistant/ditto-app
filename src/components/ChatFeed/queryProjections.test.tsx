import { cleanup, render, waitFor } from "@solidjs/testing-library"
import {
  QueryClient,
  QueryClientProvider,
  useQuery,
} from "@tanstack/solid-query"
import { createSignal, Loading } from "solid-js"
import { afterEach, describe, expect, it, vi } from "vitest"
import { AccessibleKnowledgeGraphSchema } from "@/api/accessibleKnowledgeGraphs"
import { ChatSocketEventSchema } from "@/api/chatSocket"
import type { ChatQueueState } from "@/lib/chatSocketBridge"
import { useChatQueueSnapshot } from "@/lib/chatQueueSnapshot"
import {
  createChatFeedFailedPrompts,
  createChatFeedModeration,
} from "./queryProjections"

const row = (id: string, authorUID = "reader") =>
  ChatSocketEventSchema.parse({
    type: "message",
    id,
    authorUID,
    status: "failed",
    sequence: 1,
  })
const queue = (items = [row("first")], agentID = "thread"): ChatQueueState => ({
  agentID,
  items,
  agentTitle: "",
  queuedCount: 0,
  runningCount: 0,
  lastActivityAt: "",
})
const graphs = {
  knowledgeGraphs: [
    AccessibleKnowledgeGraphSchema.parse({
      alias: "graph",
      kgID: "graph",
      companyID: "company",
      mode: "company",
      role: "editor",
    }),
  ],
}
const companies = { companies: [{ id: "company", role: "admin" }] }
const clients: QueryClient[] = []
afterEach(() => {
  cleanup()
  for (const client of clients.splice(0)) client.clear()
})

function setup() {
  const client = new QueryClient({
    defaultOptions: { queries: { retry: false } },
  })
  clients.push(client)
  client.setQueryData(["queue", "thread"], queue())
  client.setQueryData(["graphs"], graphs)
  client.setQueryData(["companies"], companies)
  const [thread, setThread] = createSignal("thread")
  const [uid, setUID] = createSignal("reader")
  const [kgID, setKgID] = createSignal("graph")
  const replies = new Map<string, (data: any) => void>()
  const fallback = vi.fn(() => <span>Loading feed</span>)
  const Shell = () => {
    useQuery(() => ({
      queryKey: ["queue", thread()],
      queryFn: () =>
        new Promise<ChatQueueState>((resolve) => replies.set("queue", resolve)),
    }))
    const graphQuery = useQuery(() => ({
      queryKey: ["graphs"],
      queryFn: () =>
        new Promise<typeof graphs>((resolve) => replies.set("graphs", resolve)),
    }))
    const companyQuery = useQuery(() => ({
      queryKey: ["companies"],
      queryFn: () =>
        new Promise<typeof companies>((resolve) =>
          replies.set("companies", resolve)
        ),
    }))
    const queueState = useChatQueueSnapshot(() => ["queue", thread()])
    const failed = createChatFeedFailedPrompts(queueState, thread, uid)
    const moderate = createChatFeedModeration(graphQuery, companyQuery, kgID)
    return (
      <div>
        <span data-testid="failed">
          {failed()
            .map((item) => item.id)
            .join(",")}
        </span>
        <span data-testid="moderate">{String(moderate())}</span>
        <textarea aria-label="Composer" />
      </div>
    )
  }
  const view = render(() => (
    <QueryClientProvider client={client}>
      <Loading fallback={fallback()}>
        <Shell />
      </Loading>
    </QueryClientProvider>
  ))
  return { ...view, client, replies, fallback, setThread, setUID, setKgID }
}

describe("ChatFeed query projections", () => {
  it.each(["queue", "graphs", "companies"])(
    "keeps the focused feed attached when cached %s refreshes",
    async (source) => {
      const view = setup()
      await waitFor(() => expect(view.replies.size).toBe(3))
      const composer = view.getByRole("textbox")
      composer.focus()
      view.fallback.mockClear()
      const removed: Node[] = []
      const observer = new MutationObserver((records) =>
        records.forEach((record) =>
          record.removedNodes.forEach((node) => {
            if (node === composer || node.contains(composer)) removed.push(node)
          })
        )
      )
      observer.observe(view.container, { childList: true, subtree: true })
      try {
        view.replies.get(source)!(
          source === "queue"
            ? queue([row("replacement")])
            : source === "graphs"
              ? { knowledgeGraphs: [] }
              : { companies: [{ id: "company", role: "viewer" }] }
        )
        await waitFor(() =>
          expect(
            view.getByTestId(source === "queue" ? "failed" : "moderate")
              .textContent
          ).toBe(source === "queue" ? "replacement" : "false")
        )
        expect(view.fallback).not.toHaveBeenCalled()
        expect(view.getByRole("textbox")).toBe(composer)
        expect(document.activeElement).toBe(composer)
        expect(removed).toEqual([])
      } finally {
        observer.disconnect()
      }
    }
  )

  it("clears failed prompts on thread/account changes and authoritative empty results", async () => {
    const view = setup()
    expect(view.getByTestId("failed").textContent).toBe("first")
    view.setUID("other")
    await waitFor(() => expect(view.getByTestId("failed").textContent).toBe(""))
    view.setUID("reader")
    await waitFor(() =>
      expect(view.getByTestId("failed").textContent).toBe("first")
    )
    view.setThread("new-thread")
    await waitFor(() => expect(view.getByTestId("failed").textContent).toBe(""))
    // Resolve the new key's pending fetch; v6 holds cache writes until an
    // in-flight fetch settles rather than letting them replace its promise.
    view.replies.get("queue")!(queue([row("wrong-thread")]))
    await waitFor(() =>
      expect(
        view.client.isFetching({ queryKey: ["queue", "new-thread"] })
      ).toBe(0)
    )
    expect(view.getByTestId("failed").textContent).toBe("")
    view.client.setQueryData(
      ["queue", "new-thread"],
      queue([row("new")], "new-thread")
    )
    await waitFor(() =>
      expect(view.getByTestId("failed").textContent).toBe("new")
    )
    view.client.setQueryData(["queue", "new-thread"], queue([], "new-thread"))
    await waitFor(() => expect(view.getByTestId("failed").textContent).toBe(""))
  })

  it("does not carry moderation into an unknown graph or a reset company query", async () => {
    const view = setup()
    expect(view.getByTestId("moderate").textContent).toBe("true")
    view.setKgID("unknown")
    await waitFor(() =>
      expect(view.getByTestId("moderate").textContent).toBe("false")
    )
    view.setKgID("graph")
    await waitFor(() =>
      expect(view.getByTestId("moderate").textContent).toBe("true")
    )
    void view.client.resetQueries({ queryKey: ["companies"] })
    await waitFor(() =>
      expect(view.getByTestId("moderate").textContent).toBe("false")
    )
  })

  it("stays stable when switching from a work graph back to main during a refetch error", async () => {
    const client = new QueryClient({
      defaultOptions: { queries: { retry: false } },
    })
    clients.push(client)
    client.setQueryData(["graphs"], graphs)
    client.setQueryData(["companies"], companies)
    const [kgID, setKgID] = createSignal("graph")
    const Shell = () => {
      const graphQuery = useQuery(() => ({
        queryKey: ["graphs"],
        queryFn: () => Promise.reject(new Error("transient ACL poll failure")),
      }))
      const companyQuery = useQuery(() => ({
        queryKey: ["companies"],
        queryFn: () => Promise.resolve(companies),
      }))
      const moderate = createChatFeedModeration(graphQuery, companyQuery, kgID)
      return <span data-testid="moderate">{String(moderate())}</span>
    }
    const view = render(() => (
      <QueryClientProvider client={client}>
        <Shell />
      </QueryClientProvider>
    ))
    await waitFor(() =>
      expect(view.getByTestId("moderate").textContent).toBe("true")
    )
    setKgID("")
    await waitFor(() =>
      expect(view.getByTestId("moderate").textContent).toBe("false")
    )
  })
})
