import { render, waitFor } from "@solidjs/testing-library"
import { QueryClient, QueryClientProvider } from "@tanstack/solid-query"
import { createSignal } from "solid-js"
import { expect, it, vi } from "vitest"
const update = vi.hoisted(() => vi.fn())
vi.mock("@/api/fusion", async (original) => ({
  ...(await original<typeof import("@/api/fusion")>()),
  updateFusionSelection: update,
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
it("blocks every Fusion writer while entitlement is unresolved or restricted and allows it after resolution", async () => {
  const [canWrite, setCanWrite] = createSignal(false)
  const client = new QueryClient()
  let fusion: ReturnType<typeof useFusionModels> | undefined
  render(() => (
    <QueryClientProvider client={client}>
      {(() => {
        fusion = useFusionModels(canWrite)
        return null
      })()}
    </QueryClientProvider>
  ))
  expect(fusion!.setModels(["another/model"])).toBe(false)
  expect(fusion!.setEnabled(true)).toBe(false)
  expect(fusion!.toggleModel("another/model")).toBe(false)
  expect(fusion!.toggleModel("provider/model")).toBe(false)
  expect(update).not.toHaveBeenCalled()
  setCanWrite(true)
  fusion!.setEnabled(true)
  await waitFor(() => expect(update).toHaveBeenCalledOnce())
})
