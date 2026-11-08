import { cleanup, render, waitFor } from "@solidjs/testing-library"
import {
  QueryClient,
  QueryClientProvider,
  useQuery,
} from "@tanstack/solid-query"
import { createEffect, createSignal, flush, Loading } from "solid-js"
import { afterEach, describe, expect, it } from "vitest"
import type { ChatQueueState } from "@/lib/chatSocketBridge"
import { useChatQueueSnapshot } from "./chatQueueSnapshot"

const queue = (agentID: string, ids: string[] = []): ChatQueueState => ({
  agentID,
  items: ids.map((id) => ({ id }) as ChatQueueState["items"][number]),
  agentTitle: "",
  queuedCount: 0,
  runningCount: 0,
  lastActivityAt: "",
})

const clients: QueryClient[] = []
afterEach(() => {
  cleanup()
  for (const client of clients.splice(0)) client.clear()
})

/**
 * A thread switch renders the new thread id next to a consumer of that
 * thread's chat queue, whose fetch never answers. (The hold this guards
 * against does not reproduce under jsdom with the old `.data` read; the
 * regression guard for it is scripts/tests/simulator-thread-switch-hold.ts.)
 */
function setup() {
  const client = new QueryClient({
    defaultOptions: { queries: { retry: false } },
  })
  clients.push(client)
  client.setQueryData(["chatQueue", "a"], queue("a", ["queued-a"]))
  const [thread, setThread] = createSignal("a")
  const Feed = () => {
    useQuery(() => ({
      queryKey: ["chatQueue", thread()],
      queryFn: () => new Promise<ChatQueueState>(() => {}),
      staleTime: Infinity,
    }))
    const [items, setItems] = createSignal("")
    const state = useChatQueueSnapshot(() => ["chatQueue", thread()])
    createEffect(
      () => state(),
      (next) => {
        setItems(next?.items.map((i) => i.id).join(",") ?? "")
      }
    )
    return (
      <div>
        <span data-testid="thread">{thread()}</span>
        <span data-testid="items">{items()}</span>
      </div>
    )
  }
  const view = render(() => (
    <QueryClientProvider client={client}>
      <Loading fallback={<span>loading</span>}>
        <Feed />
      </Loading>
    </QueryClientProvider>
  ))
  return { ...view, client, setThread }
}

describe("useChatQueueSnapshot", () => {
  it("commits a thread switch while the new thread's queue is still loading", async () => {
    const view = setup()
    await waitFor(() =>
      expect(view.getByTestId("items").textContent).toBe("queued-a")
    )
    view.setThread("b")
    flush()
    await Promise.resolve()
    expect(view.getByTestId("thread").textContent).toBe("b")
    expect(view.getByTestId("items").textContent).toBe("")
    expect(view.queryByText("loading")).toBeNull()
  })

  it("picks up the queue when it lands and on each cache write", async () => {
    const view = setup()
    view.setThread("b")
    view.client.setQueryData(["chatQueue", "b"], queue("b", ["queued-b"]))
    await waitFor(() =>
      expect(view.getByTestId("items").textContent).toBe("queued-b")
    )
    view.client.setQueryData(["chatQueue", "b"], queue("b", []))
    await waitFor(() => expect(view.getByTestId("items").textContent).toBe(""))
    view.setThread("a")
    await waitFor(() =>
      expect(view.getByTestId("items").textContent).toBe("queued-a")
    )
  })
})
