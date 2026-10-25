import { cleanup, renderHook } from "@solidjs/testing-library"
import { QueryClient, QueryClientProvider } from "@tanstack/solid-query"
import { afterEach, describe, expect, it, vi } from "vitest"

const mocks = vi.hoisted(() => {
  const state = {
    createDedicatedGraph: vi.fn(),
    toastSuccess: vi.fn(),
    useDittoQuery: vi.fn(),
  }
  return state
})

vi.mock("@/lib/useDittoQuery", () => ({
  useDittoQuery: mocks.useDittoQuery,
}))

vi.mock("@/hooks/useAuth", () => ({
  useAuth: () => ({ user: () => ({ uid: "space-owner" }) }),
}))
vi.mock("@/lib/toast", () => ({
  toast: { success: mocks.toastSuccess, error: vi.fn() },
}))
vi.mock("@/api/appStore", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/api/appStore")>()),
  createDedicatedGraph: mocks.createDedicatedGraph,
}))

import { useCreateSpace } from "./useAppStore"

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
    const { result } = renderHook(() => useCreateSpace(), {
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
