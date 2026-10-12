/// <reference lib="dom" />
import {
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
} from "@solidjs/testing-library"
import { QueryClient, QueryClientProvider } from "@tanstack/solid-query"
import { type JSX, Suspense } from "solid-js"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import GraphManagementCard from "./GraphManagementCard"

type Deferred<T> = {
  promise: Promise<T>
  resolve: (value: T) => void
}

function deferred<T>(): Deferred<T> {
  let resolve!: (value: T) => void
  const promise = new Promise<T>((done) => {
    resolve = done
  })
  return { promise, resolve }
}

const state = vi.hoisted(() => ({
  createGraph: vi.fn(),
  companiesPending: undefined as Deferred<unknown> | undefined,
  toolsPending: undefined as Deferred<unknown> | undefined,
  fetch: vi.fn<(url: string) => Promise<unknown>>(),
}))

vi.mock("lucide-solid", () => {
  const Icon = (props: JSX.SvgSVGAttributes<SVGSVGElement>) => (
    <svg {...props} />
  )
  return {
    Archive: Icon,
    ArrowLeftRight: Icon,
    Check: Icon,
    ChevronDown: Icon,
    Copy: Icon,
    KeyRound: Icon,
    Plus: Icon,
    Rocket: Icon,
    Trash2: Icon,
    Wrench: Icon,
    Search: Icon,
  }
})

vi.mock("@/hooks/useAuth", () => ({
  useAuth: () => ({ user: () => ({ uid: "graph-user" }) }),
}))
vi.mock("@/lib/fetchDittoAPI", () => ({
  fetchDittoAPIOrThrow: (url: string) => state.fetch(url),
}))
vi.mock("@/components/ui/button", () => ({
  Button: (props: JSX.ButtonHTMLAttributes<HTMLButtonElement>) => (
    <button {...props} />
  ),
}))
vi.mock("@/components/ui/input", () => ({
  Input: (props: JSX.InputHTMLAttributes<HTMLInputElement>) => (
    <input {...props} />
  ),
}))
vi.mock("@/i18n", () => ({
  msg: (value: string) => value,
  T: (props: { children: JSX.Element }) => <>{props.children}</>,
  Var: (props: { children: JSX.Element }) => <>{props.children}</>,
  useT: () => (value: string) => value,
}))
vi.mock("@/hooks/useConfirmationDialog", () => ({
  useConfirmationDialog: () => ({ showConfirmationDialog: vi.fn() }),
}))
vi.mock("@/hooks/useHomeScreen", () => ({
  requestSettings: vi.fn(),
  setSettingsSurfaceTab: vi.fn(),
}))
vi.mock("@/lib/clipboard", () => ({ copyTextToClipboard: vi.fn() }))
vi.mock("./GraphKeysList", () => ({ default: () => null }))
vi.mock("@/components/UsernameAutocomplete", () => ({
  UsernameAutocomplete: () => null,
}))
vi.mock("sonner-solid", () => ({ toast: { success: vi.fn(), error: vi.fn() } }))
vi.mock("@/hooks/useAppStore", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/hooks/useAppStore")>()
  const mutation = () => ({ mutate: vi.fn(), isPending: false })
  return {
    ...actual,
    useCancelGraphTransfer: mutation,
    useCreateDedicatedGraph: () => ({
      mutate: state.createGraph,
      isPending: false,
    }),
    useCreateGraphTransfer: mutation,
    useDeleteApp: mutation,
    useMintGraphKey: mutation,
    usePromoteGraph: mutation,
    useUpdateApp: mutation,
  }
})

const initialCompanies = {
  companies: [
    {
      id: "company-personal",
      name: "Personal",
      slug: "personal",
      kind: "personal",
      role: "owner",
    },
    {
      id: "company-admin",
      name: "Engineering",
      slug: "engineering",
      kind: "company",
      role: "admin",
    },
  ],
}
const initialTools = {
  tools: [
    {
      name: "deploy",
      title: "Deploy",
      description: "Ship a build",
      group: "ops",
    },
    {
      name: "search",
      title: "Search",
      description: "Find memories",
      group: "data",
    },
  ],
}

function renderCard(client: QueryClient, compact = false) {
  return render(() => (
    <QueryClientProvider client={client}>
      <Suspense fallback={<p data-testid="settings-suspended">Loading</p>}>
        <GraphManagementCard
          appID="graph-1"
          name="Incident workspace"
          kind="graph"
          canPromote
          canCreateChildGraph
          compact={compact}
        />
      </Suspense>
    </QueryClientProvider>
  ))
}

async function waitForPending(
  client: QueryClient,
  queryKey: readonly unknown[]
) {
  await waitFor(() =>
    expect(client.getQueryState(queryKey)).toMatchObject({
      status: "pending",
      fetchStatus: "fetching",
    })
  )
}

async function waitForSuccess(
  client: QueryClient,
  queryKey: readonly unknown[]
) {
  await waitFor(() =>
    expect(client.getQueryState(queryKey)).toMatchObject({
      status: "success",
      fetchStatus: "idle",
    })
  )
}

beforeEach(() => {
  state.createGraph.mockReset()
  state.companiesPending = undefined
  state.toolsPending = undefined
  state.fetch.mockReset()
  state.fetch.mockImplementation((url) => {
    if (url === "/api/v5/companies")
      return (
        state.companiesPending?.promise ?? Promise.resolve(initialCompanies)
      )
    if (url === "/api/v5/mcp/tools")
      return state.toolsPending?.promise ?? Promise.resolve(initialTools)
    return Promise.reject(new Error(`Unexpected request ${url}`))
  })
})

afterEach(() => cleanup())

