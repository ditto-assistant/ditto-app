import { render } from "@solidjs/testing-library"
import { QueryClient, QueryClientProvider } from "@tanstack/solid-query"
import { afterEach, beforeEach, expect, it, vi } from "vitest"
import { awayDigestPending, resetAwayDigest } from "@/lib/awayDigest"
import AwayDigestController from "./AwayDigestController"

const postAwayDigest = vi.hoisted(() => vi.fn())
vi.mock("@/api/awayDigest", () => ({ postAwayDigest }))
vi.mock("@/hooks/useAuth", () => ({
  useAuth: () => ({ user: () => ({ uid: "u1" }) }),
}))
vi.mock("@/hooks/useFeatures", () => ({
  useFeature: () => () => true,
  useFeaturesCurrent: () => () => true,
}))

const key = ["conversations", "u1", "", "main"]
const answer = (state: string) => ({
  state,
  message: { pairId: "p1", text: "Hi", createdAt: "2026-12-27T08:00:00Z" },
})

let client: QueryClient
let unmount = () => {}

/** Runs `act`, which makes the app ask, and waits until it used the answer. */
const answering = async (state: string, act: () => void) => {
  const asked = Promise.withResolvers<void>()
  postAwayDigest.mockImplementation(() => {
    asked.resolve()
    return Promise.resolve(answer(state))
  })
  act()
  await asked.promise
  await vi.waitFor(() => expect(awayDigestPending("u1")).toBe(false))
}

/** Opens the app with these turns cached, and waits for the answer. */
const open = async (state: string, turns: string[]) => {
  client.setQueryData(key, {
    pages: [{ items: turns.map((id) => ({ id })) }],
    pageParams: [""],
  })
  await answering(state, () => {
    ;({ unmount } = render(() => (
      <QueryClientProvider client={client}>
        <AwayDigestController />
      </QueryClientProvider>
    )))
  })
}
const stale = () => client.getQueryState(key)?.isInvalidated

beforeEach(() => {
  client = new QueryClient()
  postAwayDigest.mockReset()
  resetAwayDigest()
})
afterEach(() => {
  unmount()
  client.clear()
})

it("does not refresh chats for a replayed message they already have", async () => {
  await open("recent", ["p0", "p1"])
  expect(stale()).toBe(false)
  await answering("recent", () => {
    document.dispatchEvent(new Event("visibilitychange"))
  })
  expect(stale()).toBe(false)
})

it("refreshes chats for a replayed message they are missing", async () => {
  await open("recent", ["p0"])
  await vi.waitFor(() => expect(stale()).toBe(true))
})

it("refreshes chats for a new message", async () => {
  await open("new", ["p0"])
  await vi.waitFor(() => expect(stale()).toBe(true))
})
