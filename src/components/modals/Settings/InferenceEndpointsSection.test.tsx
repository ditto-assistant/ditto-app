/// <reference lib="dom" />
import { fireEvent, render, screen, waitFor } from "@solidjs/testing-library"
import { QueryClient, QueryClientProvider } from "@tanstack/solid-query"
import { createSignal, type JSX } from "solid-js"
import { beforeEach, describe, expect, it, vi } from "vitest"
import InferenceEndpointsSection from "./InferenceEndpointsSection"

const mocks = vi.hoisted(() => {
  const defaultSavings = {
    windowDays: 30,
    requests: 12,
    tokensSaved: 52000,
    usdSaved: 0.42,
    usdBilled: 1.08,
    savedShare: 0.28,
    byStrategy: [
      {
        strategy: "kind_route",
        requests: 4,
        tokensSaved: 2000,
        usdSaved: 0.02,
      },
      {
        strategy: "tool_compression",
        requests: 12,
        tokensSaved: 50000,
        usdSaved: 0.4,
      },
    ],
    sessionLongevity: {
      reclaimedContextTokens: 50000,
      estimatedTurnsAdded: 3,
      tokensPerTurn: 16000,
      estTokensPerTurn: 20000,
      observedTokensPerTurn: 16000,
      usingObserved: true,
      observedTurns: 20,
      observedSessions: 4,
      tracedTurns: 18,
      percentLonger: 15,
    },
  }
  return {
    showConfirmationDialog: vi.fn(),
    createEndpoint: vi.fn(),
    deleteEndpoint: vi.fn(),
    updateEndpoint: vi.fn(),
    endpoints: [] as unknown[],
    endpointSource: () => [] as unknown[],
    limit: -1,
    defaultSavings,
    savings: defaultSavings as Record<string, unknown>,
  }
})

vi.mock("lucide-solid", () => {
  const Icon = (props: JSX.SvgSVGAttributes<SVGSVGElement>) => (
    <svg {...props} />
  )
  return {
    ArrowRightLeft: Icon,
    Check: Icon,
    ChevronDown: Icon,
    ChevronRight: Icon,
    ClipboardCopy: Icon,
    Download: Icon,
    ExternalLink: Icon,
    GitMerge: Icon,
    KeyRound: Icon,
    MoreHorizontal: Icon,
    Plus: Icon,
    Search: Icon,
    Send: Icon,
    Server: Icon,
    Trash2: Icon,
    X: Icon,
  }
})

vi.mock("@/components/model-preferences/ModelPicker", () => ({
  ModelPicker: (props: { value: string; onSelect: (n: string) => void }) => (
    <input
      aria-label="model picker"
      value={props.value}
      onInput={(e) => props.onSelect(e.currentTarget.value)}
    />
  ),
}))

vi.mock("@/hooks/useAuth", () => ({
  useAuth: () => ({
    isLoading: () => false,
    user: () => ({ uid: "test-user" }),
  }),
}))

vi.mock("@/hooks/useConfirmationDialog", () => ({
  useConfirmationDialog: () => ({
    showConfirmationDialog: mocks.showConfirmationDialog,
    hideConfirmationDialog: vi.fn(),
  }),
}))

vi.mock("@/hooks/useHomeScreen", () => ({
  requestSettings: vi.fn(),
  setSettingsSurfaceTab: vi.fn(),
  mainSurface: () => "chat",
  returnFromSettings: vi.fn(),
  setMainSurface: vi.fn(),
}))

vi.mock("@/hooks/useModal", () => ({
  ModalId: { settings: "settings" },
  useModal: () => ({
    createCloseHandler: () => vi.fn(),
    getModalState: () => false,
  }),
}))

vi.mock("@/hooks/useThreads", () => ({
  useThreads: () => ({
    setActiveThreadId: vi.fn(),
  }),
}))

vi.mock("sonner-solid", () => ({
  toast: { success: vi.fn(), error: vi.fn() },
}))

vi.mock("@/hooks/usePlanTierName", () => ({
  usePlanTierName: () => () => "Hero",
}))

vi.mock("@/lib/analytics", () => ({
  track: vi.fn(),
  ANALYTICS_DOMAIN: "test",
}))

vi.mock("@/api/inferenceEndpoints", async (importOriginal) => {
  const actual =
    await importOriginal<typeof import("@/api/inferenceEndpoints")>()
  return {
    ...actual,
    createInferenceEndpoint: mocks.createEndpoint,
    deleteInferenceEndpoint: mocks.deleteEndpoint,
    updateInferenceEndpoint: mocks.updateEndpoint,
  }
})

