import { cleanup, render, waitFor } from "@solidjs/testing-library"
import { QueryClient, QueryClientProvider } from "@tanstack/solid-query"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import {
  DEFAULT_MODEL_POLICY,
  type ModelPolicy,
  type ModelPolicyResponse,
} from "@/api/modelPolicy"
import { modelPolicyQueryKey } from "./modelPolicyKeys"
import { useModelPolicy } from "./useModelPolicy"

const mocks = vi.hoisted(() => ({
  fetchModelPolicy: vi.fn(),
  putModelPolicy: vi.fn(),
  deleteModelPolicy: vi.fn(),
  legacy: {
    mainModel: "openai/gpt-5.6-luna",
    reasoningEffort: "medium" as
      | ""
      | "minimal"
      | "low"
      | "medium"
      | "high"
      | "xhigh",
    fusionEnabled: false,
    fusionModels: [] as string[],
  },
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
    get preferences() {
      return {
        mainModel: mocks.legacy.mainModel,
        reasoningEffort: mocks.legacy.reasoningEffort,
        memory: { shortTermMemoryCount: 15 },
      }
    },
  }),
}))

vi.mock("@/hooks/useFusionModels", () => ({
  useFusionModels: () => ({
    enabled: () => mocks.legacy.fusionEnabled,
    models: () => mocks.legacy.fusionModels,
  }),
}))

