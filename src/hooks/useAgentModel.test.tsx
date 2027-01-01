import { QueryClient, QueryClientProvider } from "@tanstack/solid-query"
import { render, waitFor } from "@solidjs/testing-library"
import { createSignal, flush } from "solid-js"
import { beforeEach, describe, expect, it, vi } from "vitest"
import {
  type AgentModelTarget,
  useAgentModel,
  useSaveAgentModel,
} from "@/hooks/useAgentModel"

const server = vi.hoisted(() => ({
  models: {} as Record<string, string>,
  puts: [] as string[],
  fail: false,
  gate: undefined as Promise<void> | undefined,
}))

vi.mock("@/hooks/useAuth", () => ({
  useAuth: () => ({ user: () => ({ uid: "u1" }) }),
}))
vi.mock("@/hooks/useChatAgents", () => ({
  CHAT_AGENTS_QUERY_KEY: "chatAgents",
}))

async function respond(url: string, init: RequestInit = {}) {
  const id = url.match(/chat-(?:threads|agents)\/([^/]+)\/model/)![1]
  const method = init.method ?? "GET"
  if (method !== "GET") {
    const model = init.body ? JSON.parse(String(init.body)).model : ""
    server.puts.push(model)
    await server.gate
    if (server.fail) return new Response("{}", { status: 500 })
    server.models[id] = model
  }
  const agentModel = server.models[id] ?? ""
  return new Response(
    JSON.stringify({
      model: agentModel || "ditto/auto",
      accountModel: "ditto/auto",
      agentModel,
      source: agentModel ? "agent" : "account",
      agentId: id,
      kgId: "",
    }),
    { headers: { "Content-Type": "application/json" } }
  )
}
vi.mock("@/lib/fetch", () => ({
  fetchWithDittoHeaders: (url: string, init?: RequestInit) =>
    respond(url, init),
  fetchWithDittoHeadersForUser: (
    _user: unknown,
    url: string | ((uid: string) => string),
    init?: RequestInit
  ) => respond(typeof url === "function" ? url("u1") : url, init),
}))

const [target, setTarget] = createSignal<AgentModelTarget | null>(null)
let model: ReturnType<typeof useAgentModel>
let save: ReturnType<typeof useSaveAgentModel>

function mount() {
  const client = new QueryClient({
    defaultOptions: { queries: { retry: false } },
  })
  const Probe = () => {
    model = useAgentModel(target)
    save = useSaveAgentModel(target)
    return <p>{model.ownModel() ?? "account"}</p>
  }
  return render(() => (
    <QueryClientProvider client={client}>
      <Probe />
    </QueryClientProvider>
  ))
}

describe("useAgentModel", () => {
  beforeEach(() => {
    server.models = { a: "ditto/auto-thorough" }
    server.puts = []
    server.fail = false
    server.gate = undefined
    setTarget({ threadId: "a", kgId: "" })
    flush()
  })

  it("follows the open chat's agent", async () => {
    const { container } = mount()
    await waitFor(() =>
      expect(container).toHaveTextContent("ditto/auto-thorough")
    )
    setTarget({ threadId: "b", kgId: "" })
    flush()
    await waitFor(() => expect(container).toHaveTextContent("account"))
    await waitFor(() => expect(model.isLoading()).toBe(false))
    setTarget(null)
    flush()
    expect(model.view()).toBeUndefined()
  })

  it("keeps the last of several quick picks, saved in order", async () => {
    const { container } = mount()
    await waitFor(() =>
      expect(container).toHaveTextContent("ditto/auto-thorough")
    )
    let open = () => {}
    server.gate = new Promise((resolve) => (open = resolve))
    const first = save("ditto/auto")
    const second = save("ditto/auto-balanced")
    await waitFor(() =>
      expect(container).toHaveTextContent("ditto/auto-balanced")
    )
    expect(server.puts).toEqual(["ditto/auto"])
    open()
    await Promise.all([first, second])
    expect(server.puts).toEqual(["ditto/auto", "ditto/auto-balanced"])
    await waitFor(() =>
      expect(container).toHaveTextContent("ditto/auto-balanced")
    )
  })

  it("goes back to the old model when a save fails", async () => {
    const { container } = mount()
    await waitFor(() =>
      expect(container).toHaveTextContent("ditto/auto-thorough")
    )
    server.fail = true
    await expect(save("ditto/auto")).rejects.toThrow()
    await waitFor(() =>
      expect(container).toHaveTextContent("ditto/auto-thorough")
    )
  })

  it("refuses a save before the agent's model has loaded", async () => {
    mount()
    await expect(save("ditto/auto")).rejects.toThrow()
    expect(server.puts).toEqual([])
  })
})
