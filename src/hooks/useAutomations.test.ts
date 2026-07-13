import { beforeEach, describe, expect, it, vi } from "vitest"

const mocks = vi.hoisted(() => ({
  activeGraph: {
    alias: "main",
    kgID: "",
    status: "main",
    ready: true,
  },
  listAutomations: vi.fn(),
}))

vi.mock("@tanstack/solid-query", () => ({
  useMutation: vi.fn(),
  useQuery: (factory: () => unknown) => factory(),
  useQueryClient: vi.fn(),
}))

vi.mock("@/hooks/useActiveGraph", () => ({
  useActiveGraphState: () => () => mocks.activeGraph,
}))

vi.mock("@/hooks/useAuth", () => ({
  useAuth: () => ({ user: () => ({ uid: "user-1" }) }),
}))

vi.mock("@/api/automations", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/api/automations")>()
  return { ...actual, listAutomations: mocks.listAutomations }
})

import { useAutomationsList } from "./useAutomations"

interface CapturedQuery {
  queryKey: unknown[]
  queryFn: () => Promise<unknown>
  enabled: boolean
}

const query = (): CapturedQuery =>
  useAutomationsList() as unknown as CapturedQuery

beforeEach(() => {
  mocks.listAutomations.mockReset()
  mocks.listAutomations.mockResolvedValue({ ok: { automations: [] } })
  Object.assign(mocks.activeGraph, {
    alias: "main",
    kgID: "",
    status: "main",
    ready: true,
  })
})

describe("useAutomationsList workspace scope", () => {
  it("keeps unresolved workspace aliases off the main query", () => {
    Object.assign(mocks.activeGraph, {
      alias: "company-alpha",
      kgID: "",
      status: "loading",
      ready: false,
    })

    const options = query()

    expect(options.enabled).toBe(false)
    expect(options.queryKey).toEqual([
      "automations",
      "pending:company-alpha",
      "user-1",
    ])
  })

  it("uses the historical endpoint for Main", () => {
    const options = query()

    expect(options.enabled).toBe(true)
    expect(options.queryKey).toEqual(["automations", "", "user-1"])
  })

  it("keys and requests a resolved workspace by kg_id", () => {
    Object.assign(mocks.activeGraph, {
      alias: "company-alpha",
      kgID: "app_company alpha_owner",
      status: "resolved",
      ready: true,
    })

    const options = query()

    expect(options.enabled).toBe(true)
    expect(options.queryKey).toEqual([
      "automations",
      "app_company alpha_owner",
      "user-1",
    ])
  })

  it("keeps a request bound to the workspace captured in its cache key", async () => {
    Object.assign(mocks.activeGraph, {
      alias: "company-alpha",
      kgID: "app_company-alpha_owner",
      status: "resolved",
      ready: true,
    })
    const options = query()

    Object.assign(mocks.activeGraph, {
      alias: "company-beta",
      kgID: "app_company-beta_owner",
    })
    await options.queryFn()

    expect(options.queryKey).toEqual([
      "automations",
      "app_company-alpha_owner",
      "user-1",
    ])
    expect(mocks.listAutomations).toHaveBeenCalledWith(
      "user-1",
      "app_company-alpha_owner"
    )
  })
})