function response(
  agentId: string,
  policy = { ...DEFAULT_MODEL_POLICY, model: "openai/gpt-5.5" }
): ModelPolicyResponse {
  return {
    agentId,
    policy,
    inherited: agentId !== "main",
    source: agentId === "main" ? "main" : "agent",
  }
}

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
    mocks.legacy.mainModel = "openai/gpt-5.6-luna"
    mocks.legacy.reasoningEffort = "medium"
    mocks.legacy.fusionEnabled = false
    mocks.legacy.fusionModels = []
  })

  afterEach(() => {
    cleanup()
    queryClient.clear()
  })

  function renderHook(agentId = "main") {
    let result!: ReturnType<typeof useModelPolicy>
    const Harness = () => {
      result = useModelPolicy(() => agentId)
      return null
    }
    render(() => (
      <QueryClientProvider client={queryClient}>
        <Harness />
      </QueryClientProvider>
    ))
    return () => result
  }

  it("falls back to the legacy Main preferences while the endpoint is pending", async () => {
    let resolve!: (value: ModelPolicyResponse) => void
    mocks.fetchModelPolicy.mockReturnValue(
      new Promise<ModelPolicyResponse>((r) => (resolve = r))
    )
    mocks.legacy.fusionEnabled = true
    mocks.legacy.fusionModels = ["a", "b"]
    const hook = renderHook()

    expect(hook().isPending()).toBe(true)
    expect(hook().policy()).toEqual({
      ...DEFAULT_MODEL_POLICY,
      mode: "fusion",
      model: "openai/gpt-5.6-luna",
      fusionModels: ["a", "b"],
    })

    resolve(response("main"))
    await waitFor(() => expect(hook().isPending()).toBe(false))
    expect(hook().policy().model).toBe("openai/gpt-5.5")
    expect(mocks.fetchModelPolicy).toHaveBeenCalledWith("main")
  })

  it("keeps a key-only change to the policy row: no refetch, no legacy churn", async () => {
    // Every extra round trip and cache write re-renders the picker, which is
    // what made the "All keys" toggle feel laggy: one tap used to cost a PUT,
    // a confirming GET and a user-profile refetch.
    mocks.fetchModelPolicy.mockResolvedValue(response("main"))
    const user = {
      preferences: {
        preferredModels: { mainModel: "openai/gpt-5.5" },
        reasoningEffort: "medium",
      },
    }
    queryClient.setQueryData(["user", "user-1"], user)
    mocks.putModelPolicy.mockImplementation(
      async (_agentId: string, policy: ModelPolicy) => response("main", policy)
    )
    const hook = renderHook()
    await waitFor(() => expect(hook().isPending()).toBe(false))
    const fetchesAfterLoad = mocks.fetchModelPolicy.mock.calls.length

    hook().update({ keyMode: "custom", keyProviders: ["openai"] })
    await waitFor(() => expect(hook().isSaving()).toBe(false))
    await waitFor(() =>
      expect(hook().policy().keyProviders).toEqual(["openai"])
    )

    expect(mocks.putModelPolicy).toHaveBeenCalledTimes(1)
    expect(mocks.fetchModelPolicy.mock.calls.length).toBe(fetchesAfterLoad)
    expect(queryClient.getQueryData(["user", "user-1"])).toBe(user)

    // A model change still mirrors and revalidates the legacy caches.
    hook().update({ model: "openai/gpt-6-astra" })
    await waitFor(() =>
      expect(
        (queryClient.getQueryData(["user", "user-1"]) as typeof user)
          .preferences.preferredModels.mainModel
      ).toBe("openai/gpt-6-astra")
    )
  })

  it("updates optimistically, PUTs the whole policy and mirrors Main into the legacy caches", async () => {
    mocks.fetchModelPolicy.mockResolvedValue(response("main"))
    queryClient.setQueryData(["user", "user-1"], {
      preferences: {
        preferredModels: { mainModel: "openai/gpt-5.5" },
        reasoningEffort: "medium",
      },
    })
    queryClient.setQueryData(["fusion-models", "user-1"], {
      models: [],
      enabled: false,
    })
    let resolvePut!: (value: ModelPolicyResponse) => void
    mocks.putModelPolicy.mockReturnValue(
      new Promise<ModelPolicyResponse>((r) => (resolvePut = r))
    )
    const hook = renderHook()
    await waitFor(() => expect(hook().isPending()).toBe(false))

    hook().update({ model: "anthropic/claude-opus-5", routingMode: "fast" })

    // onMutate awaits cancelQueries before writing the optimistic policy.
    await waitFor(() =>
      expect(hook().policy().model).toBe("anthropic/claude-opus-5")
    )
    expect(hook().isSaving()).toBe(true)
    expect(hook().policy().routingMode).toBe("fast")
    expect(hook().pendingModel()).toBe("anthropic/claude-opus-5")
    expect(mocks.putModelPolicy).toHaveBeenCalledWith(
      "main",
      expect.objectContaining({
        model: "anthropic/claude-opus-5",
        routingMode: "fast",
        reasoningEffort: "medium",
      })
    )
    const user = queryClient.getQueryData<{
      preferences: { preferredModels: { mainModel: string } }
    }>(["user", "user-1"])
    expect(user?.preferences.preferredModels.mainModel).toBe(
      "anthropic/claude-opus-5"
    )

    resolvePut(
      response("main", {
        ...DEFAULT_MODEL_POLICY,
        model: "anthropic/claude-opus-5",
        routingMode: "fast",
      })
    )
    await waitFor(() => expect(hook().isSaving()).toBe(false))
    expect(hook().pendingModel()).toBeUndefined()
  })

  it("ignores no-op updates", async () => {
    mocks.fetchModelPolicy.mockResolvedValue(response("main"))
    const hook = renderHook()
    await waitFor(() => expect(hook().isPending()).toBe(false))
    hook().update({ model: "openai/gpt-5.5" })
    expect(mocks.putModelPolicy).not.toHaveBeenCalled()
  })

  it("rolls back the optimistic policy when the PUT fails", async () => {
    mocks.fetchModelPolicy.mockResolvedValue(response("main"))
    mocks.putModelPolicy.mockRejectedValue(new Error("boom"))
    const errorSpy = vi.spyOn(console, "error").mockImplementation(() => {})
    const hook = renderHook()
    await waitFor(() => expect(hook().isPending()).toBe(false))

    hook().update({ model: "anthropic/claude-opus-5" })
    await waitFor(() => expect(mocks.putModelPolicy).toHaveBeenCalled())
    await waitFor(() => expect(hook().isSaving()).toBe(false))
    expect(hook().policy().model).toBe("openai/gpt-5.5")
    errorSpy.mockRestore()
  })

  it("resets an agent override with DELETE and never resets Main", async () => {
    mocks.fetchModelPolicy.mockResolvedValue(
      response("agent-1", { ...DEFAULT_MODEL_POLICY, model: "x" })
    )
    mocks.deleteModelPolicy.mockResolvedValue({
      ...response("agent-1"),
      inherited: true,
      source: "main",
    })
    const agentHook = renderHook("agent-1")
    await waitFor(() => expect(agentHook().isPending()).toBe(false))
    expect(agentHook().agentId()).toBe("agent-1")
    expect(
      queryClient.getQueryData(modelPolicyQueryKey("user-1", "agent-1"))
    ).toBeDefined()

    agentHook().reset()
    await waitFor(() =>
      expect(mocks.deleteModelPolicy).toHaveBeenCalledWith("agent-1")
    )
    await waitFor(() => expect(agentHook().inherited()).toBe(true))
    cleanup()

    mocks.fetchModelPolicy.mockResolvedValue(response("main"))
    const mainHook = renderHook("main")
    await waitFor(() => expect(mainHook().isPending()).toBe(false))
    mainHook().reset()
    expect(mocks.deleteModelPolicy).toHaveBeenCalledTimes(1)
  })

  it("treats an empty agent id as Main", () => {
    mocks.fetchModelPolicy.mockResolvedValue(response("main"))
    const hook = renderHook("")
    expect(hook().agentId()).toBe("main")
  })
})
