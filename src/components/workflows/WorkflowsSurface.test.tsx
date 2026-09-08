/// <reference lib="dom" />
import { cleanup, render, screen, waitFor } from "@solidjs/testing-library"
import { QueryClient, QueryClientProvider } from "@tanstack/solid-query"
import { type JSX, Suspense } from "solid-js"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import WorkflowsSurface from "./WorkflowsSurface"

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
  automationsPending: undefined as Deferred<unknown> | undefined,
  recipesPending: undefined as Deferred<unknown> | undefined,
  actionsPending: undefined as Deferred<unknown> | undefined,
  toolsPending: undefined as Deferred<unknown> | undefined,
  fetch: vi.fn<(url: string) => Promise<unknown>>(),
}))

const automation = {
  id: "automation-1",
  userId: "workflow-user",
  kgId: "",
  name: "Daily project brief",
  description: "Summarize current project activity",
  enabled: true,
  status: "active" as const,
  triggerType: "cron" as const,
  cronExpr: "0 9 * * *",
  timezone: "America/New_York",
  executionMode: "agentic" as const,
  goal: "Summarize project activity",
  script: "",
  model: "",
  recipeId: "",
  allowedTools: [],
  autoApproveTools: [],
  maxCostMillicents: 0,
  timeoutSeconds: 180,
  maxToolCalls: 64,
  maxTurns: 8,
  budgetMillicents: 0,
  spentMillicents: 0,
  maxRuns: 0,
  runCount: 0,
  consecutiveFailures: 0,
  disableOnFailureCount: 0,
  concurrencyPolicy: "skip" as const,
  createdAt: "2026-09-08T12:00:00Z",
  updatedAt: "2026-09-08T12:00:00Z",
}
const automations = { automations: [automation] }
const recipes = { recipes: [] }
const actions = {
  actions: [
    {
      id: "action-1",
      recipeId: "recipe-1",
      recipeRunId: "run-1",
      toolName: "send_report",
    },
  ],
}
const tools = {
  tools: [],
  defaultModel: "",
  limits: {
    minCronIntervalSeconds: 600,
    maxAutomationsPerUser: 100,
    maxTimeoutSeconds: 1800,
    maxToolCalls: 200,
    maxTurns: 30,
  },
}

vi.mock("lucide-solid", () => {
  const Icon = (props: JSX.SvgSVGAttributes<SVGSVGElement>) => (
    <svg {...props} />
  )
  return {
    AlertTriangle: Icon,
    CalendarClock: Icon,
    ChevronRight: Icon,
    Pause: Icon,
    Play: Icon,
    Plus: Icon,
    Trash2: Icon,
  }
})
vi.mock("@solidjs/router", () => ({
  useSearchParams: () => [{}, vi.fn()],
}))
vi.mock("@/hooks/useAuth", () => ({
  useAuth: () => ({ user: () => ({ uid: "workflow-user" }) }),
}))
vi.mock("@/hooks/useActiveGraph", () => ({
  useActiveGraphState: () => () => ({
    alias: "main",
    kgID: "",
    ready: true,
  }),
}))
vi.mock("@/hooks/useAccessibleKnowledgeGraphs", () => ({
  useSelectedKgWritable: () => () => true,
}))
vi.mock("@/lib/fetchDittoAPI", () => ({
  fetchDittoAPIOrThrow: (url: string) => state.fetch(url),
}))
vi.mock("@/api/automations", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/api/automations")>()
  return {
    ...actual,
    listAutomations: () =>
      (state.automationsPending?.promise ?? Promise.resolve(automations)).then(
        (ok) => ({ ok })
      ),
  }
})
vi.mock("@/hooks/useAutomations", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/hooks/useAutomations")>()
  const mutation = () => ({ mutate: vi.fn(), isPending: false })
  return {
    ...actual,
    useDeleteAutomation: mutation,
    useRunAutomationNow: mutation,
    useSetAutomationEnabled: mutation,
  }
})
vi.mock("@/hooks/useRecipes", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/hooks/useRecipes")>()
  const mutation = () => ({ mutate: vi.fn(), isPending: false })
  return {
    ...actual,
    useDeleteRecipe: mutation,
    useRunRecipeNow: mutation,
  }
})
vi.mock("@/components/ui/button", () => ({
  Button: (props: JSX.ButtonHTMLAttributes<HTMLButtonElement>) => (
    <button {...props} />
  ),
}))
vi.mock("@/i18n", () => ({
  msg: (value: string) => value,
  Plural: (props: { children: JSX.Element }) => <>{props.children}</>,
  T: (props: { children: JSX.Element }) => <>{props.children}</>,
  Var: (props: { children: JSX.Element }) => <>{props.children}</>,
  useT: () => (value: string) => value,
}))
vi.mock("@/components/automations/AutomationDetail", () => ({
  AutomationDetail: () => null,
}))
vi.mock("@/components/automations/AutomationRunDetail", () => ({
  AutomationRunDetail: () => null,
}))
vi.mock("@/components/automations/automationsShared", () => ({
  fmtCost: (value: number) => String(value),
  StatusBadge: () => null,
}))
vi.mock("@/components/automations/cronFormat", () => ({
  formatCron: () => "Every day at 9:00 AM",
}))
vi.mock("@/components/recipes/RecipeDetail", () => ({
  RecipeDetail: () => null,
}))
vi.mock("@/components/recipes/RecipeRunDetail", () => ({
  RecipeRunDetail: () => null,
}))
vi.mock("./WorkflowTemplateGallery", () => ({
  WorkflowTemplateGallery: () => null,
}))
vi.mock("./WorkflowEditor", () => ({ WorkflowEditor: () => null }))