describe("GraphManagementCard query resets", () => {
  it("keeps advanced actions behind Manage without losing an open form", async () => {
    const client = new QueryClient({
      defaultOptions: { queries: { retry: false } },
    })
    renderCard(client, true)
    const manage = screen.getByRole("button", { name: "Manage {{name}}" })
    expect(manage).toHaveAttribute("aria-expanded", "false")
    expect(screen.queryByRole("button", { name: "Generate key" })).toBeNull()
    fireEvent.click(manage)
    expect(manage).toHaveAttribute("aria-expanded", "true")
    expect(screen.getByRole("button", { name: "Generate key" })).toBeVisible()
    fireEvent.click(screen.getByRole("button", { name: "New Space" }))
    const input = screen.getByRole("textbox", { name: "New Space name" })
    fireEvent.input(input, { target: { value: "Research draft" } })
    fireEvent.click(manage)
    expect(manage).toHaveAttribute("aria-expanded", "false")
    expect(screen.getByRole("textbox", { name: "New Space name" })).toBe(input)
    expect(input).toHaveValue("Research draft")
    expect(state.createGraph).not.toHaveBeenCalled()
  })

  it("creates a nested Space without renaming the user's parent or child", async () => {
    const client = new QueryClient({
      defaultOptions: { queries: { retry: false } },
    })
    renderCard(client)

    fireEvent.click(await screen.findByRole("button", { name: "New Space" }))
    expect(screen.getByText("New Space in Incident workspace")).toBeVisible()
    fireEvent.input(screen.getByRole("textbox", { name: "New Space name" }), {
      target: { value: "Ditto research" },
    })
    fireEvent.click(screen.getByRole("button", { name: "Create" }))

    expect(state.createGraph).toHaveBeenCalledWith(
      { name: "Ditto research", parentGroupId: "graph-1" },
      { onSuccess: expect.any(Function) }
    )
  })

  it("keeps the mounted picker, promotion selection, and focus through real delayed resets", async () => {
    const client = new QueryClient({
      defaultOptions: {
        queries: { retry: false },
        mutations: { retry: false },
      },
    })
    renderCard(client)

    await screen.findByRole("button", { name: "Tools" })
    fireEvent.click(screen.getByRole("button", { name: "Tools" }))
    const filter = await screen.findByRole("textbox", { name: "Search tools" })
    await screen.findByRole("button", { name: "deploy" })
    fireEvent.input(filter, { target: { value: "deploy" } })
    fireEvent.click(screen.getByRole("button", { name: "deploy" }))
    filter.focus()
    const originalFilter = filter

    const pendingTools = deferred<unknown>()
    state.toolsPending = pendingTools
    void client.resetQueries({ queryKey: ["mcpTools", "graph-user"] })
    await waitForPending(client, ["mcpTools", "graph-user"])

    await waitFor(() => {
      expect(screen.queryByTestId("settings-suspended")).toBeNull()
      expect(screen.getByRole("textbox", { name: "Search tools" })).toBe(
        originalFilter
      )
      expect(document.activeElement).toBe(originalFilter)
      expect(originalFilter).toHaveValue("deploy")
      expect(screen.getByRole("button", { name: "deploy" })).toHaveAttribute(
        "aria-pressed",
        "false"
      )
    })
    pendingTools.resolve(initialTools)
    await waitForSuccess(client, ["mcpTools", "graph-user"])
    expect(screen.getByRole("textbox", { name: "Search tools" })).toBe(
      originalFilter
    )
    expect(document.activeElement).toBe(originalFilter)
    expect(originalFilter).toHaveValue("deploy")
    expect(screen.getByRole("button", { name: "deploy" })).toHaveAttribute(
      "aria-pressed",
      "false"
    )
    fireEvent.input(filter, { target: { value: "" } })
    await waitFor(() => expect(screen.getByText("search")).toBeInTheDocument())

    fireEvent.click(screen.getByRole("button", { name: "Make it an app" }))
    const companySelect = await screen.findByRole("combobox", {
      name: "Company for promoted app",
    })
    fireEvent.change(companySelect, { target: { value: "company-admin" } })
    companySelect.focus()
    const originalSelect = companySelect

    const pendingCompanies = deferred<unknown>()
    state.companiesPending = pendingCompanies
    void client.resetQueries({ queryKey: ["companies", "graph-user"] })
    await waitForPending(client, ["companies", "graph-user"])

    await waitFor(() => {
      expect(screen.queryByTestId("settings-suspended")).toBeNull()
      expect(
        screen.getByRole("combobox", { name: "Company for promoted app" })
      ).toBe(originalSelect)
      expect(document.activeElement).toBe(originalSelect)
      expect(originalSelect).toHaveValue("company-admin")
      expect(
        screen.getByRole("option", { name: /Engineering/ })
      ).toBeInTheDocument()
    })
    pendingCompanies.resolve(initialCompanies)
    await waitForSuccess(client, ["companies", "graph-user"])
    expect(
      screen.getByRole("combobox", { name: "Company for promoted app" })
    ).toBe(originalSelect)
    expect(document.activeElement).toBe(originalSelect)
    expect(originalSelect).toHaveValue("company-admin")

    // A settled successful empty response is authoritative and must replace
    // retained options, unlike the transient pending interval above.
    const emptyCompanies = deferred<unknown>()
    state.companiesPending = emptyCompanies
    void client.resetQueries({ queryKey: ["companies", "graph-user"] })
    await waitForPending(client, ["companies", "graph-user"])
    emptyCompanies.resolve({ companies: [] })
    await waitForSuccess(client, ["companies", "graph-user"])
    await waitFor(() => {
      expect(
        screen.queryByRole("combobox", { name: "Company for promoted app" })
      ).toBeNull()
      expect(
        screen.getByRole("button", { name: "Create a company" })
      ).toBeInTheDocument()
    })
  })
})
