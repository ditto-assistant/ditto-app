import { beforeEach, describe, expect, it, vi } from "vitest"

const mocks = vi.hoisted(() => ({
  activeGraph: {
    alias: "main",
    kgID: "",
    status: "main",
    ready: true,
  },
  listAutomations: vi.fn(),
  createAutomation: vi.fn(),
  pauseAutomation: vi.fn(),
  queryClient: {
    invalidateQueries: vi.fn(),
    setQueryData: vi.fn(),
  },
}))

vi.mock("@tanstack/solid-query", () => ({
  useMutation: (factory: () => unknown) => factory(),
  useQuery: (factory: () => unknown) => factory(),
  useQueryClient: () => mocks.queryClient,
}))

vi.mock("sonner-solid", () => ({
  toast: { success: vi.fn(), error: vi.fn() },
}))

vi.mock("@/lib/analytics", () => ({ track: vi.fn() }))

vi.mock("@/hooks/useActiveGraph", () => ({
  useActiveGraphState: () => () => mocks.activeGraph,
}))

vi.mock("@/hooks/useAuth", () => ({
  useAuth: () => ({ user: () => ({ uid: "user-1" }) }),
}))

vi.mock("@/api/automations", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/api/automations")>()
  return {
    ...actual,
    listAutomations: mocks.listAutomations,
    createAutomation: mocks.createAutomation,
    pauseAutomation: mocks.pauseAutomation,
  }
})

import {
  useAutomationByKey,
  useAutomationsList,
  useCreateAutomation,
  useSetAutomationEnabled,
} from "./useAutomations"

interface CapturedQuery {
  queryKey: unknown[]
  queryFn: () => Promise<unknown>
  enabled: boolean
  staleTime?: number
}

interface CapturedMutation<TData, TVariables> {
  mutationFn: (variables: TVariables) => Promise<TData>
  onSuccess: (data: TData, variables: TVariables) => void
}

const query = (): CapturedQuery =>
  useAutomationsList() as unknown as CapturedQuery

beforeEach(() => {
  mocks.listAutomations.mockReset()
  mocks.listAutomations.mockResolvedValue({ ok: { automations: [] } })
  mocks.createAutomation.mockReset()
  mocks.pauseAutomation.mockReset()
  mocks.queryClient.invalidateQueries.mockReset()
  mocks.queryClient.setQueryData.mockReset()
  Object.assign(mocks.activeGraph, {
    alias: "main",
    kgID: "",
    status: "main",
    ready: true,
  })
})

describe("automation proposal cache persistence", () => {
  const created = {
    id: "automation-1",
    enabled: true,
  }

  it("always revalidates a cached by-key miss when the card remounts", () => {
    const options = useAutomationByKey(
      () => "call-1"
    ) as unknown as CapturedQuery

    expect(options.queryKey).toEqual(["automation-by-key", "call-1", "user-1"])
    expect(options.staleTime).toBe(0)
  })

  it("replaces a cached by-key miss after creation", async () => {
    mocks.createAutomation.mockResolvedValue({ ok: created })
    const mutation = useCreateAutomation() as unknown as CapturedMutation<
      typeof created,
      { name: string; idempotencyKey?: string }
    >
    const spec = { name: "Daily digest", idempotencyKey: "call-1" }

    const result = await mutation.mutationFn(spec)
    mutation.onSuccess(result, spec)

    expect(mocks.queryClient.setQueryData).toHaveBeenCalledWith(
      ["automation-by-key", "call-1", "user-1"],
      created
    )
  })

  it("retains the disabled entity in the by-key cache after cancellation", async () => {
    const cancelled = { ...created, enabled: false }
    mocks.pauseAutomation.mockResolvedValue({ ok: cancelled })
    const mutation = useSetAutomationEnabled() as unknown as CapturedMutation<
      typeof cancelled,
      { id: string; enabled: boolean; idempotencyKey?: string }
    >
    const variables = {
      id: "automation-1",
      enabled: false,
      idempotencyKey: "call-1",
    }

    const result = await mutation.mutationFn(variables)
    mutation.onSuccess(result, variables)

    expect(mocks.queryClient.setQueryData).toHaveBeenCalledWith(
      ["automation-by-key", "call-1", "user-1"],
      cancelled
    )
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
