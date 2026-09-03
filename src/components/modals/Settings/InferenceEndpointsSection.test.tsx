/// <reference lib="dom" />
import { fireEvent, render, screen, waitFor } from "@solidjs/testing-library"
import { QueryClient, QueryClientProvider } from "@tanstack/solid-query"
import type { JSX } from "solid-js"
import { beforeEach, describe, expect, it, vi } from "vitest"
import InferenceEndpointsSection from "./InferenceEndpointsSection"

const mocks = vi.hoisted(() => ({
  showConfirmationDialog: vi.fn(),
  createEndpoint: vi.fn(),
  deleteEndpoint: vi.fn(),
  updateEndpoint: vi.fn(),
  endpoints: [] as unknown[],
  limit: -1,
}))

vi.mock("lucide-solid", () => {
  const Icon = (props: JSX.SvgSVGAttributes<SVGSVGElement>) => (
    <svg {...props} />
  )
  return {
    Check: Icon,
    ChevronDown: Icon,
    ChevronRight: Icon,
    ClipboardCopy: Icon,
    Download: Icon,
    KeyRound: Icon,
    Plus: Icon,
    Search: Icon,
    Server: Icon,
    Trash2: Icon,
    X: Icon,
  }
})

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
}))

vi.mock("sonner-solid", () => ({
  toast: { success: vi.fn(), error: vi.fn() },
}))

vi.mock("@/lib/analytics", () => ({ track: vi.fn(), ANALYTICS_DOMAIN: "test" }))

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
      if (url.includes("/traces")) return undefined
      return {
        baseUrl: "https://api.test/v1",
        endpoints: mocks.endpoints,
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

describe("InferenceEndpointsSection", () => {
  beforeEach(() => {
    vi.clearAllMocks()
    mocks.endpoints = []
    mocks.limit = -1
  })

  it("shows the base URL, an empty state and a quickstart", () => {
    renderSection()
    expect(screen.getByText("https://api.test/v1")).toBeTruthy()
    expect(screen.getByText(/No endpoints yet/)).toBeTruthy()
    expect(screen.getAllByText(/OpenAI Compatible/).length).toBeGreaterThan(0)
  })

  it("derives the slug from the name and creates an endpoint", async () => {
    mocks.createEndpoint.mockResolvedValue({
      ok: {
        id: "e1",
        slug: "fable-work",
        name: "Fable Work",
        model: "anthropic/claude-sonnet-4",
        kgId: "",
        systemPrompt: "",
        memoryDepth: 5,
        recallEnabled: true,
        recordEnabled: true,
        recordTrace: false,
        streamGranularity: "tool",
        spendPeriod: "monthly",
        spendLimitTokens: null,
        spentTokens: 0,
        tools: [],
        providerOptions: {},
        maxToolRounds: 8,
        createdAt: new Date(),
        updatedAt: new Date(),
      },
    })
    renderSection()
    fireEvent.click(screen.getByText("New endpoint"))
    const nameInput = screen.getByLabelText("Name") as HTMLInputElement
    fireEvent.input(nameInput, { target: { value: "Fable Work" } })
    const slugInput = screen.getByLabelText(
      "Slug (used as the model name)"
    ) as HTMLInputElement
    expect(slugInput.value).toBe("fable-work")
    fireEvent.click(screen.getByText("Create endpoint"))
    await waitFor(() => expect(mocks.createEndpoint).toHaveBeenCalledTimes(1))
    expect(mocks.createEndpoint.mock.calls[0][0]).toMatchObject({
      slug: "fable-work",
      name: "Fable Work",
      model: "anthropic/claude-sonnet-4",
      memoryDepth: 5,
    })
  })

  it("rejects an invalid slug before submitting", () => {
    renderSection()
    fireEvent.click(screen.getByText("New endpoint"))
    const slugInput = screen.getByLabelText(
      "Slug (used as the model name)"
    ) as HTMLInputElement
    fireEvent.input(slugInput, { target: { value: "-Bad Slug" } })
    expect(screen.getByText(/2–64 lowercase letters/)).toBeTruthy()
    const submit = screen.getByText("Create endpoint").closest("button")
    expect(submit?.disabled).toBe(true)
  })

  it("lists endpoints, uses the selected slug in the quickstart, and confirms deletion", () => {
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
        streamGranularity: "tool",
        spendPeriod: "monthly",
        spendLimitTokens: 5000,
        spentTokens: 120,
        tools: ["search_memories"],
        providerOptions: {},
        maxToolRounds: 8,
        createdAt: new Date(),
        updatedAt: new Date(),
      },
    ]
    renderSection()
    expect(screen.getByText("fable-work")).toBeTruthy()
    expect(screen.getByText(/^Model\s+fable-work$/)).toBeTruthy()
    expect(screen.getByText(/120 \/ 5,000/)).toBeTruthy()
    fireEvent.click(screen.getByLabelText("Delete endpoint fable-work"))
    expect(mocks.showConfirmationDialog).toHaveBeenCalledTimes(1)
    expect(mocks.showConfirmationDialog.mock.calls[0][0].variant).toBe(
      "destructive"
    )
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
        streamGranularity: "tool",
        spendPeriod: "monthly",
        spendLimitTokens: null,
        spentTokens: 0,
        tools: [],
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
})
