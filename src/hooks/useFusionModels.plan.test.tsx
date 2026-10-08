import { render, waitFor } from "@solidjs/testing-library"
import { QueryClient, QueryClientProvider } from "@tanstack/solid-query"
import { createSignal } from "solid-js"
import { expect, it, vi } from "vitest"
const { update, selection } = vi.hoisted(() => ({
  update: vi.fn(),
  selection: { models: ["provider/model"], enabled: false },
}))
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
    data: selection,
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
        fusion = useFusionModels(undefined, canWrite)
        return null
      })()}
    </QueryClientProvider>
  ))
  expect(fusion!.setModels(["another/model"])).toBe(false)
  expect(fusion!.setEnabled(true)).toBe(false)
  expect(fusion!.toggleModel("another/model")).toBeUndefined()
  expect(fusion!.toggleModel("provider/model")).toBeUndefined()
  expect(update).not.toHaveBeenCalled()
  setCanWrite(true)
  fusion!.setEnabled(true)
  await waitFor(() => expect(update).toHaveBeenCalledOnce())
})
it("reserves false for a full selection and performs no mutation", () => {
  update.mockClear()
  selection.models = Array.from({ length: 5 }, (_, index) => `model/${index}`)
  let fusion: ReturnType<typeof useFusionModels> | undefined
  render(() => (
    <QueryClientProvider client={new QueryClient()}>
      {(() => {
        fusion = useFusionModels(() => true)
        return null
      })()}
    </QueryClientProvider>
  ))
  expect(fusion!.toggleModel("another/model")).toBe(false)
  expect(update).not.toHaveBeenCalled()
})