vi.mock("@/lib/useDittoQuery", () => ({
  useDittoQuery: (opts: { url: string | (() => string) }) => ({
    get data() {
      const url = typeof opts.url === "function" ? opts.url() : opts.url
      if (url.endsWith("/keys")) return { keys: [] }
      if (url.endsWith("/sessions")) return { sessions: [] }
      if (url.endsWith("/tools")) return { tools: [] }
      if (url.endsWith("/models-seen")) return { models: [] }
      if (url.endsWith("/savings")) return mocks.savings
      if (url.includes("/traces")) return undefined
      return {
        baseUrl: "https://api.test/v1",
        endpoints: mocks.endpointSource(),
        limit: mocks.limit,
        used: mocks.endpoints.length,
      }
    },
    isLoading: false,
    isPending: false,
    isSuccess: true,
    isError: false,
    refetch: vi.fn(),
  }),
}))

function renderSection() {
  const client = new QueryClient({
    defaultOptions: { queries: { retry: false }, mutations: { retry: false } },
  })
  return render(() => (
    <QueryClientProvider client={client}>
      <InferenceEndpointsSection />
    </QueryClientProvider>
  ))
}

function renderReactiveSection(initial: unknown[]) {
  const client = new QueryClient({
    defaultOptions: { queries: { retry: false }, mutations: { retry: false } },
  })
  let setEndpoints!: (next: unknown[]) => void
  render(() => {
    const [endpoints, set] = createSignal(initial)
    setEndpoints = set
    mocks.endpointSource = endpoints
    return (
      <QueryClientProvider client={client}>
        <InferenceEndpointsSection />
      </QueryClientProvider>
    )
  })
  return setEndpoints
}

const orgEndpoint = {
  id: "e-org",
  slug: "team-ep",
  name: "Team endpoint",
  model: "openai/gpt-5.6-luna",
  kgId: "",
  systemPrompt: "",
  memoryDepth: 5,
  recallEnabled: true,
  recordEnabled: true,
  recordTrace: false,
  recordAttachments: true,
  streamGranularity: "tool",
  spendPeriod: "monthly",
  spendLimitTokens: null,
  spentTokens: 0,
  tools: [],
  aliases: {},
  modelRoutes: {},
  modelMode: "default",
  billingMode: "both",
  routingMode: "fast",
  companyId: "c1",
  createdByUid: "someone-else",
  accessPolicy: { mintKeys: "members", useKeys: "members", manage: "managers" },
  status: "active",
  activation: null,
  createdAt: new Date("2026-09-06T00:00:00Z"),
  updatedAt: new Date("2026-09-06T00:00:00Z"),
}

