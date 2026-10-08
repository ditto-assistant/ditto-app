import { fireEvent, render, screen, waitFor } from "@solidjs/testing-library"
import { QueryClient, QueryClientProvider } from "@tanstack/solid-query"
import { createSignal } from "solid-js"
import { expect, it, vi } from "vitest"
const mocks = vi.hoisted(() => ({ update: vi.fn() }))
vi.mock("@/api/fusion", async (original) => ({
  ...(await original<typeof import("@/api/fusion")>()),
  updateFusionSelection: mocks.update,
}))
vi.mock("@/hooks/useAuth", () => ({
  useAuth: () => ({ user: () => ({ uid: "member" }) }),
}))
vi.mock("@/lib/useDittoQuery", () => ({
  useDittoQuery: () => ({
    isLoading: false,
    isPending: false,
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
    const fusion = useFusionModels(scope)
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
  await waitFor(() =>
    expect(mocks.update).toHaveBeenCalledWith(
      { models: ["provider/model"], enabled: true },
      "org-one-space"
    )
  )
  expect(client.getQueryData(["fusion-models", "member"])).toEqual({
    models: ["provider/model"],
    enabled: true,
  })
})
