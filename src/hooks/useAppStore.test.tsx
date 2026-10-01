import { cleanup, renderHook } from "@solidjs/testing-library"
import { QueryClient, QueryClientProvider } from "@tanstack/solid-query"
import { createRoot, createSignal } from "solid-js"
import { afterEach, describe, expect, it, vi } from "vitest"

type CompanyGraphsQueryOptions = {
  queryKey: () => readonly unknown[]
  url: () => string
  enabled: () => boolean
}

const mocks = vi.hoisted(() => {
  const state = {
    createDedicatedGraph: vi.fn(),
    toastSuccess: vi.fn(),
    options: undefined as CompanyGraphsQueryOptions | undefined,
    useDittoQuery: vi.fn((options: CompanyGraphsQueryOptions) => {
      state.options = options
      return {
        data: undefined,
        isLoading: false,
        isPending: false,
      }
    }),
  }
  return state
})

vi.mock("@/lib/useDittoQuery", () => ({
  useDittoQuery: mocks.useDittoQuery,
}))

vi.mock("@/hooks/useAuth", () => ({
  useAuth: () => ({ user: () => ({ uid: "space-owner" }) }),
}))
vi.mock("sonner-solid", () => ({
  toast: { success: mocks.toastSuccess, error: vi.fn() },
}))
vi.mock("@/api/appStore", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/api/appStore")>()),
  createDedicatedGraph: mocks.createDedicatedGraph,
}))

import { useCompanyGraphs, useCreateDedicatedGraph } from "./useAppStore"

afterEach(() => cleanup())

describe("Space creation", () => {
  it("confirms Space creation while preserving the user's name and parent graph", async () => {
    const client = new QueryClient({
      defaultOptions: { mutations: { retry: false } },
    })
    mocks.createDedicatedGraph.mockResolvedValue({
      ok: { appID: "child-space" },
      err: null,
    })
    const { result } = renderHook(() => useCreateDedicatedGraph(), {
      wrapper: (props) => (
        <QueryClientProvider client={client}>
          {props.children}
        </QueryClientProvider>
      ),
    })

    await result.mutateAsync({
      name: "Ditto research",
      parentGroupId: "parent-graph",
    })

    expect(mocks.createDedicatedGraph).toHaveBeenCalledWith("Ditto research", {
      parentAppID: undefined,
      parentGroupId: "parent-graph",
      companyId: undefined,
    })
    expect(mocks.toastSuccess).toHaveBeenCalledWith("Space created")
  })
})

describe("useCompanyGraphs", () => {
  it("keeps the company id reactive for delayed settings graph resolution", () => {
    createRoot((dispose) => {
      const [companyId, setCompanyId] = createSignal("")

      useCompanyGraphs(companyId)

      const options = mocks.options
      expect(options).toBeDefined()
      if (!options) throw new Error("useDittoQuery was not called")

      expect(options.queryKey()).toEqual(["companyGraphs", ""])
      expect(options.enabled()).toBe(false)

      setCompanyId("omni aura")

      expect(options.queryKey()).toEqual(["companyGraphs", "omni aura"])
      expect(options.url()).toBe("/api/v5/companies/omni%20aura/graphs")
      expect(options.enabled()).toBe(true)

      dispose()
    })
  })
})
