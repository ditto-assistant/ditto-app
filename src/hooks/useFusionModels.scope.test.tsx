import { flush } from "solid-js"
import { fireEvent, render, screen, waitFor } from "@solidjs/testing-library"
import { QueryClient, QueryClientProvider } from "@tanstack/solid-query"
import { createSignal } from "solid-js"
import { expect, it, vi } from "vitest"
const mocks = vi.hoisted(() => ({
  update: vi.fn(),
  actor: { uid: "member" } as { uid: string } | null,
}))
vi.mock("@/api/fusion", async (original) => ({
  ...(await original<typeof import("@/api/fusion")>()),
  updateFusionSelection: mocks.update,
}))
vi.mock("@/hooks/useAuth", () => ({
  useAuth: () => ({ user: () => mocks.actor }),
}))
vi.mock("@/lib/useDittoQuery", () => ({
  useDittoQuery: () => ({
    isLoading: false,
    isPending: false,
    isSuccess: true,
    data: { models: ["provider/model"], enabled: false },
  }),
}))
import { useFusionModels } from "./useFusionModels"
it("captures the authorizing space before async mutation work and keeps the actor-global cache", async () => {
  const [scope, setScope] = createSignal<string | undefined>("org-one-space")
  const client = new QueryClient({
    defaultOptions: { queries: { retry: false } },
  })
  mocks.update.mockImplementation(async (selection) => selection)
  function Controls() {
    const fusion = useFusionModels(scope, () => true)
    return (
      <button onClick={() => fusion.setEnabled(true)}>Enable Fusion</button>
    )
  }
  render(() => (
    <QueryClientProvider client={client}>
      <Controls />
    </QueryClientProvider>
  ))
  fireEvent.click(screen.getByRole("button", { name: "Enable Fusion" }))
  setScope("org-two-space")
  flush()
  const originalActor = mocks.actor
  mocks.actor = { uid: "incoming" }
  await waitFor(() =>
    expect(mocks.update).toHaveBeenCalledWith(
      { models: ["provider/model"], enabled: true },
      "org-one-space",
      originalActor
    )
  )
  expect(client.getQueryData(["fusion-models", "member"])).toEqual({
    models: ["provider/model"],
    enabled: true,
  })
  expect(client.getQueryData(["fusion-models", "incoming"])).toBeUndefined()
})

it("does not report an unauthenticated Fusion toggle as applied", () => {
  mocks.actor = null
  mocks.update.mockClear()
  const client = new QueryClient()
  let toggle: (slug: string) => boolean | undefined = () => true
  function Controls() {
    const fusion = useFusionModels(undefined, () => true)
    toggle = fusion.toggleModel
    return null
  }
  render(() => (
    <QueryClientProvider client={client}>
      <Controls />
    </QueryClientProvider>
  ))
  expect(toggle("another/model")).toBeUndefined()
  expect(toggle("provider/model")).toBeUndefined()
  expect(mocks.update).not.toHaveBeenCalled()
  expect(client.getQueryData(["fusion-models", "member"])).toBeUndefined()
})