describe("InferenceEndpointsSection", () => {
  beforeEach(() => {
    vi.clearAllMocks()
    mocks.endpoints = []
    mocks.endpointSource = () => mocks.endpoints
    mocks.limit = -1
  })

  it("marks org-owned endpoints and keeps the editor read-only for non-managers", () => {
    mocks.endpoints = [orgEndpoint]
    renderSection()
    expect(screen.getByTestId("org-badge")).toBeInTheDocument()
    expect(screen.getByText(/keys: members/)).toBeInTheDocument()
    fireEvent.click(screen.getByRole("button", { name: /Settings/i }))
    expect(screen.getByTestId("org-readonly")).toBeInTheDocument()
    expect(screen.queryByLabelText("Provider preference")).toBeNull()
    expect(
      screen.getByRole("link", { name: /Manage in the developer console/ })
    ).toHaveAttribute("href", "https://developer.heyditto.ai/endpoints/e-org")
  })

  it("shows routing mode and the 'both' billing mode on a personal endpoint and saves them", async () => {
    mocks.endpoints = [
      { ...orgEndpoint, id: "e-me", slug: "my-ep", companyId: "" },
    ]
    mocks.updateEndpoint.mockResolvedValue({
      ok: { ...orgEndpoint, id: "e-me", companyId: "" },
    })
    renderSection()
    expect(screen.queryByTestId("org-badge")).toBeNull()
    fireEvent.click(screen.getByRole("button", { name: /Settings/i }))
    expect(screen.getByLabelText("Provider preference")).toHaveTextContent(
      /Fast/
    )
    expect(screen.getByLabelText("Provider routing")).toHaveTextContent(
      /My keys first/
    )
    fireEvent.click(screen.getByRole("button", { name: /^Save/ }))
    await waitFor(() => expect(mocks.updateEndpoint).toHaveBeenCalled())
    const [, input] = mocks.updateEndpoint.mock.calls[0]
    expect(input.routingMode).toBe("fast")
    expect(input.billingMode).toBe("both")
  })

  it("keeps an endpoint editor and its dirty name draft through an unchanged refetch", () => {
    const endpoint = {
      ...orgEndpoint,
      id: "e-me",
      slug: "my-ep",
      companyId: "",
    }
    const setEndpoints = renderReactiveSection([endpoint])
    fireEvent.click(screen.getByRole("button", { name: /Settings/i }))
    const name = screen.getByLabelText("Name") as HTMLInputElement
    const card = document.querySelector("[data-endpoint-slug='my-ep']")
    fireEvent.input(name, { target: { value: "Unsaved endpoint name" } })

    setEndpoints([{ ...endpoint }])

    expect(screen.getByLabelText("Name")).toBe(name)
    expect(name.value).toBe("Unsaved endpoint name")
    expect(document.querySelector("[data-endpoint-slug='my-ep']")).toBe(card)
  })

  it("merges a remote untouched field into a dirty editor before save", async () => {
    const endpoint = {
      ...orgEndpoint,
      id: "e-me",
      slug: "my-ep",
      companyId: "",
      tools: ["search_memories"],
    }
    mocks.updateEndpoint.mockResolvedValue({ ok: endpoint })
    const setEndpoints = renderReactiveSection([endpoint])
    fireEvent.click(screen.getByRole("button", { name: /Settings/i }))
    fireEvent.input(screen.getByLabelText("Name"), {
      target: { value: "Locally renamed" },
    })

    setEndpoints([{ ...endpoint, tools: ["search_memories", "web_search"] }])
    fireEvent.click(screen.getByRole("button", { name: /^Save/ }))

    await waitFor(() => expect(mocks.updateEndpoint).toHaveBeenCalled())
    const [, input] = mocks.updateEndpoint.mock.calls[0]
    expect(input.name).toBe("Locally renamed")
    expect(input.tools).toEqual(["search_memories", "web_search"])
  })

  it("applies changed endpoint metadata to an untouched editor", () => {
    const endpoint = {
      ...orgEndpoint,
      id: "e-me",
      slug: "my-ep",
      companyId: "",
    }
    const setEndpoints = renderReactiveSection([endpoint])
    fireEvent.click(screen.getByRole("button", { name: /Settings/i }))
    const name = screen.getByLabelText("Name") as HTMLInputElement

    setEndpoints([{ ...endpoint, name: "Renamed remotely" }])

    expect(name.value).toBe("Renamed remotely")
  })

  it("shows the base URL, an empty state and a quickstart", () => {
    renderSection()
    expect(screen.getByText("https://api.test/v1")).toBeTruthy()
    expect(screen.getByText(/No endpoints yet/)).toBeTruthy()
    expect(screen.queryByText("Easy integrations")).toBeNull()
  })

  it("creates an endpoint with one click and opens its keys", async () => {
    mocks.createEndpoint.mockResolvedValue({
      ok: {
        id: "e1",
        slug: "endpoint-1",
        name: "Endpoint 1",
        model: "openai/gpt-5.6-luna",
        kgId: "",
        systemPrompt: "",
        memoryDepth: 5,
        recallEnabled: true,
        recordEnabled: true,
        recordTrace: false,
        recordAttachments: false,
        streamGranularity: "tool",
        spendPeriod: "monthly",
        spendLimitTokens: null,
        spentTokens: 0,
        tools: [],
        aliases: {},
        modelRoutes: {},
        modelMode: "default",
        billingMode: "ditto",
        providerOptions: {},
        maxToolRounds: 8,
        createdAt: new Date(),
        updatedAt: new Date(),
      },
    })
    renderSection()
    fireEvent.click(screen.getByText("New endpoint"))
    await waitFor(() => expect(mocks.createEndpoint).toHaveBeenCalledTimes(1))
    expect(mocks.createEndpoint.mock.calls[0][0]).toEqual({})
  })

  it("lists endpoints, shows integrations only with a live key, and confirms deletion", () => {
    mocks.endpoints = [
      {
        id: "e1",
        slug: "fable-work",
        name: "Work",
        model: "anthropic/claude-sonnet-4",
        kgId: "",
        systemPrompt: "",
        memoryDepth: 7,
        recallEnabled: true,
        recordEnabled: false,
        recordTrace: true,
        recordAttachments: false,
        streamGranularity: "tool",
        spendPeriod: "monthly",
        spendLimitTokens: 5000,
        spentTokens: 120,
        tools: ["search_memories"],
        aliases: { fast: "openai/gpt-5.6-luna" },
        modelRoutes: {},
        modelMode: "default",
        billingMode: "ditto",
        providerOptions: {},
        maxToolRounds: 8,
        createdAt: new Date(),
        updatedAt: new Date(),
      },
    ]
    renderSection()
    expect(screen.getByText("fable-work")).toBeTruthy()
    expect(screen.queryByText("Easy integrations")).toBeNull()
    expect(screen.getByText(/120 \/ 5,000/)).toBeTruthy()
    fireEvent.click(screen.getByLabelText("Delete endpoint fable-work"))
    expect(mocks.showConfirmationDialog).toHaveBeenCalledTimes(1)
    expect(mocks.showConfirmationDialog.mock.calls[0][0].variant).toBe(
      "destructive"
    )
  })
})

