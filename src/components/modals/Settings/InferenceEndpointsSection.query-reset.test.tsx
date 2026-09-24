/// <reference lib="dom" />
import {
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
} from "@solidjs/testing-library"
import {
  QueryClient,
  QueryClientProvider,
  useQuery,
} from "@tanstack/solid-query"
import { createSignal, Suspense } from "solid-js"
import { afterEach, beforeEach, expect, it, vi } from "vitest"
import InferenceEndpointsSection from "./InferenceEndpointsSection"
const [uid, setUID] = createSignal("endpoint-user")
const date = "2026-09-01T12:00:00Z"
const endpoint = {
  id: "e1",
  slug: "qa-endpoint",
  name: "QA endpoint",
  model: "openai/test",
  memoryDepth: 5,
  recallEnabled: true,
  recordEnabled: true,
  recordTrace: true,
  createdAt: date,
  updatedAt: date,
}
const session = {
  id: "s1",
  endpointId: "e1",
  sessionKey: "QA session",
  model: "test",
  turnCount: 4,
  firstSeenAt: date,
  lastSeenAt: date,
}
let payloads: Record<string, unknown>
let pending: Record<string, Promise<unknown>>
vi.mock("@/hooks/useAuth", () => ({
  useAuth: () => ({ user: () => ({ uid: uid() }), isLoading: () => false }),
}))
vi.mock("@/hooks/useAccessibleKnowledgeGraphs", () => ({
  useSelectedKgID: () => () => "",
}))
vi.mock("@/hooks/useActiveGraph", () => ({
  useActiveGraphKgID: () => () => "",
}))
vi.mock("@/hooks/usePlanTierName", () => ({
  usePlanTierName: () => () => "Legend",
}))
vi.mock("@/hooks/useThreads", () => ({
  useThreads: () => ({ setActiveThreadId: vi.fn() }),
}))
vi.mock("@/hooks/useModal", () => ({
  ModalId: { settings: "settings" },
  useModal: () => ({
    createCloseHandler: () => vi.fn(),
    getModalState: () => false,
  }),
}))
vi.mock("@/hooks/useConfirmationDialog", () => ({
  useConfirmationDialog: () => ({ showConfirmationDialog: vi.fn() }),
}))
vi.mock("@/components/agents/AgentActionsMenu", () => ({
  default: () => <span>Agent menu</span>,
}))
vi.mock("./InferenceIntegrations", () => ({
  default: () => <span>Integration snippets</span>,
}))
vi.mock("@/components/model-preferences/ModelPicker", () => ({
  ModelPicker: () => <input aria-label="Model search" />,
}))
vi.mock("@/lib/useDittoQuery", () => ({
  useDittoQuery: (opts: {
    queryKey: string | unknown[] | (() => unknown[])
    schema: { parse: (data: unknown) => unknown }
    enabled?: boolean | (() => boolean)
  }) =>
    useQuery(() => {
      const raw =
        typeof opts.queryKey === "function" ? opts.queryKey() : opts.queryKey
      const key = Array.isArray(raw) ? raw : [raw]
      const prefix = String(key[0])
      return {
        queryKey: [...key, uid()],
        queryFn: async () =>
          opts.schema.parse(
            await (pending[prefix] ?? Promise.resolve(payloads[prefix]))
          ),
        enabled:
          typeof opts.enabled === "function" ? opts.enabled() : opts.enabled,
        retry: false,
      }
    }),
}))
beforeEach(() => {
  setUID("endpoint-user")
  pending = {}
  payloads = {
    inferenceEndpoints: {
      baseUrl: "https://example.invalid/v1",
      endpoints: [endpoint],
    },
    companies: { companies: [] },
    chatAgents: { agents: [] },
    inferenceEndpointKeys: {
      keys: [
        { id: "k1", endpointId: "e1", name: "QA saved key", createdAt: date },
      ],
    },
    inferenceTools: {
      tools: [
        {
          name: "qa_tool",
          title: "QA tool",
          description: "Search files",
          kind: "tool",
          group: "files",
        },
      ],
    },
    inferenceSavings: {
      windowDays: 30,
      usdSaved: 1,
      usdBilled: 2,
      savedShare: 0.33,
      requests: 5,
      tokensSaved: 500,
      byStrategy: [
        {
          strategy: "tool_compression",
          usdSaved: 1,
          requests: 5,
          tokensSaved: 500,
        },
      ],
    },
    inferenceModelsSeen: {
      models: [
        {
          requested: "requested-qa-model",
          resolvedModel: "openai/test",
          count: 3,
        },
      ],
    },
    inferenceSessions: { sessions: [session] },
    inferenceTraces: {
      session,
      traces: [
        {
          id: "t1",
          sessionId: "s1",
          model: "qa-trace-model",
          turnIndex: 1,
          createdAt: date,
        },
      ],
    },
  }
})
afterEach(cleanup)
function mount() {
  const client = new QueryClient({
    defaultOptions: { queries: { retry: false }, mutations: { retry: false } },
  })
  render(() => (
    <QueryClientProvider client={client}>
      <Suspense fallback={<p>Unexpected outer fallback</p>}>
        <InferenceEndpointsSection />
      </Suspense>
    </QueryClientProvider>
  ))
  return client
}
async function reset(
  client: QueryClient,
  prefix: string,
  nodes: HTMLElement[],
  focus: HTMLElement
) {
  let resolve!: (data: unknown) => void
  pending[prefix] = new Promise((done) => {
    resolve = done
  })
  const promise = client.resetQueries({ queryKey: [prefix] })
  await waitFor(() =>
    expect(
      client
        .getQueryCache()
        .getAll()
        .find((q) => q.queryKey[0] === prefix && q.getObserversCount() > 0)
        ?.state
    ).toMatchObject({ status: "pending", fetchStatus: "fetching" })
  )
  nodes.forEach((n) => expect(n.isConnected).toBe(true))
  expect(document.activeElement).toBe(focus)
  expect(screen.queryByText("Unexpected outer fallback")).toBeNull()
  resolve(structuredClone(payloads[prefix]))
  await promise
  delete pending[prefix]
  await waitFor(() =>
    expect(
      client
        .getQueryCache()
        .getAll()
        .find((q) => q.queryKey[0] === prefix && q.getObserversCount() > 0)
        ?.state
    ).toMatchObject({ status: "success", fetchStatus: "idle" })
  )
  nodes.forEach((n) => expect(n.isConnected).toBe(true))
  expect(document.activeElement).toBe(focus)
}
it("retains saved key rows and an unsaved key draft through a delayed reset", async () => {
  const client = mount()
  await screen.findByText("QA endpoint")
  fireEvent.click(screen.getByRole("button", { name: "Keys" }))
  const row = await screen.findByText("QA saved key")
  const input = document.querySelector<HTMLInputElement>("#key-name-e1")!
  fireEvent.input(input, { target: { value: "unsaved key" } })
  input.focus()
  await reset(client, "inferenceEndpointKeys", [row, input], input)
  expect(input.value).toBe("unsaved key")
  client.setQueryData(
    ["inferenceEndpointKeys", "e1", uid()],
    { keys: [] },
    { updatedAt: Date.now() + 1 }
  )
  await waitFor(() => expect(row.isConnected).toBe(false))
  expect(input.value).toBe("unsaved key")
})
it("retains expanded session and trace nodes through separate delayed resets", async () => {
  const client = mount()
  await screen.findByText("QA endpoint")
  fireEvent.click(screen.getByRole("button", { name: "Traces" }))
  const sessionButton = await screen.findByRole("button", {
    name: /QA session/,
  })
  fireEvent.click(sessionButton)
  const trace = await screen.findByText(/qa-trace-model/)
  const download = screen.getByRole("button", { name: "Download trace" })
  download.focus()
  await reset(
    client,
    "inferenceSessions",
    [sessionButton, trace, download],
    download
  )
  await reset(
    client,
    "inferenceTraces",
    [sessionButton, trace, download],
    download
  )
  client.setQueryData(
    ["inferenceTraces", "s1", uid()],
    { session, traces: [] },
    { updatedAt: Date.now() + 1 }
  )
  await screen.findByText(/No raw traces/)
  expect(trace.isConnected).toBe(false)
})
it("retains savings, observed models and tool controls while an endpoint draft is focused", async () => {
  const client = mount()
  await screen.findByText("QA endpoint")
  fireEvent.click(screen.getByRole("button", { name: "Settings" }))
  const name = await screen.findByLabelText("Name")
  fireEvent.input(name, { target: { value: "unsaved endpoint" } })
  name.focus()
  const savings = await screen.findByTestId("inference-savings")
  const model = await screen.findByText("requested-qa-model")
  fireEvent.click(screen.getByRole("button", { name: /Server-side tools/ }))
  const tool = await screen.findByRole("button", { name: "qa_tool" })
  name.focus()
  await reset(client, "inferenceSavings", [name, savings, model, tool], name)
  await reset(client, "inferenceModelsSeen", [name, savings, model, tool], name)
  await reset(client, "inferenceTools", [name, savings, model, tool], name)
  expect(name).toHaveValue("unsaved endpoint")
})

it("discards an endpoint draft when a different account has the same shared endpoint", async () => {
  const client = mount()
  await screen.findByText("QA endpoint")
  fireEvent.click(screen.getByRole("button", { name: "Settings" }))
  const name = await screen.findByLabelText("Name")
  fireEvent.input(name, { target: { value: "private account draft" } })
  const current = client.getQueryData(["inferenceEndpoints", "endpoint-user"])
  client.setQueryData(["inferenceEndpoints", "other-user"], current)
  setUID("other-user")
  await waitFor(() =>
    expect(
      client.getQueryState(["inferenceEndpoints", "other-user"])?.status
    ).toBe("success")
  )
  expect(screen.queryByDisplayValue("private account draft")).toBeNull()
})
