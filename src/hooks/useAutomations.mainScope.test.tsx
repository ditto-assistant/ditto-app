import { cleanup, renderHook } from "@solidjs/testing-library"
import { QueryClient, QueryClientProvider } from "@tanstack/solid-query"
import { afterEach, describe, expect, it, vi } from "vitest"

const mocks = vi.hoisted(() => ({
  listAutomations: vi.fn(),
  graph: { ready: true, kgID: "", alias: "main" },
}))

vi.mock("@/hooks/useAuth", () => ({
  useAuth: () => ({ user: () => ({ uid: "automation-user" }) }),
}))
vi.mock("@/hooks/useActiveGraph", () => ({
  useActiveGraphState: () => () => mocks.graph,
}))
vi.mock("@/api/automations", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/api/automations")>()),
  listAutomations: mocks.listAutomations,
}))

import { useAutomationsList, useMainAutomationsList } from "./useAutomations"

afterEach(() => {
  cleanup()
  vi.clearAllMocks()
  mocks.graph = { ready: true, kgID: "", alias: "main" }
})

function setup() {
  const client = new QueryClient()
  renderHook(
    () => {
      useAutomationsList()
      useMainAutomationsList()
    },
    {
      wrapper: (props) => (
        <QueryClientProvider client={client}>
          {props.children}
        </QueryClientProvider>
      ),
    }
  )
  return client
}

describe("the main scope's automation lists", () => {
  it("share one request while the active workspace is main", async () => {
    mocks.listAutomations.mockResolvedValue({ ok: { automations: [] } })
    const client = setup()
    await vi.waitFor(() => expect(mocks.listAutomations).toHaveBeenCalled())
    await new Promise((resolve) => setTimeout(resolve, 0))
    expect(mocks.listAutomations).toHaveBeenCalledTimes(1)
    expect(
      client
        .getQueryCache()
        .getAll()
        .map((q) => q.queryKey)
    ).toEqual([["automations", "", "automation-user"]])
  })

  it("keeps its own entry while another workspace is active", async () => {
    mocks.graph = { ready: true, kgID: "app_company", alias: "company" }
    mocks.listAutomations.mockResolvedValue({ ok: { automations: [] } })
    const client = setup()
    await vi.waitFor(() =>
      expect(mocks.listAutomations).toHaveBeenCalledTimes(2)
    )
    expect(
      client
        .getQueryCache()
        .getAll()
        .map((q) => q.queryKey)
    ).toEqual(
      expect.arrayContaining([
        ["automations", "app_company", "automation-user"],
        ["automations", "main", "automation-user"],
      ])
    )
  })
})
