import {
  type InfiniteData,
  InfiniteQueryObserver,
  QueryClient,
} from "@tanstack/solid-query"
import { afterEach, beforeEach, expect, it, vi } from "vitest"
import type { Memory } from "@/types/memory"
import { applyPairFeedback } from "./pairFeedbackCache"

type Page = { items: Memory[]; nextCursor: string }

const key = ["conversations", "u1", "", "main"] as const
const NEXT: Record<string, string> = { "": "c1", c1: "c2", c2: "" }

let client: QueryClient
let stop = () => {}
let reads: string[]
/** What the server answers for the turn on the second page. */
let serverRating: Partial<Memory>
let gate: Promise<void> | undefined

const page = (cursor: string): Page => ({
  items: [
    {
      id: `turn-${cursor || "latest"}`,
      ...(cursor === "c1" ? serverRating : {}),
    } as Memory,
  ],
  nextCursor: NEXT[cursor],
})

const openChat = async () => {
  const chat = new InfiniteQueryObserver(client, {
    queryKey: key,
    queryFn: async ({ pageParam, signal }) => {
      reads.push(pageParam)
      const answer = page(pageParam)
      await gate
      signal.throwIfAborted()
      return answer
    },
    initialPageParam: "",
    getNextPageParam: (last: Page) => last.nextCursor || undefined,
    staleTime: Infinity,
  })
  stop = chat.subscribe(() => {})
  await vi.waitFor(() => expect(chat.getCurrentResult().isSuccess).toBe(true))
  await chat.fetchNextPage()
  await chat.fetchNextPage()
  expect(reads).toEqual(["", "c1", "c2"])
  reads = []
  return chat
}

const turn = (id: string, queryKey: readonly string[] = key) =>
  client
    .getQueryData<InfiniteData<Page>>(queryKey)
    ?.pages.flatMap((entry) => entry.items)
    .find((item) => item.id === id)

beforeEach(() => {
  client = new QueryClient({ defaultOptions: { queries: { retry: false } } })
  reads = []
  serverRating = {}
  gate = undefined
})
afterEach(() => {
  stop()
  client.clear()
})

it("rates a turn on an older page without downloading the chat again", async () => {
  await openChat()
  const untouched = turn("turn-latest")

  applyPairFeedback(client, "u1", "turn-c1", { type: "dislike", comment: "No" })
  expect(turn("turn-c1")).toMatchObject({
    feedbackType: "dislike",
    feedbackComment: "No",
  })
  // The server replaces the comment on every save.
  applyPairFeedback(client, "u1", "turn-c1", { type: "like" })
  expect(turn("turn-c1")?.feedbackType).toBe("like")
  expect(turn("turn-c1")?.feedbackComment).toBeUndefined()

  applyPairFeedback(client, "u1", "turn-c1", null)
  expect(turn("turn-c1")?.feedbackType).toBeUndefined()

  expect(turn("turn-latest")).toBe(untouched)
  // A refetch would already have started: invalidating starts it right away.
  expect(client.isFetching()).toBe(0)
  expect(reads).toEqual([])
})

it("restarts a read that left before the rating was saved", async () => {
  const chat = await openChat()
  let release = () => {}
  gate = new Promise((resolve) => (release = resolve))
  void chat.refetch()
  await vi.waitFor(() => expect(reads).toEqual([""]))

  serverRating = { feedbackType: "like" }
  applyPairFeedback(client, "u1", "turn-c1", { type: "like" })
  gate = undefined
  release()

  await vi.waitFor(() => expect(reads).toEqual(["", "", "c1", "c2"]))
  await vi.waitFor(() => expect(client.isFetching()).toBe(0))
  expect(turn("turn-c1")?.feedbackType).toBe("like")
})

it("leaves a stale chat stale, and another account's chat alone", () => {
  const other = ["conversations", "u2", "", "main"]
  const data = { pages: [page("c1")], pageParams: [""] }
  client.setQueryData(key, data, { updatedAt: 1_000 })
  client.setQueryData(other, data)
  void client.invalidateQueries({ queryKey: key })

  applyPairFeedback(client, "u1", "turn-c1", { type: "like" })

  expect(turn("turn-c1")?.feedbackType).toBe("like")
  expect(client.getQueryState(key)).toMatchObject({
    dataUpdatedAt: 1_000,
    isInvalidated: true,
  })
  expect(turn("turn-c1", other)?.feedbackType).toBeUndefined()
})
