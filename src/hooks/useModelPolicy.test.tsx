import { cleanup, render, waitFor } from "@solidjs/testing-library"
import { QueryClient, QueryClientProvider } from "@tanstack/solid-query"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import {
  DEFAULT_MODEL_POLICY,
  type ModelPolicy,
  type ModelPolicyResponse,
} from "@/api/modelPolicy"
import { useModelPolicy } from "./useModelPolicy"

const mocks = vi.hoisted(() => ({
  fetchModelPolicy: vi.fn(),
  putModelPolicy: vi.fn(),
  deleteModelPolicy: vi.fn(),
}))

vi.mock("@/api/modelPolicy", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/api/modelPolicy")>()
  return {
    ...actual,
    fetchModelPolicy: mocks.fetchModelPolicy,
    putModelPolicy: mocks.putModelPolicy,
    deleteModelPolicy: mocks.deleteModelPolicy,
  }
})

vi.mock("@/hooks/useAuth", () => ({
  useAuth: () => ({ user: () => ({ uid: "user-1" }) }),
}))

vi.mock("@/hooks/useModelPreferences", () => ({
  useModelPreferences: () => ({
    preferences: {
      mainModel: "openai/gpt-6-luna",
      reasoningEffort: "medium",
    },
  }),
}))

vi.mock("@/hooks/useFusionModels", () => ({
  useFusionModels: () => ({
    enabled: () => false,
    models: () => [],
  }),
}))

const response = (policy: ModelPolicy): ModelPolicyResponse => ({
  agentId: "main",
  policy,
  inherited: false,
  source: "main",
})

describe("useModelPolicy", () => {
  let queryClient: QueryClient

  beforeEach(() => {
    vi.clearAllMocks()
    queryClient = new QueryClient({
      defaultOptions: {
        queries: { retry: false },
        mutations: { retry: false },
      },
    })
  })

  afterEach(() => {
    cleanup()
    queryClient.clear()
  })

  function renderHook() {
    let result!: ReturnType<typeof useModelPolicy>
    const Harness = () => {
      result = useModelPolicy(() => "main")
      return null
    }
    render(() => (
      <QueryClientProvider client={queryClient}>
        <Harness />
      </QueryClientProvider>
    ))
    return () => result
  }

  it("uses the current GPT-6 Luna fallback while policy loading is pending", async () => {
    let resolve!: (value: ModelPolicyResponse) => void
    mocks.fetchModelPolicy.mockReturnValue(
      new Promise<ModelPolicyResponse>((done) => (resolve = done))
    )
    const hook = renderHook()
    expect(hook().policy().model).toBe("openai/gpt-6-luna")
    resolve(response(DEFAULT_MODEL_POLICY))
    await waitFor(() => expect(hook().isPending()).toBe(false))
  })

  it("does not create an override from fallback values before policy loading completes", async () => {
    let resolve!: (value: ModelPolicyResponse) => void
    mocks.fetchModelPolicy.mockReturnValue(
      new Promise<ModelPolicyResponse>((done) => (resolve = done))
    )
    mocks.putModelPolicy.mockImplementation(
      async (_agentId: string, policy: ModelPolicy) => response(policy)
    )
    const hook = renderHook()

    hook().update({ routingMode: "fast" })
    expect(mocks.putModelPolicy).not.toHaveBeenCalled()

    resolve(response(DEFAULT_MODEL_POLICY))
    await waitFor(() => expect(hook().isPending()).toBe(false))
    hook().update({ routingMode: "fast" })
    await waitFor(() => expect(mocks.putModelPolicy).toHaveBeenCalledTimes(1))
  })

  it("serializes rapid whole-policy writes so a later field change cannot be lost", async () => {
    let serverPolicy = { ...DEFAULT_MODEL_POLICY }
    mocks.fetchModelPolicy.mockImplementation(async () =>
      response(serverPolicy)
    )
    const releases: Array<() => void> = []
    mocks.putModelPolicy.mockImplementation(
      (_agentId: string, policy: ModelPolicy) =>
        new Promise<ModelPolicyResponse>((resolve) => {
          releases.push(() => {
            serverPolicy = policy
            resolve(response(policy))
          })
        })
    )
    const hook = renderHook()
    await waitFor(() => expect(hook().isPending()).toBe(false))

    hook().update({ model: "anthropic/claude-sonnet-5" })
    await waitFor(() => expect(mocks.putModelPolicy).toHaveBeenCalledTimes(1))
    hook().update({ routingMode: "fast" })
    await waitFor(() =>
      expect(hook().policy()).toMatchObject({
        model: "anthropic/claude-sonnet-5",
        routingMode: "fast",
      })
    )
    expect(mocks.putModelPolicy).toHaveBeenCalledTimes(1)

    releases.shift()?.()
    await waitFor(() => expect(mocks.putModelPolicy).toHaveBeenCalledTimes(2))
    expect(mocks.putModelPolicy.mock.calls[1][1]).toMatchObject({
      model: "anthropic/claude-sonnet-5",
      routingMode: "fast",
    })
    releases.shift()?.()
    await waitFor(() => expect(hook().isSaving()).toBe(false))
    await waitFor(() =>
      expect(hook().policy()).toMatchObject({
        model: "anthropic/claude-sonnet-5",
        routingMode: "fast",
      })
    )
  })
})
