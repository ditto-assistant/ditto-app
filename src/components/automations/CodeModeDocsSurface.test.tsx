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
import { CodeModeDocsSurface } from "./CodeModeDocsSurface"

type Deferred<T> = { promise: Promise<T>; resolve: (value: T) => void }
function deferred<T>(): Deferred<T> {
  let resolve!: (value: T) => void
  const promise = new Promise<T>((done) => (resolve = done))
  return { promise, resolve }
}

const state = vi.hoisted(() => ({
  pending: undefined as Deferred<unknown> | undefined,
  fetch: vi.fn<(url: string) => Promise<unknown>>(),
}))

const tool = {
  name: "github__create_issue",
  label: "Create issue",
  group: "github",
  description: "Create a GitHub issue",
  parameters: {
    type: "object",
    properties: { title: { type: "string", description: "Issue title" } },
    required: ["title"],
  },
  returns: "The created issue",
}
const response = {
  tools: [tool],
  defaultModel: "",
  limits: {
    minCronIntervalSeconds: 600,
    maxAutomationsPerUser: 100,
    maxTimeoutSeconds: 1800,
    maxToolCalls: 200,
    maxTurns: 30,
  },
}

vi.mock("lucide-solid", () => ({
  Code2: (props: JSX.SvgSVGAttributes<SVGSVGElement>) => <svg {...props} />,
  ChevronDown: (props: JSX.SvgSVGAttributes<SVGSVGElement>) => (
    <svg {...props} />
  ),
  ChevronRight: (props: JSX.SvgSVGAttributes<SVGSVGElement>) => (
    <svg {...props} />
  ),
}))
vi.mock("@/hooks/useAuth", () => ({
  useAuth: () => ({ user: () => ({ uid: "code-mode-user" }) }),
}))
vi.mock("@/lib/fetchDittoAPI", () => ({
  fetchDittoAPIOrThrow: (url: string) => state.fetch(url),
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
vi.mock("./JsCodeBlock", () => ({ JsCodeBlock: () => <pre>code example</pre> }))

function renderSurface(client: QueryClient) {
  return render(() => (
    <QueryClientProvider client={client}>
      <Suspense fallback={<p data-testid="settings-suspended">Loading</p>}>
        <CodeModeDocsSurface />
      </Suspense>
    </QueryClientProvider>
  ))
}

async function waitForState(
  client: QueryClient,
  status: string,
  fetchStatus: string
) {
  await waitFor(() =>
    expect(
      client.getQueryState(["automation-tools", "code-mode-user"])
    ).toMatchObject({
      status,
      fetchStatus,
    })
  )
}

beforeEach(() => {
  state.pending = undefined
  state.fetch.mockReset()
  state.fetch.mockImplementation((url) => {
    if (url === "/api/v2/users/code-mode-user/automation-tools")
      return state.pending?.promise ?? Promise.resolve(response)
    return Promise.reject(new Error(`Unexpected request ${url}`))
  })
})
afterEach(() => cleanup())

describe("CodeModeDocsSurface query resets", () => {
  it("adopts a warm cached catalog without suspending", async () => {
    const client = new QueryClient({
      defaultOptions: { queries: { retry: false } },
    })
    client.setQueryData(["automation-tools", "code-mode-user"], response)
    renderSurface(client)
    const disclosure = screen.getByText("Runtime and available tools")
    expect(disclosure.closest("details")).not.toHaveAttribute("open")
    fireEvent.click(disclosure)

    expect(
      await screen.findByText("tools.github.create_issue({ … })")
    ).toBeVisible()
    expect(screen.queryByTestId("settings-suspended")).toBeNull()
  })

  it("retains the focused filter and tool card through reset, updates in place, and accepts empty", async () => {
    const client = new QueryClient({
      defaultOptions: { queries: { retry: false } },
    })
    renderSurface(client)
    fireEvent.click(screen.getByText("Runtime and available tools"))

    const signature = await screen.findByText(
      "tools.github.create_issue({ … })"
    )
    const originalCard = signature.closest("div")!
    // The V2 reference renders collapsed rows, so the description only exists
    // once a row is expanded — which is also the state that must survive a
    // reset.
    fireEvent.click(signature.closest("button")!)
    const filter = screen.getByPlaceholderText("Filter tools…")
    fireEvent.input(filter, { target: { value: "github" } })
    filter.focus()

    const pending = deferred<unknown>()
    state.pending = pending
    void client.resetQueries({
      queryKey: ["automation-tools", "code-mode-user"],
      exact: true,
    })
    await waitForState(client, "pending", "fetching")
    expect(screen.queryByTestId("settings-suspended")).toBeNull()
    expect(screen.queryByText("Loading your tools…")).toBeNull()
    expect(
      screen.getByText("tools.github.create_issue({ … })").closest("div")
    ).toBe(originalCard)
    expect(filter).toHaveValue("github")
    expect(document.activeElement).toBe(filter)

    pending.resolve({
      ...response,
      tools: [{ ...tool, description: "Create or update a GitHub issue" }],
    })
    await waitForState(client, "success", "idle")
    expect(screen.getByText("Create or update a GitHub issue")).toBeVisible()
    expect(
      screen.getByText("tools.github.create_issue({ … })").closest("div")
    ).toBe(originalCard)
    expect(document.activeElement).toBe(filter)

    const empty = deferred<unknown>()
    state.pending = empty
    void client.resetQueries({
      queryKey: ["automation-tools", "code-mode-user"],
      exact: true,
    })
    await waitForState(client, "pending", "fetching")
    expect(screen.getByText("tools.github.create_issue({ … })")).toBeVisible()
    empty.resolve({ ...response, tools: [] })
    await waitForState(client, "success", "idle")
    await waitFor(() =>
      expect(screen.queryByText("tools.github.create_issue({ … })")).toBeNull()
    )
    expect(screen.getByText("No tools match your filter.")).toBeVisible()
  })
})