describe("InferenceEndpointsSection activation", () => {
  beforeEach(() => {
    vi.clearAllMocks()
    mocks.endpoints = []
    mocks.limit = -1
  })

  it("flags a pending endpoint with the tier badge, backend copy and an upgrade button", () => {
    mocks.endpoints = [
      {
        id: "e1",
        slug: "agent-made",
        name: "Agent made",
        model: "openai/gpt-5.6-luna",
        kgId: "",
        systemPrompt: "",
        memoryDepth: 5,
        recallEnabled: true,
        recordEnabled: true,
        recordTrace: false,
        recordAttachments: true,
        streamGranularity: "tool",
        spendPeriod: "monthly",
        spendLimitTokens: null,
        spentTokens: 0,
        tools: [],
        aliases: {},
        modelRoutes: {},
        modelMode: "default",
        billingMode: "ditto",
        providerOptions: {},
        maxToolRounds: 8,
        status: "pending_plan",
        activation: {
          state: "pending_plan",
          reason: "plan_required",
          requiredTier: 3,
          requiredTierName: "Hero",
          priceHint: "$20/month",
          message: "Activate this endpoint by upgrading to Hero.",
          url: "https://app.heyditto.ai/settings/usage?activate=e1",
        },
        createdAt: new Date(),
        updatedAt: new Date(),
      },
    ]
    renderSection()
    expect(screen.getByText("Waiting for Hero")).toBeTruthy()
    expect(
      screen.getByText("Activate this endpoint by upgrading to Hero.")
    ).toBeTruthy()
    expect(
      screen.getByRole("button", { name: /Upgrade to Hero \(\$20\/month\)/ })
    ).toBeTruthy()
  })
})

describe("InferenceEndpointsSection tier limits", () => {
  it("disables creation at the plan limit and shows the upgrade hint", () => {
    mocks.limit = 1
    mocks.endpoints = [
      {
        id: "e1",
        slug: "only-one",
        name: "Only",
        model: "anthropic/claude-sonnet-4",
        kgId: "",
        systemPrompt: "",
        memoryDepth: 5,
        recallEnabled: true,
        recordEnabled: true,
        recordTrace: false,
        recordAttachments: false,
        streamGranularity: "tool",
        spendPeriod: "monthly",
        spendLimitTokens: null,
        spentTokens: 0,
        tools: [],
        aliases: {},
        modelRoutes: {},
        modelMode: "default",
        billingMode: "ditto",
        providerOptions: {},
        maxToolRounds: 8,
        createdAt: new Date(),
        updatedAt: new Date(),
      },
    ]
    renderSection()
    const button = screen.getByText("New endpoint").closest("button")
    expect(button?.disabled).toBe(true)
    expect(screen.getByText(/Upgrade to Hero/)).toBeTruthy()
    expect(screen.getByText("1 / 1")).toBeTruthy()
  })

  it("shows what Ditto saved the endpoint", async () => {
    mocks.savings = mocks.defaultSavings
    renderSection()
    fireEvent.click(screen.getByRole("button", { name: /Settings/i }))
    const card = await screen.findByTestId("inference-savings")
    expect(card.textContent).toMatch(/Ditto saved \$0\.420 of \$1\.50 \(28%\)/)
    expect(card.textContent).toMatch(/Compressed tool descriptions/)
    expect(card.textContent).toMatch(/Rerouted to a cheaper model/)
    const longevity = await screen.findByTestId("inference-session-longevity")
    expect(longevity.textContent).toMatch(/about\s*15\s*%\s*longer/)
    expect(longevity.textContent).toMatch(/3\s*more turns/)
    expect(longevity.textContent).toMatch(/measured on your own turns/)
  })

  // A savings result rehydrated from the persist cache under an older schema
  // has no sessionLongevity field (the persisted value is restored as-is and
  // never re-runs through Zod's .default()). The card must still render and
  // simply omit the longevity line rather than throwing on an undefined read.
  it("renders savings without the longevity line when sessionLongevity is absent", async () => {
    const { sessionLongevity: _omit, ...withoutLongevity } =
      mocks.defaultSavings
    mocks.savings = withoutLongevity
    renderSection()
    fireEvent.click(screen.getByRole("button", { name: /Settings/i }))
    const card = await screen.findByTestId("inference-savings")
    expect(card.textContent).toMatch(/Ditto saved/)
    expect(screen.queryByTestId("inference-session-longevity")).toBeNull()
    mocks.savings = mocks.defaultSavings
  })
})