function renderSurface(client: QueryClient) {
  return render(() => (
    <QueryClientProvider client={client}>
      <Suspense fallback={<p data-testid="settings-suspended">Loading</p>}>
        <WorkflowsSurface />
      </Suspense>
    </QueryClientProvider>
  ))
}

async function waitForPending(client: QueryClient, key: readonly unknown[]) {
  await waitFor(() =>
    expect(client.getQueryState(key)).toMatchObject({
      status: "pending",
      fetchStatus: "fetching",
    })
  )
}

async function waitForSuccess(client: QueryClient, key: readonly unknown[]) {
  await waitFor(() =>
    expect(client.getQueryState(key)).toMatchObject({
      status: "success",
      fetchStatus: "idle",
    })
  )
}

beforeEach(() => {
  state.automationsPending = undefined
  state.recipesPending = undefined
  state.actionsPending = undefined
  state.toolsPending = undefined
  state.fetch.mockReset()
  state.fetch.mockImplementation((url) => {
    if (url === "/api/v2/users/workflow-user/recipes")
      return state.recipesPending?.promise ?? Promise.resolve(recipes)
    if (url.startsWith("/api/v2/users/workflow-user/recipe-actions"))
      return state.actionsPending?.promise ?? Promise.resolve(actions)
    if (url === "/api/v2/users/workflow-user/automation-tools")
      return state.toolsPending?.promise ?? Promise.resolve(tools)
    return Promise.reject(new Error(`Unexpected request ${url}`))
  })
})

afterEach(() => cleanup())

describe("WorkflowsSurface query resets", () => {
  it("keeps the focused row, list, approval, and cap through delayed resets", async () => {
    const client = new QueryClient({
      defaultOptions: {
        queries: { retry: false },
        mutations: { retry: false },
      },
    })
    renderSurface(client)

    const row = await screen.findByRole("button", {
      name: /Daily project brief/,
    })
    row.focus()
    const originalRow = row
    expect(screen.getByText("1 of 100 scheduled workflows used")).toBeVisible()
    expect(screen.getByText("send_report")).toBeVisible()

    const resets = [
      {
        key: ["automations", "", "workflow-user"],
        set: (value: Deferred<unknown>) => (state.automationsPending = value),
        body: automations,
      },
      {
        key: ["recipes", "workflow-user"],
        set: (value: Deferred<unknown>) => (state.recipesPending = value),
        body: recipes,
      },
      {
        key: ["recipe-pending-actions", "workflow-user"],
        set: (value: Deferred<unknown>) => (state.actionsPending = value),
        body: actions,
      },
      {
        key: ["automation-tools", "workflow-user"],
        set: (value: Deferred<unknown>) => (state.toolsPending = value),
        body: tools,
      },
    ] as const

    for (const reset of resets) {
      const pending = deferred<unknown>()
      reset.set(pending)
      void client.resetQueries({ queryKey: reset.key, exact: true })
      await waitForPending(client, reset.key)

      expect(screen.queryByTestId("settings-suspended")).toBeNull()
      expect(screen.queryByText("Loading…")).toBeNull()
      expect(screen.getByRole("button", { name: /Daily project brief/ })).toBe(
        originalRow
      )
      expect(document.activeElement).toBe(originalRow)
      expect(screen.getByText("send_report")).toBeVisible()
      expect(
        screen.getByText("1 of 100 scheduled workflows used")
      ).toBeVisible()

      pending.resolve(reset.body)
      await waitForSuccess(client, reset.key)
      expect(screen.getByRole("button", { name: /Daily project brief/ })).toBe(
        originalRow
      )
      expect(document.activeElement).toBe(originalRow)
    }

    const updated = deferred<unknown>()
    state.automationsPending = updated
    void client.resetQueries({
      queryKey: ["automations", "", "workflow-user"],
      exact: true,
    })
    await waitForPending(client, ["automations", "", "workflow-user"])
    updated.resolve({
      automations: [
        {
          ...automation,
          name: "Updated project brief",
          updatedAt: "2026-09-08T13:00:00Z",
        },
      ],
    })
    await waitForSuccess(client, ["automations", "", "workflow-user"])
    expect(screen.getByRole("button", { name: /Updated project brief/ })).toBe(
      originalRow
    )
    expect(document.activeElement).toBe(originalRow)

    const settledEmpty = deferred<unknown>()
    state.automationsPending = settledEmpty
    void client.resetQueries({
      queryKey: ["automations", "", "workflow-user"],
      exact: true,
    })
    await waitForPending(client, ["automations", "", "workflow-user"])
    expect(screen.getByRole("button", { name: /Updated project brief/ })).toBe(
      originalRow
    )
    settledEmpty.resolve({ automations: [] })
    await waitForSuccess(client, ["automations", "", "workflow-user"])
    await waitFor(() =>
      expect(
        screen.queryByRole("button", { name: /Updated project brief/ })
      ).toBeNull()
    )
  })
})
