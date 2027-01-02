/// <reference lib="dom" />
import { cleanup, render, waitFor } from "@solidjs/testing-library"
import {
  QueryClient,
  QueryClientProvider,
  useQuery,
} from "@tanstack/solid-query"
import type { User } from "firebase/auth"
import { createSignal, flush } from "solid-js"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import {
  beginSharedAgentsLoading,
  finishSharedAgentsLoading,
} from "@/api/agentShares"
import {
  cancelChatMessageREST,
  enqueueChatMessageREST,
  executeChatCommandREST,
  listChatMessagesREST,
} from "@/api/chatSocket"
import { chatQueueOptions } from "./chatQueueOptions"
import { dismissFailedTurn } from "./dismissFailedTurn"
import { chatQueueKey, type ChatQueueState } from "./chatSocketBridge"

const active = vi.hoisted(() => ({ user: null as unknown }))
vi.mock("@/lib/firebase", () => {
  const auth = {
    app: { name: "test" },
    get currentUser() {
      return active.user
    },
  }
  return { auth, getActiveAuth: () => auth }
})

const account = (uid: string) =>
  ({ uid, email: null, getIdToken: async () => `token-${uid}` }) as User
const A = account("user-a")
const B = account("user-b")

/** Each account's queue holds one prompt of its own. */
const answer = (uid: string) => ({
  items: [
    {
      type: "message",
      id: `turn-${uid}`,
      messageID: `turn-${uid}`,
      agentID: "main",
      status: "failed",
      content: `prompt of ${uid}`,
    },
  ],
})
const sentAs = (init?: RequestInit) =>
  new Headers(init?.headers).get("Authorization")?.replace("Bearer token-", "")

const fetchMock = vi.fn(async (_url: unknown, init?: RequestInit) =>
  Response.json(answer(sentAs(init) ?? "nobody"))
)

const prompts = (client: QueryClient, uid: string, agent = "main") =>
  client
    .getQueryData<ChatQueueState>(chatQueueKey(uid, "", agent))
    ?.items.map((item) => item.content)

describe("chat queue across accounts", () => {
  const client = new QueryClient({
    defaultOptions: { queries: { retry: false, staleTime: 60_000 } },
  })

  beforeEach(() => {
    active.user = A
    fetchMock.mockClear()
    vi.stubGlobal("fetch", fetchMock)
  })
  afterEach(() => {
    cleanup()
    client.clear()
    finishSharedAgentsLoading()
    vi.unstubAllGlobals()
  })

  const show = (agent = "main") => {
    const [user, setUser] = createSignal<User | null>(A)
    const Queue = () => {
      useQuery(() => chatQueueOptions(user(), "", agent))
      return null
    }
    render(() => (
      <QueryClientProvider client={client}>
        <Queue />
      </QueryClientProvider>
    ))
    flush()
    return (next: User) => {
      active.user = next
      setUser(next)
      flush()
    }
  }

  it("keeps each account's answer under that account after a switch", async () => {
    const switchTo = show()
    switchTo(B)
    await waitFor(() =>
      expect(prompts(client, "user-b")).toEqual(["prompt of user-b"])
    )
    // Whatever the first request did, its entry never holds B's prompts.
    expect(prompts(client, "user-a") ?? ["prompt of user-a"]).toEqual([
      "prompt of user-a",
    ])
  })

  it("does not fetch B's prompts for A when A's request was still waiting", async () => {
    // Whose chat it is is not known yet, so the request waits before it is sent.
    const loaded = beginSharedAgentsLoading()
    const switchTo = show("thread-1")
    await Promise.resolve()
    expect(fetchMock).not.toHaveBeenCalled()

    switchTo(B)
    loaded()
    await waitFor(() =>
      expect(prompts(client, "user-b", "thread-1")).toEqual([
        "prompt of user-b",
      ])
    )

    expect(prompts(client, "user-a", "thread-1")).toBeUndefined()
    expect(fetchMock.mock.calls.map(([, init]) => sentAs(init))).toEqual([
      "user-b",
    ])
  })

  it("reports a request refused by the switch, not an empty queue", async () => {
    const loaded = beginSharedAgentsLoading()
    const list = listChatMessagesREST("thread-1", "", undefined, A)
    active.user = B
    loaded()
    await expect(list).rejects.toMatchObject({ name: "AbortError" })
  })

  it.each([
    [
      "dismissing",
      () => cancelChatMessageREST("thread-1", "turn-1", "", undefined, A),
    ],
    [
      "sending",
      () =>
        enqueueChatMessageREST(
          "thread-1",
          { clientMessageID: "c", content: "hi", metadata: {} },
          ""
        ),
    ],
  ])("never finishes %s as another account", async (_name, act) => {
    const loaded = beginSharedAgentsLoading()
    const done = act()
    active.user = B
    loaded()
    await expect(done).rejects.toMatchObject({ name: "AbortError" })
    expect(fetchMock).not.toHaveBeenCalled()
  })

  it.each([
    ["loading a queue", () => chatQueueOptions(null, "", "main").queryFn()],
    [
      "dismissing",
      () =>
        dismissFailedTurn({
          user: null,
          threadID: null,
          graphID: "",
          agentID: "main",
          messageID: "turn-1",
          queryClient: client,
          conversation: { discardCommandMessage: vi.fn() },
        }),
    ],
    [
      "sending",
      () =>
        enqueueChatMessageREST(
          "main",
          { clientMessageID: "c", content: "hi", metadata: {} },
          "",
          undefined,
          null
        ),
    ],
  ])("refuses %s for nobody, whoever is signed in", async (_name, act) => {
    await expect(act()).rejects.toMatchObject({ name: "AbortError" })
    expect(fetchMock).not.toHaveBeenCalled()
  })

  it("does not finish as B what was started signed out", async () => {
    active.user = null
    const loaded = beginSharedAgentsLoading()
    const list = listChatMessagesREST("thread-1", "")
    active.user = B
    loaded()
    await expect(list).rejects.toMatchObject({ name: "AbortError" })
    expect(fetchMock).not.toHaveBeenCalled()
  })

  it("never runs a retry left over from A as B", async () => {
    active.user = B
    await expect(
      executeChatCommandREST(
        {
          name: "turn.retry",
          commandID: "c-1",
          target: { graphID: "", threadID: "main" },
          payload: { turnID: "turn-1" },
        },
        "user-a"
      )
    ).rejects.toMatchObject({ name: "AbortError" })
    expect(fetchMock).not.toHaveBeenCalled()
  })
})
