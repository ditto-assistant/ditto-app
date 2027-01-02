import { cleanup, render, waitFor } from "@solidjs/testing-library"
import { QueryClient, QueryClientProvider } from "@tanstack/solid-query"
import { afterEach, expect, it, vi } from "vitest"

const mocks = vi.hoisted(() => ({ mergeSpace: vi.fn() }))
vi.mock("@/api/spaceMerge", async (original) => ({
  ...(await original<typeof import("@/api/spaceMerge")>()),
  mergeSpace: mocks.mergeSpace,
}))
vi.mock("@/hooks/useAuth", () => ({
  useAuth: () => ({ user: () => ({ uid: "me" }) }),
}))

import { useMergeSpace } from "./useSpaceMerge"

afterEach(cleanup)

it("stops saying the merge runs once it is done, while lists still refresh", async () => {
  const client = new QueryClient()
  let refreshed = () => {}
  const refresh = vi
    .spyOn(client, "invalidateQueries")
    .mockReturnValue(new Promise<void>((resolve) => (refreshed = resolve)))
  let finish = (_: unknown) => {}
  mocks.mergeSpace.mockImplementation((_input, options) => {
    options.onQueued()
    return new Promise((resolve) => (finish = resolve))
  })
  let hook!: ReturnType<typeof useMergeSpace>
  const Probe = () => {
    hook = useMergeSpace()
    return null
  }
  render(() => (
    <QueryClientProvider client={client}>
      <Probe />
    </QueryClientProvider>
  ))
  const done = hook.mutation.mutate({
    sourceAppID: "big",
    into: "main",
    confirmName: "Big",
    sourceName: "Big",
  })
  await waitFor(() => expect(hook.queued()).toBe(true))
  finish({ ok: { target: { main: true, kgId: "kg" }, moved: {} } })
  await waitFor(() => expect(refresh).toHaveBeenCalled())
  await waitFor(() => expect(hook.queued()).toBe(false))
  expect(hook.mutation.isPending).toBe(true)
  refreshed()
  await done
})
