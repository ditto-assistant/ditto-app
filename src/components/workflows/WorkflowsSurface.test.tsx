import { flush } from "solid-js"
/// <reference lib="dom" />
import {
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
  within,
} from "@solidjs/testing-library"
import { QueryClient, QueryClientProvider } from "@tanstack/solid-query"
import { Loading } from "solid-js"
import {
  afterEach,
  beforeEach,
  describe,
  expect,
  it,
  onTestFinished,
  vi,
} from "vitest"

import { ConfirmationDialogProvider } from "@/hooks/useConfirmationDialog"
import { setTestFlags, WORKFLOW_FLAGS_ON } from "@/test/featureFlags"
import WorkflowsSurface from "./WorkflowsSurface"
import { runSettingsEscapeStep } from "@/lib/settingsEscapeStep"
import { toast } from "@/lib/toast"
import { openWorkflowTarget } from "./workflowNavigation"
import { DittoHTTPError } from "@/types/errors"
import type { ComponentProps, JSX } from "@solidjs/web"

type Deferred<T> = {
  promise: Promise<T>
  resolve: (value: T) => void
  reject: (error: Error) => void
}

function deferred<T>(): Deferred<T> {
  let resolve!: (value: T) => void
  let reject!: (error: Error) => void
  const promise = new Promise<T>((done, fail) => {
    resolve = done
    reject = fail
  })
  return { promise, resolve, reject }
}

const state = vi.hoisted(() => ({
  callers: [] as { id: string; name: string }[],
  automationsPending: undefined as Deferred<unknown> | undefined,
  automationsOverride: undefined as { automations: unknown[] } | undefined,
  recipesPending: undefined as Deferred<unknown> | undefined,
  actionsPending: undefined as Deferred<unknown> | undefined,
  toolsPending: undefined as Deferred<unknown> | undefined,
  recipeDetail: vi.fn<() => Promise<unknown>>(),
  showRecipes: false,
  fetch: vi.fn<(url: string) => Promise<unknown>>(),
  setParams: vi.fn(),
  runAutomation: vi.fn(),
  runRecipe: vi.fn(),
  setRecipeArchived: vi.fn(),
  deleteAutomation: vi.fn(),
  deleteWorkflow: vi.fn(),
  spaceAutomations: undefined as undefined | (() => Promise<unknown>),
  mainAutomations: undefined as undefined | (() => Promise<unknown>),
  recommendations: [] as unknown[],
  draftRecommendation: vi.fn(),
  answerRecommendation: vi.fn(),
  openThread: vi.fn(),
  events: [] as string[],
  answerSuggestion: vi.fn(),
  pairLookup: vi.fn(),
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
const recipe = {
  id: "recipe-edit",
  userId: "workflow-user",
  name: "Research workflow",
  enabled: true,
  createdAt: "2026-09-19",
  updatedAt: "2026-09-19",
  steps: [],
  inputSchema: [],
}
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
    ChevronDown: Icon,
    ChevronRight: Icon,
    Pause: Icon,
    Play: Icon,
    Plus: Icon,
    Settings2: Icon,
    Trash2: Icon,
    Info: Icon,
    Loader2: Icon,
    TriangleAlert: Icon,
    XIcon: Icon,
  }
})
// Search params behave like the router's: setParams merges into what the
// surface reads (undefined removes a key), so selection really moves.
const params = vi.hoisted(() => ({
  reset: (() => {}) as (next?: Record<string, string>) => void,
}))
vi.mock("@solidjs/router", async () => {
  const { createStore, reconcile } = await import("solid-js")
  const [search, setSearch] = createStore<Record<string, string | undefined>>(
    {}
  )
  params.reset = (next = {}) => setSearch(reconcile(next))
  return {
    useSearchParams: () => [
      search,
      (patch: Record<string, string | undefined>, options?: unknown) => {
        state.setParams(patch, options)
        flush()

        setSearch((state) => Object.assign(state, patch))
      },
    ],
  }
})

vi.mock("@/hooks/useAuth", () => ({
  useAuth: () => ({ user: () => ({ uid: "workflow-user" }) }),
}))
vi.mock(
  "@/hooks/useFeatures",
  async () => (await import("@/test/featureFlags")).featuresMock
)
vi.mock("@/lib/analytics", () => ({ track: vi.fn() }))
vi.mock("@/api/workflowSuggestions", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/api/workflowSuggestions")>()),
  setWorkflowSuggestionStatus: (...args: unknown[]) => {
    state.events.push(`chip:${String(args[2])}`)
    return state.answerSuggestion(...args)
  },
}))
vi.mock("@/hooks/useSurfaceCoordinator", () => ({
  useSurfaceCoordinator: () => ({ openThread: state.openThread }),
}))
vi.mock("@/api/workflowRecommendations", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/api/workflowRecommendations")>()),
  draftWorkflowFromRecommendation: state.draftRecommendation,
  setWorkflowRecommendationStatus: (...args: unknown[]) => {
    state.events.push(`status:${String(args[2])}`)
    return state.answerRecommendation(...args)
  },
}))
const activeGraphMock = vi.hoisted(() => ({
  set: (() => {}) as (next: {
    alias: string
    kgID: string
    ready: boolean
  }) => void,
}))
vi.mock("@/hooks/useActiveGraph", async () => {
  const { createSignal } = await import("solid-js")
  const [graph, setGraph] = createSignal({
    alias: "main",
    kgID: "",
    ready: true,
  })
  activeGraphMock.set = setGraph
  return {
    useActiveGraphState: () => graph,
  }
})
vi.mock("@/hooks/useAccessibleKnowledgeGraphs", () => ({
  useSelectedKgWritable: () => () => true,
}))
vi.mock("@/lib/fetchDittoAPI", () => ({
  fetchDittoAPIOrThrow: (url: string) => state.fetch(url),
  // Only the "does this chat still exist" check goes through here.
  fetchDittoAPI: (url: string) => state.pairLookup(url),
}))
vi.mock("@/api/automations", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/api/automations")>()
  return {
    ...actual,
    listAutomations: (_userId: string, kg?: string) =>
      (kg ? state.spaceAutomations?.() : state.mainAutomations?.()) ??
      (
        state.automationsPending?.promise ??
        Promise.resolve(
          kg ? { automations: [] } : (state.automationsOverride ?? automations)
        )
      ).then((ok) => ({ ok })),
  }
})
vi.mock("@/api/recipes", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/api/recipes")>()
  return {
    ...actual,
    listRecipes: (
      userId: string,
      kg?: string,
      opts?: { includeArchived?: boolean }
    ) => {
      const qs = new URLSearchParams()
      if (kg && kg !== "main") qs.set("kg", kg)
      if (opts?.includeArchived) qs.set("include_archived", "true")
      const query = qs.toString()
      const suffix = query ? `?${query}` : ""
      return state
        .fetch(`/api/v2/users/${encodeURIComponent(userId)}/recipes${suffix}`)
        .then(
          (ok) => ({ ok }),
          (err: Error) => ({ err })
        )
    },
    getRecipeCallers: async () => ({ ok: { callers: state.callers } }),
    listPendingRecipeActions: (userId: string, kgId: string) =>
      state
        .fetch(
          `/api/v2/users/${encodeURIComponent(userId)}/recipe-actions?kg=${encodeURIComponent(kgId)}`
        )
        .then(
          (ok) => ({ ok }),
          (err: Error) => ({ err })
        ),
  }
})
vi.mock("@/hooks/useAutomations", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/hooks/useAutomations")>()
  const mutation = () => ({ mutate: vi.fn(), isPending: false })
  return {
    ...actual,
    useDeleteAutomation: () => ({
      mutate: state.deleteAutomation,
      isPending: false,
    }),
    useRunAutomationNow: () => ({
      mutate: state.runAutomation,
      isPending: false,
    }),
    useSetAutomationEnabled: mutation,
  }
})
vi.mock("@/hooks/useRecipes", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/hooks/useRecipes")>()
  const mutation = () => ({ mutate: vi.fn(), isPending: false })
  return {
    ...actual,
    useDeleteRecipe: mutation,
    useDeleteScheduledWorkflow: () => ({
      mutate: state.deleteWorkflow,
      isPending: false,
    }),
    useRunRecipeNow: () => ({ mutate: state.runRecipe, isPending: false }),
    useSetRecipeArchived: () => ({
      mutate: state.setRecipeArchived,
      isPending: false,
    }),
  }
})
vi.mock("@/components/ui/button", () => ({
  Button: (props: ComponentProps<"button">) => <button {...props} />,
  buttonVariants: () => "",
}))
vi.mock("@/i18n", () => ({
  msg: (value: string) => value,
  Plural: (props: { children: JSX.Element }) => <>{props.children}</>,
  T: (props: { children: JSX.Element }) => <>{props.children}</>,
  Var: (props: { children: JSX.Element }) => <>{props.children}</>,
  useT: () => (value: string, vars?: Record<string, unknown>) =>
    value.replace(/\{\{(\w+)\}\}/g, (_, key) => String(vars?.[key])),
}))
vi.mock("@/components/automations/AutomationDetail", () => ({
  AutomationDetail: (props: {
    automation: { name: string }
    onBack?: () => void
    onDelete?: () => void
  }) => (
    <>
      <button type="button" onClick={() => props.onBack?.()}>
        Back to workflows
      </button>
      <button type="button" onClick={() => props.onDelete?.()}>
        Page deletes
      </button>
      <p data-testid="automation-page">{props.automation.name}</p>
    </>
  ),
}))
vi.mock("@/components/automations/AutomationRunDetail", () => ({
  AutomationRunDetail: (props: { onBack: () => void }) => (
    <button type="button" onClick={() => props.onBack()}>
      Back to workflow
    </button>
  ),
}))
vi.mock("@/components/automations/automationsShared", () => ({
  fmtCost: (value: number) => String(value),
  fmtShortDateTime: (value?: string | null) =>
    value ? new Date(value).toLocaleString() : "—",
  StatusBadge: () => null,
}))
vi.mock("@/components/automations/cronFormat", () => ({
  cronError: () => null,
  formatCron: () => "Every day at 9:00 AM",
}))
vi.mock("@/components/recipes/RecipeDetail", () => ({
  RecipeDetail: (props: {
    recipe: { name: string }
    onBack?: () => void
    askInputs?: boolean
    onInputsClosed?: () => void
    initialRunOrder?: string
    onRunOrderChange?: (order: string) => void
    onSelectRun?: (id: string) => void
    onSelectScheduleRun?: (automationId: string, runId: string) => void
  }) => (
    <>
      <button type="button" onClick={() => props.onBack?.()}>
        Back to workflows
      </button>
      <p data-testid="recipe-page">{props.recipe.name}</p>
      <p>Asks for inputs: {props.askInputs ? "yes" : "no"}</p>
      <p>Order: {props.initialRunOrder ?? "default"}</p>
      <button type="button" onClick={() => props.onRunOrderChange?.("oldest")}>
        Sort oldest first
      </button>
      <button
        type="button"
        data-run-id="run-9"
        onClick={() => props.onSelectRun?.("run-9")}
      >
        Open run
      </button>
      <button
        type="button"
        data-run-id="run-8"
        onClick={() => props.onSelectScheduleRun?.("automation-1", "run-8")}
      >
        Open scheduled run
      </button>
    </>
  ),
}))
vi.mock("@/components/recipes/RecipeRunDetail", () => ({
  RecipeRunDetail: (props: {
    runId: string
    onBack?: () => void
    onFix?: (recipeId: string) => void
  }) => (
    <section data-testid="run-page">
      <p>Run {props.runId}</p>
      <button type="button" onClick={() => props.onBack?.()}>
        Back to workflow
      </button>
      <button type="button" onClick={() => props.onFix?.("recipe-edit")}>
        Fix it
      </button>
    </section>
  ),
}))
vi.mock("./WorkflowTemplateGallery", () => ({
  WorkflowTemplateGallery: () => <p>Start from a template</p>,
}))
vi.mock("./WorkflowEditor", () => ({
  WorkflowEditor: (props: {
    seedName?: string
    seedSteps?: unknown[]
    seedInputs?: unknown[]
    seedDescription?: string
    seedAdvancedSpec?: unknown
    seedRunsInChat?: boolean
    source?: unknown
    toolsNotInTrace?: string[]
    fromChat?: boolean
    seedSchedule?: unknown
    revisePrompt?: string
    entry?: string
    seedDraftId?: string
    starters?: () => unknown
    seedPrompt?: string
    onDescription?: (text: string) => void
    onCreated?: (recipeId: string) => void
    onSaved?: (saved: { recipeId: string }) => void
    onDone: () => void
  }) => (
    <>
      <p>Editor: {props.seedName || "New workflow"}</p>
      {/* The real editor shows these only while a new workflow is blank. */}
      {props.seedName ? null : (props.starters?.() as never)}
      {/* Stand-ins for the editor's Create and Cancel. */}
      <button type="button" onClick={() => props.onCreated?.("recipe-new")}>
        Editor creates it
      </button>
      <button type="button" onClick={() => props.onDone()}>
        Editor cancels
      </button>
      <button
        type="button"
        onClick={() => {
          props.onSaved?.({ recipeId: "recipe-edit" })
          props.onDone()
        }}
      >
        Editor saves
      </button>
      <textarea
        aria-label="Describe it"
        value={props.seedPrompt ?? ""}
        onInput={(e) => props.onDescription?.(e.currentTarget.value)}
      />
      <pre data-testid="editor-seed">
        {JSON.stringify({
          steps: props.seedSteps?.length ?? 0,
          // Whether each step finishes with suggested next steps, as the
          // editor (simple or graph) was handed it; absent when none says.
          ...(() => {
            const flags = (
              (props.seedSteps ??
                (props.seedAdvancedSpec as { steps?: unknown[] } | undefined)
                  ?.steps ??
                []) as { suggestNextSteps?: boolean }[]
            ).map((step) => step.suggestNextSteps ?? null)
            return flags.some((flag) => flag !== null)
              ? { nextSteps: flags }
              : {}
          })(),
          inputs: props.seedInputs,
          // What a simple edit must hand back untouched; absent when the
          // workflow has neither.
          ...(props.seedDescription
            ? { description: props.seedDescription }
            : {}),
          ...(() => {
            const limits = (
              (props.seedSteps ?? []) as { limits?: Record<string, unknown> }[]
            ).map((step) => step.limits ?? null)
            return limits.some(
              (l) => l && Object.values(l).some((v) => v !== undefined)
            )
              ? { limits }
              : {}
          })(),
          graph: !!props.seedAdvancedSpec,
          ...(props.seedRunsInChat ? { runsInChat: true } : {}),
          source: props.source,
          toolsNotInTrace: props.toolsNotInTrace,
          fromChat: props.fromChat,
          schedule: props.seedSchedule,
          ...(props.entry ? { entry: props.entry } : {}),
          ...(props.seedDraftId ? { draftId: props.seedDraftId } : {}),
          ...(props.revisePrompt ? { revisePrompt: props.revisePrompt } : {}),
        })}
      </pre>
    </>
  ),
}))

// Edit is the row's explicit action; clicking the row itself opens
// the workflow's page.
async function configure(name: RegExp) {
  const open = await screen.findByRole("button", { name })
  const row = open.closest(".workflow-directory-row") as HTMLElement
  return within(row).getByRole("button", { name: /^Edit / })
}

function renderSurface(client: QueryClient) {
  return render(() => (
    <QueryClientProvider client={client}>
      <ConfirmationDialogProvider>
        <Loading fallback={<p data-testid="settings-suspended">Loading</p>}>
          <WorkflowsSurface />
        </Loading>
      </ConfirmationDialogProvider>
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
  params.reset()
  activeGraphMock.set({ alias: "main", kgID: "", ready: true })
  state.recommendations = []
  state.events = []
  state.runRecipe.mockReset()
  state.setRecipeArchived.mockReset().mockResolvedValue(recipe)
  state.draftRecommendation.mockReset()
  state.answerRecommendation.mockReset().mockResolvedValue({ ok: undefined })
  state.openThread.mockReset()
  state.answerSuggestion.mockReset().mockResolvedValue({ ok: undefined })
  state.pairLookup.mockReset().mockResolvedValue({ ok: {} })
  setTestFlags(WORKFLOW_FLAGS_ON)
  flush()
  window.localStorage.clear()
  state.automationsPending = undefined
  state.automationsOverride = undefined
  state.spaceAutomations = undefined
  state.mainAutomations = undefined
  state.recipesPending = undefined
  state.actionsPending = undefined
  state.toolsPending = undefined
  state.showRecipes = false
  state.recipeDetail.mockReset().mockResolvedValue(recipe)
  state.fetch.mockReset()
  state.fetch.mockImplementation((url) => {
    if (url === "/api/v2/users/workflow-user/recipes")
      return (
        state.recipesPending?.promise ??
        Promise.resolve(state.showRecipes ? { recipes: [recipe] } : recipes)
      )
    if (url === "/api/v2/users/workflow-user/recipes/recipe-edit")
      return state.recipeDetail()
    if (url.startsWith("/api/v2/users/workflow-user/recipe-actions"))
      return state.actionsPending?.promise ?? Promise.resolve(actions)
    if (url === "/api/v2/users/workflow-user/automation-tools")
      return state.toolsPending?.promise ?? Promise.resolve(tools)
    if (url === "/api/v2/users/workflow-user/workflow-recommendations")
      return Promise.resolve({ recommendations: state.recommendations })
    return Promise.reject(new Error(`Unexpected request ${url}`))
  })
})

describe("workflow edit loading", () => {
  const client = () =>
    new QueryClient({ defaultOptions: { queries: { retry: false } } })

  it("shows loading, reports a detail failure, and retries into the editor", async () => {
    state.showRecipes = true
    const pending = deferred<unknown>()
    state.recipeDetail.mockReturnValueOnce(pending.promise)
    renderSurface(client())

    fireEvent.click(await configure(/^Research workflow/))
    flush()

    flush()
    expect(screen.getByRole("status")).toHaveTextContent("Loading workflow")
    state.recipeDetail.mockRejectedValue(new Error("Connection unavailable"))
    pending.reject(new Error("Connection unavailable"))

    flush()
    expect(
      await screen.findByRole("alert", {}, { timeout: 10000 })
    ).toHaveTextContent("Couldn't open this workflow")
    const attempts = state.recipeDetail.mock.calls.length
    state.recipeDetail.mockResolvedValue(recipe)

    fireEvent.click(
      screen.getByRole("button", { name: "Retry opening workflow" })
    )
    flush()

    flush()
    expect(await screen.findByText("Editor: Research workflow")).toBeVisible()

    flush()
    expect(state.recipeDetail).toHaveBeenCalledTimes(attempts + 1)
  }, 15000)

  it("opens a linear workflow with inputs in the simple editor, inputs and all", async () => {
    state.showRecipes = true
    const inputSchema = [
      {
        name: "topic",
        type: "string",
        required: true,
        default: "AI",
        description: "What to research",
      },
    ]
    state.recipeDetail.mockResolvedValue({
      ...recipe,
      description: "Researches a topic and writes it up.",
      inputSchema,
      steps: [
        {
          id: "step-1",
          recipeId: "recipe-edit",
          position: 0,
          name: "Research",
          kind: "agentic",
          goal: "Research inputs.topic",
          timeoutSeconds: 600,
          maxToolCalls: 12,
          maxTurns: 9,
          budgetMillicents: 5000,
          createdAt: "2026-09-19",
          updatedAt: "2026-09-19",
        },
      ],
    })
    renderSurface(client())

    fireEvent.click(await configure(/^Research workflow/))
    flush()

    flush()
    expect(await screen.findByText("Editor: Research workflow")).toBeVisible()
    // The description and each step's limits go to the editor too: it shows
    // neither, and a save that left them out cleared or reset them.

    flush()
    expect(
      JSON.parse(screen.getByTestId("editor-seed").textContent ?? "")
    ).toMatchObject({
      steps: 1,
      inputs: inputSchema,
      description: "Researches a topic and writes it up.",
      limits: [
        {
          timeoutSeconds: 600,
          maxToolCalls: 12,
          maxTurns: 9,
          budgetMillicents: 5000,
        },
      ],
      graph: false,
    })
  })

  // A question is one of the plain editor's steps: the Workflows page opens
  // it there, as the in-chat card does, not in the graph editor.
  it("opens a workflow that asks a question in the simple editor", async () => {
    state.showRecipes = true
    const at = { createdAt: "2026-09-19", updatedAt: "2026-09-19" }
    state.recipeDetail.mockResolvedValue({
      ...recipe,
      steps: [
        {
          id: "step-1",
          recipeId: "recipe-edit",
          position: 0,
          name: "Pick a tone",
          kind: "ask",
          control: { prompt: "Which tone?", questions: [{ name: "tone" }] },
          ...at,
        },
        {
          id: "step-2",
          recipeId: "recipe-edit",
          position: 1,
          name: "Write",
          kind: "agentic",
          goal: "Write it in that tone",
          ...at,
        },
      ],
    })
    renderSurface(client())

    fireEvent.click(await configure(/^Research workflow/))
    flush()

    flush()
    expect(await screen.findByText("Editor: Research workflow")).toBeVisible()

    flush()
    expect(
      JSON.parse(screen.getByTestId("editor-seed").textContent ?? "")
    ).toMatchObject({ steps: 2, graph: false })
  })

  // The editor writes runsInChat on every save, so editing a guide without
  // being told it is one would save it as an ordinary workflow.
  it("opens a guide in the editor as a guide", async () => {
    state.showRecipes = true
    state.recipeDetail.mockResolvedValue({ ...recipe, runsInChat: true })
    renderSurface(client())

    fireEvent.click(await configure(/^Research workflow/))
    flush()

    flush()
    expect(await screen.findByText("Editor: Research workflow")).toBeVisible()

    flush()
    expect(
      JSON.parse(screen.getByTestId("editor-seed").textContent ?? "")
    ).toMatchObject({ runsInChat: true, graph: false })
  })

  it("hands either editor a step's suggested next steps as the workflow has them", async () => {
    state.showRecipes = true
    const step = (id: string, over: Record<string, unknown>) => ({
      id,
      recipeId: "recipe-edit",
      position: 0,
      name: "Research",
      kind: "agentic",
      goal: "Research the topic",
      allowedTools: [],
      autoApproveTools: [],
      createdAt: "2026-09-19",
      updatedAt: "2026-09-19",
      ...over,
    })
    // As the backend returns it: the goal as written and the flag.
    const steps = [
      step("step-1", { suggestNextSteps: true }),
      step("step-2", { position: 1, name: "Tidy" }),
    ]
    state.recipeDetail.mockResolvedValue({ ...recipe, steps })
    const linear = renderSurface(client())

    fireEvent.click(await configure(/^Research workflow/))
    flush()

    await screen.findByText("Editor: Research workflow")

    flush()
    expect(
      JSON.parse(screen.getByTestId("editor-seed").textContent ?? "")
    ).toMatchObject({ graph: false, nextSteps: [true, null] })
    linear.unmount()

    // A workflow with a branch opens in the graph editor: same flags.
    state.recipeDetail.mockResolvedValue({
      ...recipe,
      steps,
      edges: [
        {
          id: "e1",
          recipeId: "recipe-edit",
          fromStepId: "step-1",
          toStepId: "step-2",
          kind: "branch",
          guard: null,
          ordinal: 0,
          maxIterations: 0,
        },
      ],
    })
    renderSurface(client())

    fireEvent.click(await configure(/^Research workflow/))
    flush()

    await screen.findByText("Editor: Research workflow")

    flush()
    expect(
      JSON.parse(screen.getByTestId("editor-seed").textContent ?? "")
    ).toMatchObject({ graph: true, nextSteps: [true, null] })
  })

  it("opens a draft from its link even when the list on screen predates it", async () => {
    // The first list has no such draft (it was made a moment ago); the link
    // asks for a fresh one instead of giving up.
    let lists = 0
    const base = state.fetch.getMockImplementation()
    state.fetch.mockImplementation((url) => {
      if (url === "/api/v2/users/workflow-user/recipes") {
        lists += 1
        return Promise.resolve(
          lists === 1
            ? { recipes: [] }
            : { recipes: [{ ...recipe, status: "draft" }] }
        )
      }
      return base ? base(url) : Promise.resolve({})
    })
    params.reset({ draft: "recipe-edit" })
    renderSurface(client())
    await screen.findByText("Editor: Research workflow")

    flush()
    expect(lists).toBeGreaterThanOrEqual(2)
    // The link is used once: it is taken off the address.

    flush()
    expect(state.setParams).toHaveBeenCalledWith(
      { draft: undefined },
      { replace: true }
    )
  })

  it("reopens a draft with the schedule its request asked for", async () => {
    // A draft has no schedule row yet; the plan it was built from holds the
    // schedule, and the editor is seeded with it instead of "when I start it".
    const base = state.fetch.getMockImplementation()
    const draft = { ...recipe, status: "draft", plan: { cron: "0 9 * * 1" } }
    state.fetch.mockImplementation((url) => {
      if (url === "/api/v2/users/workflow-user/recipes")
        return Promise.resolve({ recipes: [draft] })
      if (url === "/api/v2/users/workflow-user/recipes/recipe-edit")
        return Promise.resolve(draft)
      return base ? base(url) : Promise.resolve({})
    })
    params.reset({ draft: "recipe-edit" })
    renderSurface(client())
    await screen.findByText("Editor: Research workflow")

    flush()
    expect(
      JSON.parse(screen.getByTestId("editor-seed").textContent ?? "")
    ).toMatchObject({ schedule: { runMode: "cron", cronExpr: "0 9 * * 1" } })
  })

  it("reopens a draft as it is now, not as it was last read", async () => {
    // Autosave writes the draft without touching the copy kept here, and the
    // editor would then save the old steps over the new ones.
    const base = state.fetch.getMockImplementation()
    const draft = { ...recipe, status: "draft" }
    state.fetch.mockImplementation((url) =>
      url === "/api/v2/users/workflow-user/recipes"
        ? Promise.resolve({ recipes: [draft] })
        : base
          ? base(url)
          : Promise.resolve({})
    )
    const fresh = deferred<unknown>()
    state.recipeDetail.mockReturnValue(fresh.promise)
    const queryClient = client()
    queryClient.setQueryData(["recipe", "recipe-edit"], draft, {
      updatedAt: Date.now() - 1_000,
    })
    params.reset({ draft: "recipe-edit" })
    renderSurface(queryClient)
    await waitFor(() => expect(state.recipeDetail).toHaveBeenCalled())
    flush()
    expect(screen.queryByText(/^Editor:/)).toBeNull()

    fresh.resolve({ ...draft, name: "Renamed last time" })
    expect(await screen.findByText("Editor: Renamed last time")).toBeVisible()
  })

  it("says so when a draft link points at a workflow a fresh list lacks too", async () => {
    const said = vi.spyOn(toast, "error").mockImplementation(() => "")
    params.reset({ draft: "gone" })
    renderSurface(client())
    await vi.waitFor(() =>
      expect(state.setParams).toHaveBeenCalledWith(
        { draft: undefined },
        { replace: true }
      )
    )
    flush()

    flush()
    expect(screen.queryByText(/^Editor:/)).toBeNull()

    flush()
    expect(said).toHaveBeenCalledWith(
      "That workflow isn't in your list anymore."
    )
    said.mockRestore()
  })

  it.each(["New", "Daily project brief"])(
    "ignores a late recipe after opening %s",
    async (destination) => {
      state.showRecipes = true
      const pending = deferred<unknown>()
      state.recipeDetail.mockReturnValueOnce(pending.promise)
      const queryClient = client()
      renderSurface(queryClient)

      fireEvent.click(await configure(/^Research workflow/))
      flush()

      fireEvent.click(
        destination === "New"
          ? screen.getByRole("button", { name: /New/ })
          : await configure(new RegExp(`^${destination}`))
      )
      flush()

      const expected = destination === "New" ? "New workflow" : destination

      flush()
      expect(screen.getByText(`Editor: ${expected}`)).toBeVisible()
      // Starting from scratch offers the templates; an edit does not.
      if (destination === "New")
        expect(screen.getByText("Start from a template")).toBeVisible()
      else expect(screen.queryByText("Start from a template")).toBeNull()
      pending.resolve(recipe)
      await pending.promise
      await new Promise((done) => setTimeout(done, 0))

      flush()
      expect(screen.getByText(`Editor: ${expected}`)).toBeVisible()

      flush()
      expect(screen.queryByText("Editor: Research workflow")).toBeNull()
    }
  )
})

afterEach(() => cleanup())

describe("WorkflowsSurface query resets", () => {
  it("distinguishes editing a workflow from running it and labels the recorded result", async () => {
    const client = new QueryClient({
      defaultOptions: { queries: { retry: false } },
    })
    renderSurface(client)
    await screen.findByRole("button", { name: /^Daily project brief/ })
    client.setQueryData(["automations", "", "workflow-user"], {
      automations: [
        {
          ...automation,
          lastRunStatus: "completed",
          lastRunAt: "2026-09-20T12:00:00Z",
        },
      ],
    })
    flush()

    flush()
    expect(await screen.findByText("Last run")).toBeVisible()

    flush()
    expect(screen.getByText("Edit")).toBeVisible()

    flush()
    expect(
      screen.getByRole("button", { name: "Run now: Daily project brief" })
    ).toHaveTextContent("Run now")

    flush()
    expect(
      document.querySelector('time[datetime="2026-09-20T12:00:00Z"]')
    ).toBeInTheDocument()
    client.clear()
  })

  it("keeps the focused row, list, approval, and skips catalog downloads through delayed resets", async () => {
    const client = new QueryClient({
      defaultOptions: {
        queries: { retry: false },
        mutations: { retry: false },
      },
    })
    renderSurface(client)

    const row = await screen.findByRole("button", {
      name: /^Daily project brief/,
    })
    row.focus()
    const originalRow = row

    flush()
    expect(screen.getByText("Send report")).toBeVisible()

    expect(state.fetch).not.toHaveBeenCalledWith(
      "/api/v2/users/workflow-user/automation-tools"
    )
    const resets = [
      {
        key: ["automations", "", "workflow-user"],
        set: (value: Deferred<unknown>) => (state.automationsPending = value),
        body: automations,
      },
      {
        key: ["recipes", "", "workflow-user"],
        set: (value: Deferred<unknown>) => (state.recipesPending = value),
        body: recipes,
      },
      {
        key: ["recipe-pending-actions", "", "workflow-user"],
        set: (value: Deferred<unknown>) => (state.actionsPending = value),
        body: actions,
      },
    ] as const

    for (const reset of resets) {
      const pending = deferred<unknown>()
      reset.set(pending)
      void client.resetQueries({ queryKey: reset.key, exact: true })
      await waitForPending(client, reset.key)

      flush()
      expect(screen.queryByTestId("settings-suspended")).toBeNull()

      flush()
      expect(screen.queryByText("Loading…")).toBeNull()

      flush()
      expect(screen.getByRole("button", { name: /^Daily project brief/ })).toBe(
        originalRow
      )

      flush()
      expect(document.activeElement).toBe(originalRow)

      flush()
      expect(screen.getByText("Send report")).toBeVisible()

      pending.resolve(reset.body)
      await waitForSuccess(client, reset.key)

      flush()
      expect(screen.getByRole("button", { name: /^Daily project brief/ })).toBe(
        originalRow
      )

      flush()
      expect(document.activeElement).toBe(originalRow)
    }

    expect(state.fetch).not.toHaveBeenCalledWith(
      "/api/v2/users/workflow-user/automation-tools"
    )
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

    flush()
    expect(screen.getByRole("button", { name: /^Updated project brief/ })).toBe(
      originalRow
    )

    flush()
    expect(document.activeElement).toBe(originalRow)

    const settledEmpty = deferred<unknown>()
    state.automationsPending = settledEmpty
    void client.resetQueries({
      queryKey: ["automations", "", "workflow-user"],
      exact: true,
    })
    await waitForPending(client, ["automations", "", "workflow-user"])

    flush()
    expect(screen.getByRole("button", { name: /^Updated project brief/ })).toBe(
      originalRow
    )
    settledEmpty.resolve({ automations: [] })
    await waitForSuccess(client, ["automations", "", "workflow-user"])
    await waitFor(() =>
      expect(
        screen.queryByRole("button", { name: /^Updated project brief/ })
      ).toBeNull()
    )
  })
})

describe("WorkflowsSurface row actions", () => {
  beforeEach(() => {
    state.setParams.mockReset()
    flush()

    state.runAutomation.mockReset()
  })

  it("opens the workflow's page from the row, not the editor", async () => {
    renderSurface(
      new QueryClient({ defaultOptions: { queries: { retry: false } } })
    )

    fireEvent.click(
      await screen.findByRole("button", { name: /^Daily project brief/ })
    )
    flush()

    flush()
    expect(state.setParams).toHaveBeenCalledWith(
      { a: "automation-1", r: undefined, run: undefined },
      { replace: true }
    )

    flush()
    expect(screen.queryByText(/Editor:/)).toBeNull()
  })

  it("returns focus to New workflow when the editor it opened closes", async () => {
    renderSurface(
      new QueryClient({ defaultOptions: { queries: { retry: false } } })
    )

    const newWorkflow = await screen.findByRole("button", {
      name: "New workflow",
    })
    newWorkflow.focus()
    fireEvent.click(newWorkflow)
    flush()
    fireEvent.click(
      await screen.findByRole("button", { name: "Editor cancels" })
    )
    flush()

    // The list re-renders the button as a new node; focus finds it anyway.
    await waitFor(() =>
      expect(document.activeElement).toBe(
        screen.getByRole("button", { name: "New workflow" })
      )
    )
  })

  it("backs out of a new workflow on Escape and keeps what was typed", async () => {
    renderSurface(
      new QueryClient({ defaultOptions: { queries: { retry: false } } })
    )
    const open = async () => {
      const button = await screen.findByRole("button", {
        name: "New workflow",
      })
      button.focus()
      fireEvent.click(button)
      flush()
      return screen.findByLabelText<HTMLTextAreaElement>("Describe it")
    }

    // Nothing is open, so Escape is left to Settings.
    await screen.findByRole("button", { name: "New workflow" })
    expect(runSettingsEscapeStep()).toBe(false)

    fireEvent.input(await open(), { target: { value: "Email me on Mondays" } })
    expect(runSettingsEscapeStep()).toBe(true)
    flush()
    await waitFor(() =>
      expect(document.activeElement).toBe(
        screen.getByRole("button", { name: "New workflow" })
      )
    )
    expect(runSettingsEscapeStep()).toBe(false)

    // Reopening has the description; Cancel lets it go.
    expect((await open()).value).toBe("Email me on Mondays")
    fireEvent.click(screen.getByRole("button", { name: "Editor cancels" }))
    flush()
    expect((await open()).value).toBe("")
  })

  it("says a guide starts in a chat, not that it runs now", async () => {
    const client = new QueryClient({
      defaultOptions: { queries: { retry: false } },
    })
    state.showRecipes = true
    renderSurface(client)
    await screen.findByRole("button", { name: "Run now: Research workflow" })
    client.setQueriesData(
      { queryKey: ["recipes"] },
      {
        recipes: [{ ...recipe, runsInChat: true }],
      }
    )
    flush()
    expect(
      await screen.findByRole("button", {
        name: "Start in a chat: Research workflow",
      })
    ).toHaveTextContent("Start in a chat")
    expect(screen.getByText("Runs in a chat when you start it")).toBeTruthy()
    expect(
      screen.queryByRole("button", { name: "Run now: Research workflow" })
    ).toBeNull()
  })

  it("lands on the live run after Run now", async () => {
    state.runAutomation.mockImplementation(async (_id: string) => ({
      id: "run-1",
      recipeRunId: "",
    }))
    renderSurface(
      new QueryClient({ defaultOptions: { queries: { retry: false } } })
    )
    await screen.findByRole("button", { name: /^Daily project brief/ })

    fireEvent.click(
      screen.getByRole("button", { name: "Run now: Daily project brief" })
    )
    flush()

    flush()
    expect(state.runAutomation).toHaveBeenCalledWith("automation-1")

    flush()
    await waitFor(() =>
      expect(state.setParams).toHaveBeenCalledWith(
        { a: "automation-1", r: undefined, run: "run-1" },
        { replace: true }
      )
    )
  })
})

describe("WorkflowsSurface drafts from chat", () => {
  beforeEach(() => state.setParams.mockReset())

  const inputSchema = [
    {
      name: "repo",
      type: "string" as const,
      required: false,
      default: "ditto-app",
      description: "",
    },
  ]
  it.each([
    [false, { steps: 1, inputs: inputSchema, graph: false }],
    [true, { steps: 0, graph: true }],
  ])(
    "opens the editor on a Save as workflow draft (graph: %s)",
    async (needsGraph, shape) => {
      renderSurface(
        new QueryClient({ defaultOptions: { queries: { retry: false } } })
      )
      await screen.findByRole("button", { name: /^Daily project brief/ })
      const source = { sessionId: "main", pairIds: ["pair-1"] }
      openWorkflowTarget({
        draft: {
          draft: {
            name: "Weekly PR digest",
            needsGraph,
            spec: { name: "Weekly PR digest", steps: [], inputSchema },
            steps: [{ type: "agentic", goal: "Gather PRs" }],
          },
          source,
          toolsNotInTrace: ["notify_me"],
        },
      })

      flush()
      expect(await screen.findByText("Editor: Weekly PR digest")).toBeVisible()

      flush()
      expect(
        JSON.parse(screen.getByTestId("editor-seed").textContent ?? "")
      ).toEqual({
        ...shape,
        source,
        toolsNotInTrace: ["notify_me"],
        fromChat: true,
      })
      // Reviewing a draft from chat: no template gallery above it.

      flush()
      expect(screen.queryByText("Start from a template")).toBeNull()
      // A new workflow, not a detail page left open underneath.

      flush()
      expect(state.setParams).toHaveBeenCalledWith(
        { a: undefined, r: undefined, run: undefined },
        { replace: true }
      )
    }
  )

  it("starts When it runs where the chat said, and nowhere when it didn't", async () => {
    renderSurface(
      new QueryClient({ defaultOptions: { queries: { retry: false } } })
    )
    await screen.findByRole("button", { name: /^Daily project brief/ })
    openWorkflowTarget({
      draft: {
        draft: {
          name: "Weekly PR digest",
          needsGraph: false,
          spec: { name: "Weekly PR digest", steps: [] },
          steps: [{ type: "agentic", goal: "Gather PRs" }],
        },
        suggestedSchedule: {
          runMode: "recurring",
          cron: "0 9 * * 1",
          timezone: "",
          note: "Mondays at 9:00",
        },
      },
    })
    await screen.findByText("Editor: Weekly PR digest")

    flush()
    expect(
      JSON.parse(screen.getByTestId("editor-seed").textContent ?? "").schedule
    ).toEqual({
      runMode: "cron",
      cronExpr: "0 9 * * 1",
      timezone: "",
      suggestedNote: "Mondays at 9:00",
    })
  })
})

describe("suggested workflows", () => {
  const digest = {
    id: "rec-digest",
    title: "Weekly PR digest",
    summary: "",
    why: "Every Monday you ask what merged.",
    confidence: 0.92,
    cadence: { kind: "weekly", note: "Mondays" },
    suggestedSchedule: {
      runMode: "recurring",
      cron: "0 9 * * 1",
      timezone: "",
      note: "Mondays at 9:00",
    },
    occurrences: [
      {
        pairId: "p2",
        sessionId: "chat-2",
        title: "What merged this week",
        at: "2026-09-28T09:12:00Z",
        sourceKind: "chat",
      },
      {
        pairId: "p1",
        sessionId: "imported-1",
        title: "PR digest (ChatGPT)",
        at: "2026-09-21T09:12:00Z",
        sourceKind: "imported",
      },
    ],
    status: "open",
  }
  const client = () =>
    new QueryClient({ defaultOptions: { queries: { retry: false } } })

  it("Review opens the review editor on the draft; the suggestion is accepted only when the workflow is created", async () => {
    state.recommendations = [digest]
    state.draftRecommendation.mockImplementation(async () => {
      state.events.push("draft")
      return {
        ok: {
          name: "Weekly backend PR digest",
          description: "",
          steps: [
            {
              name: "Collect",
              key: "merged",
              kind: "agentic",
              goal: "Collect merged PRs",
              script: "",
              outputKey: "merged",
              control: null,
              allowedTools: [],
              autoApproveTools: [],
              onError: "stop",
              condition: null,
            },
          ],
          edges: [],
          inputSchema: [],
          issues: [],
          model: "",
          attempts: 1,
          ok: true,
          source: { sessionId: "chat-2", pairIds: ["p2"] },
          toolsNotInTrace: [],
          // The draft names no schedule: the suggestion's own is used.
          suggestedSchedule: undefined,
        },
      }
    })
    renderSurface(client())

    flush()
    expect(
      await screen.findByRole("heading", { name: "Suggested for you" })
    ).toBeVisible()
    // Seeing the page is what clears the nav count.

    flush()
    expect(
      JSON.parse(
        window.localStorage.getItem(
          "ditto.workflowRecommendations.seen.workflow-user"
        ) ?? "[]"
      )
    ).toEqual(["rec-digest"])

    fireEvent.click(screen.getByRole("button", { name: "Review" }))
    flush()

    flush()
    expect(
      await screen.findByText("Editor: Weekly backend PR digest")
    ).toBeVisible()
    const seed = JSON.parse(screen.getByTestId("editor-seed").textContent ?? "")

    flush()
    expect(seed.fromChat).toBe(true)

    flush()
    expect(seed.source).toEqual({ sessionId: "chat-2", pairIds: ["p2"] })

    flush()
    expect(seed.schedule).toEqual({
      runMode: "cron",
      cronExpr: "0 9 * * 1",
      timezone: "",
      suggestedNote: "Mondays at 9:00",
    })

    flush()
    expect(seed.entry).toBe("recommendation")
    // Opening the draft is not an answer.

    flush()
    expect(state.events).toEqual(["draft"])

    flush()
    expect(state.answerRecommendation).not.toHaveBeenCalled()

    // Cancelled: the suggestion is still there, untouched.

    fireEvent.click(screen.getByRole("button", { name: "Editor cancels" }))
    flush()

    flush()
    expect(
      await screen.findByRole("heading", { name: "Weekly PR digest" })
    ).toBeVisible()

    flush()
    expect(state.answerRecommendation).not.toHaveBeenCalled()

    // Created: now it is accepted, and gone from the list.

    fireEvent.click(screen.getByRole("button", { name: "Review" }))
    flush()

    await screen.findByText("Editor: Weekly backend PR digest")

    fireEvent.click(screen.getByRole("button", { name: "Editor creates it" }))
    flush()

    flush()
    expect(state.events).toEqual(["draft", "draft", "status:accepted"])

    flush()
    expect(state.answerRecommendation).toHaveBeenCalledExactlyOnceWith(
      "workflow-user",
      "rec-digest",
      "accepted"
    )

    fireEvent.click(screen.getByRole("button", { name: "Editor cancels" }))
    flush()

    await waitFor(() =>
      expect(
        screen.queryByRole("heading", { name: "Weekly PR digest" })
      ).not.toBeInTheDocument()
    )
  })

  it("accepts a chat's offer when the workflow drafted from it is created, not when its draft opens", async () => {
    state.answerSuggestion.mockResolvedValue({
      ok: {
        pairId: "pair-7",
        suggestion: {
          version: 1,
          status: "accepted",
          stepCount: 9,
          toolCount: 3,
          integrations: [],
          title: "Weekly PR digest",
          signature: "sig",
        },
      },
    })
    renderSurface(client())
    openWorkflowTarget({
      draft: {
        draft: {
          name: "Weekly PR digest",
          needsGraph: false,
          spec: { name: "Weekly PR digest", steps: [], inputSchema: [] },
          steps: [{ type: "agentic", goal: "Collect merged PRs" }],
        },
        source: { sessionId: "main", pairIds: ["pair-7"] },
        origin: { entry: "chip", suggestionPairId: "pair-7" },
        draftId: "kept-1",
      },
    })
    await screen.findByText("Editor: Weekly PR digest")
    const seed = JSON.parse(screen.getByTestId("editor-seed").textContent ?? "")

    flush()
    expect(seed.entry).toBe("chip")
    // A draft kept while the person was elsewhere is continued, not copied.

    flush()
    expect(seed.draftId).toBe("kept-1")

    flush()
    expect(state.answerSuggestion).not.toHaveBeenCalled()

    fireEvent.click(screen.getByRole("button", { name: "Editor creates it" }))
    flush()

    flush()
    expect(state.answerSuggestion).toHaveBeenCalledExactlyOnceWith(
      "workflow-user",
      "pair-7",
      "accepted"
    )

    flush()
    expect(state.answerRecommendation).not.toHaveBeenCalled()
  })

  it("shows no suggestions with workflow_recommendations off", async () => {
    setTestFlags({ ...WORKFLOW_FLAGS_ON, workflow_recommendations: false })
    flush()
    state.recommendations = [digest]
    renderSurface(client())
    await screen.findByRole("button", { name: /^Daily project brief/ })

    flush()
    expect(
      screen.queryByRole("heading", { name: "Suggested for you" })
    ).not.toBeInTheDocument()

    flush()
    expect(
      state.fetch.mock.calls.some(([url]) =>
        String(url).includes("workflow-recommendations")
      )
    ).toBe(false)
  })

  it("opens a chat a suggestion came from, imported ones included", async () => {
    state.recommendations = [digest]
    renderSurface(client())

    fireEvent.click(await screen.findByRole("button", { name: /Show chats/ }))
    flush()

    fireEvent.click(
      screen.getByRole("button", { name: /PR digest \(ChatGPT\)/ })
    )
    flush()

    await waitFor(() =>
      expect(state.openThread).toHaveBeenCalledWith("imported-1")
    )
  })

  it("brings the starter prompt's suggestion into view", async () => {
    const more = [1, 2, 3].map((n) => ({
      ...digest,
      id: `rec-${n}`,
      title: `Suggestion ${n}`,
    }))
    state.recommendations = [...more, digest]
    renderSurface(client())
    await screen.findByRole("heading", { name: "Suggestion 1" })

    flush()
    expect(
      screen.queryByRole("heading", { name: "Weekly PR digest" })
    ).not.toBeInTheDocument()
    openWorkflowTarget({ recommendationId: "rec-digest" })
    const heading = await screen.findByRole("heading", {
      name: "Weekly PR digest",
    })
    await waitFor(() =>
      expect(document.activeElement).toBe(heading.closest("li"))
    )
  })
})

describe("a run's page", () => {
  const client = () =>
    new QueryClient({ defaultOptions: { queries: { retry: false } } })
  beforeEach(() => state.setParams.mockReset())

  it("Back to workflow leaves the run for the workflow's page", async () => {
    state.showRecipes = true
    params.reset({ r: "recipe-edit", run: "run-9" })
    renderSurface(client())

    flush()
    expect(await screen.findByText("Run run-9")).toBeVisible()

    fireEvent.click(screen.getByRole("button", { name: "Back to workflow" }))
    flush()

    flush()
    expect(state.setParams).toHaveBeenLastCalledWith(
      { run: undefined },
      { replace: true }
    )
    // The run page is gone; the workflow (still ?r=) is what is selected.
    await waitFor(() => expect(screen.queryByTestId("run-page")).toBeNull())
  })

  it("Escape goes from the run to its workflow, then to the list, then to Settings", async () => {
    state.showRecipes = true
    params.reset({ r: "recipe-edit", run: "run-9" })
    renderSurface(client())
    flush()
    await screen.findByTestId("run-page")

    expect(runSettingsEscapeStep()).toBe(true)
    flush()
    expect(await screen.findByTestId("recipe-page")).toBeVisible()

    expect(runSettingsEscapeStep()).toBe(true)
    flush()
    expect(
      await screen.findByRole("button", { name: "New workflow" })
    ).toBeVisible()
    expect(screen.queryByTestId("recipe-page")).toBeNull()
    expect(runSettingsEscapeStep()).toBe(false)
  })

  it("Fix it opens the workflow's editor asking what should change", async () => {
    state.showRecipes = true
    params.reset({ r: "recipe-edit", run: "run-9" })
    renderSurface(client())

    fireEvent.click(await screen.findByRole("button", { name: "Fix it" }))
    flush()

    flush()
    expect(await screen.findByText("Editor: Research workflow")).toBeVisible()

    flush()
    expect(
      JSON.parse(screen.getByTestId("editor-seed").textContent ?? "")
        .revisePrompt
    ).toBe("The last run found nothing. Make it find results.")
  })

  it("Fix it from a chat card waits for the list, then opens the editor", async () => {
    state.showRecipes = true
    renderSurface(client())
    openWorkflowTarget({ fixRecipeId: "recipe-edit" })

    flush()
    expect(await screen.findByText("Editor: Research workflow")).toBeVisible()
  })
})

// DITTO-1227: a chat card's "Open workflow" names a workflow by id. One this
// list doesn't hold (another space's, or deleted) fell through to the list, so
// the button looked like it did nothing.
describe("opening a workflow the list doesn't hold", () => {
  const client = () =>
    new QueryClient({ defaultOptions: { queries: { retry: false } } })

  it("opens it when the account can read it", async () => {
    params.reset({ r: "recipe-edit" })
    renderSurface(client())

    flush()
    expect(await screen.findByTestId("recipe-page")).toHaveTextContent(
      "Research workflow"
    )
  })

  it("still opens it when the list itself failed to load", async () => {
    const listFails = state.fetch.getMockImplementation()!
    state.fetch.mockImplementation((url) =>
      url === "/api/v2/users/workflow-user/recipes"
        ? Promise.reject(new Error("list unavailable"))
        : listFails(url)
    )
    params.reset({ r: "recipe-edit" })
    renderSurface(client())

    flush()
    expect(
      await screen.findByTestId("recipe-page", {}, { timeout: 10000 })
    ).toHaveTextContent("Research workflow")
  }, 15000)

  it("says it is gone, with its reference, when it can't be opened", async () => {
    state.recipeDetail.mockRejectedValue(
      new DittoHTTPError(404, "Workflow not found", {
        referenceId: "dbcg9j7rfp5mkh68b6u0",
      })
    )
    params.reset({ r: "recipe-edit" })
    renderSurface(client())

    flush()
    expect(await screen.findByRole("alert")).toHaveTextContent(
      "This workflow was deleted, or it isn't in this account."
    )
    expect(screen.getByText(/dbcg9j7rfp5mkh68b6u0/)).toBeInTheDocument()
    expect(screen.queryByTestId("recipe-page")).toBeNull()

    fireEvent.click(screen.getByRole("button", { name: "Dismiss" }))
    flush()
    expect(state.setParams).toHaveBeenLastCalledWith(
      { r: undefined, a: undefined, run: undefined },
      { replace: true }
    )
  })
})

// A deleted workflow whose copy is still cached: the lookup answers 404, but
// the query keeps its old data. That copy must not open as a live page.
describe("opening a deleted workflow that is still cached", () => {
  const client = () =>
    new QueryClient({ defaultOptions: { queries: { retry: false } } })
  const notFound = () => new DittoHTTPError(404, "Workflow not found")
  const goneMessage = "This workflow was deleted, or it isn't in this account."

  it("says it is gone after Back to workflow from its deleted run", async () => {
    state.recipeDetail.mockRejectedValue(notFound())
    const qc = client()
    qc.setQueryData(["recipe", "recipe-edit", "workflow-user"], recipe, {
      updatedAt: 1,
    })
    params.reset({ r: "recipe-edit", run: "run-9" })
    renderSurface(qc)

    flush()
    fireEvent.click(
      await screen.findByRole("button", { name: "Back to workflow" })
    )
    flush()

    expect(await screen.findByRole("alert")).toHaveTextContent(goneMessage)
    expect(screen.queryByTestId("recipe-page")).toBeNull()
  })

  it("says it is gone, and drops the row, when only the list is out of date", async () => {
    state.recipeDetail.mockRejectedValue(notFound())
    state.showRecipes = true
    const qc = client()
    renderSurface(qc)

    flush()
    const row = await screen.findByRole("button", {
      name: /^Research workflow/,
    })
    state.showRecipes = false
    fireEvent.click(row)
    flush()

    expect(await screen.findByRole("alert")).toHaveTextContent(goneMessage)
    expect(screen.queryByTestId("recipe-page")).toBeNull()
    await waitFor(() =>
      expect(
        screen.queryByRole("button", { name: /^Research workflow/ })
      ).toBeNull()
    )
    expect(screen.getByRole("alert")).toHaveTextContent(goneMessage)
  })

  it("keeps the page when a refresh fails for another reason", async () => {
    state.recipeDetail.mockRejectedValue(new DittoHTTPError(500, "oops"))
    const qc = client()
    qc.setQueryData(["recipe", "recipe-edit", "workflow-user"], recipe, {
      updatedAt: 1,
    })
    params.reset({ r: "recipe-edit" })
    renderSurface(qc)

    flush()
    await waitFor(() => expect(state.recipeDetail).toHaveBeenCalled())
    expect(await screen.findByTestId("recipe-page")).toBeVisible()
    expect(screen.queryByRole("alert")).toBeNull()
  })

  it("says a scheduled workflow is gone too", async () => {
    const rest = state.fetch.getMockImplementation()!
    state.fetch.mockImplementation((url) =>
      url === "/api/v2/users/workflow-user/automations/automation-9"
        ? Promise.reject(notFound())
        : rest(url)
    )
    const qc = client()
    qc.setQueryData(
      ["automations", "one", "automation-9", "workflow-user"],
      { ...automation, id: "automation-9", name: "Team brief" },
      { updatedAt: 1 }
    )
    params.reset({ a: "automation-9" })
    renderSurface(qc)

    flush()
    expect(await screen.findByRole("alert")).toHaveTextContent(goneMessage)
    expect(screen.queryByTestId("automation-page")).toBeNull()
  })
})

// DITTO-4238: the same for a scheduled workflow's link (?a=).
describe("opening a scheduled workflow the list doesn't hold", () => {
  const unlistedUrl = "/api/v2/users/workflow-user/automations/automation-9"
  const answer = (reply: () => Promise<unknown>) => {
    const rest = state.fetch.getMockImplementation()!
    state.fetch.mockImplementation((url) =>
      url === unlistedUrl ? reply() : rest(url)
    )
  }
  const lookups = () =>
    state.fetch.mock.calls.filter(([url]) => url === unlistedUrl).length

  it("opens it when the account can read it", async () => {
    answer(() =>
      Promise.resolve({
        ...automation,
        id: "automation-9",
        name: "Team brief",
      })
    )
    params.reset({ a: "automation-9" })
    renderSurface(new QueryClient())

    flush()
    expect(await screen.findByTestId("automation-page")).toHaveTextContent(
      "Team brief"
    )
  })

  it("says it is gone after one lookup, and Dismiss clears the link", async () => {
    answer(() =>
      Promise.reject(
        new DittoHTTPError(404, "automation not found", {
          referenceId: "dbcg9j7rfp5mkh68b6u0",
        })
      )
    )
    params.reset({ a: "automation-9" })
    renderSurface(new QueryClient())

    flush()
    expect(await screen.findByRole("alert")).toHaveTextContent(
      "This workflow was deleted, or it isn't in this account."
    )
    expect(screen.getByText(/dbcg9j7rfp5mkh68b6u0/)).toBeInTheDocument()
    expect(
      screen.getByRole("button", { name: /^Daily project brief/ })
    ).toBeVisible()
    expect(lookups()).toBe(1)

    fireEvent.click(screen.getByRole("button", { name: "Dismiss" }))
    flush()
    expect(state.setParams).toHaveBeenLastCalledWith(
      { a: undefined, r: undefined, run: undefined },
      { replace: true }
    )
    await waitFor(() => expect(screen.queryByRole("alert")).toBeNull())
  })

  it("doesn't look up a workflow the list holds", async () => {
    params.reset({ a: "automation-1" })
    renderSurface(new QueryClient())

    flush()
    expect(await screen.findByTestId("automation-page")).toHaveTextContent(
      "Daily project brief"
    )
    expect(
      state.fetch.mock.calls.some(([url]) => url.includes("/automations/"))
    ).toBe(false)
  })
})

describe("a workflow whose last run found nothing", () => {
  it("says so on its row instead of Completed", async () => {
    state.fetch.mockImplementation((url) => {
      if (url === "/api/v2/users/workflow-user/recipes")
        return Promise.resolve({
          recipes: [
            {
              ...recipe,
              lastRunStatus: "completed",
              lastRunOutcome: "empty",
              lastRunAt: "2026-09-28T09:00:00Z",
            },
          ],
        })
      if (url.startsWith("/api/v2/users/workflow-user/recipe-actions"))
        return Promise.resolve(actions)
      if (url === "/api/v2/users/workflow-user/automation-tools")
        return Promise.resolve(tools)
      if (url === "/api/v2/users/workflow-user/workflow-recommendations")
        return Promise.resolve({ recommendations: [] })
      return Promise.reject(new Error(`Unexpected request ${url}`))
    })
    renderSurface(
      new QueryClient({ defaultOptions: { queries: { retry: false } } })
    )
    const row = (
      await screen.findByRole("button", { name: /^Research workflow/ })
    ).closest(".workflow-directory-row") as HTMLElement

    flush()
    expect(within(row).getByText("Last run found nothing")).toBeVisible()

    flush()
    expect(row.querySelector('[data-run-outcome="empty"]')).not.toBeNull()
  })
})

describe("suggested workflows switched off", () => {
  it("renders the page with no suggestions and no error", async () => {
    state.fetch.mockImplementation((url) => {
      if (url === "/api/v2/users/workflow-user/workflow-recommendations")
        return Promise.reject(
          Object.assign(new Error("not available"), {
            status: 404,
            code: "workflow_recommendations_unavailable",
          })
        )
      if (url === "/api/v2/users/workflow-user/recipes")
        return Promise.resolve(recipes)
      if (url.startsWith("/api/v2/users/workflow-user/recipe-actions"))
        return Promise.resolve(actions)
      if (url === "/api/v2/users/workflow-user/automation-tools")
        return Promise.resolve(tools)
      return Promise.reject(new Error(`Unexpected request ${url}`))
    })
    renderSurface(
      new QueryClient({ defaultOptions: { queries: { retry: false } } })
    )
    await screen.findByRole("button", { name: /^Daily project brief/ })

    flush()
    expect(screen.queryByText("Suggested for you")).toBeNull()

    flush()
    expect(screen.queryByRole("alert")).toBeNull()

    flush()
    expect(screen.queryByText(/not available/)).toBeNull()
  })
})

// DITTO-4239: these buttons go away with the view they were on.
describe("focus after the pressed button goes away", () => {
  const press = async (name: string) => {
    const button = await screen.findByRole("button", { name })
    button.focus()
    fireEvent.click(button)
    flush()
  }
  const focusLandsOn = (name: string | RegExp) =>
    waitFor(() =>
      expect(document.activeElement).toBe(screen.getByRole("button", { name }))
    )
  const nothingHeld = () => {
    const rest = state.fetch.getMockImplementation()!
    const gone = () =>
      Promise.reject(new DittoHTTPError(404, "Workflow not found"))
    state.fetch.mockImplementation((url) =>
      url.endsWith("/automations/automation-9") ? gone() : rest(url)
    )
    state.recipeDetail.mockImplementation(gone)
  }

  it.each<Record<string, string>>([
    { a: "automation-9" },
    { r: "recipe-edit" },
  ])("Dismiss moves it to New workflow (%o)", async (link) => {
    nothingHeld()
    params.reset(link)
    renderSurface(new QueryClient())
    flush()

    await press("Dismiss")
    await focusLandsOn("New workflow")
    expect(screen.queryByRole("alert")).toBeNull()
  })

  it.each<Record<string, string>>([
    { a: "automation-9", run: "run-9" },
    { r: "recipe-edit", run: "run-9" },
  ])(
    "Back from a run of a missing workflow moves it to Dismiss (%o)",
    async (link) => {
      nothingHeld()
      params.reset(link)
      renderSurface(new QueryClient())
      flush()

      await press("Back to workflow")
      await focusLandsOn("Dismiss")
    }
  )

  it.each<Record<string, string>>([
    { a: "automation-1", run: "run-9" },
    { r: "recipe-edit", run: "run-9" },
  ])("Back from a run moves it to the workflow's page (%o)", async (link) => {
    params.reset(link)
    renderSurface(new QueryClient())
    flush()

    await press("Back to workflow")
    await focusLandsOn("Back to workflows")
  })

  // DITTO-5446: Run now or Archive found it deleted, and the page went away.
  it("moves to Dismiss when the open page turns out to be deleted", async () => {
    const qc = new QueryClient({
      defaultOptions: { queries: { retry: false } },
    })
    params.reset({ r: "recipe-edit" })
    renderSurface(qc)
    flush()
    await press("Sort oldest first")

    nothingHeld()
    void qc.invalidateQueries({ queryKey: ["recipe"] })
    await focusLandsOn("Dismiss")
    expect(screen.queryByTestId("recipe-page")).toBeNull()
  })

  // DITTO-5130: the page opened at its top, sorted newest first again.
  it.each(["Open run", "Open scheduled run"])(
    "Back from a run returns to where the page was left (%s)",
    async (opener) => {
      state.showRecipes = true
      state.automationsOverride = {
        automations: [
          {
            ...automation,
            executionMode: "recipe" as const,
            recipeId: "recipe-edit",
          },
        ],
      }
      params.reset({ r: "recipe-edit" })
      const { container } = renderSurface(new QueryClient())
      flush()
      await press("Sort oldest first")
      const scrollers = () =>
        [...container.querySelectorAll<HTMLElement>("*")].filter(
          (el) => el.scrollTop > 0
        )
      const page = (await screen.findByTestId("recipe-page")).closest(
        "[class*=overflow-y-auto]"
      )
      expect(page).not.toBeNull()
      page!.scrollTop = 640

      await press(opener)
      expect(await screen.findByText("Back to workflow")).toBeVisible()
      await waitFor(() => expect(scrollers()).toEqual([]))

      await press("Back to workflow")
      await focusLandsOn(opener)
      expect(screen.getByText("Order: oldest")).toBeVisible()
      await waitFor(() => expect(page!.scrollTop).toBe(640))

      // Leaving for the list ends it: opened again, the page starts at its top.
      await press("Back to workflows")
      await waitFor(() => expect(scrollers()).toEqual([]))
    }
  )

  // DITTO-4308: the same, for every other move between these views.
  it("opening a workflow moves it to the page, and Back to New workflow", async () => {
    renderSurface(new QueryClient())
    flush()

    const row = await screen.findByRole("button", {
      name: /^Daily project brief/,
    })
    row.focus()
    fireEvent.click(row)
    flush()
    await focusLandsOn("Back to workflows")

    await press("Back to workflows")
    await focusLandsOn("New workflow")
  })

  it("Run now moves it to the run's page", async () => {
    state.runAutomation.mockResolvedValue({ id: "run-9" })
    renderSurface(new QueryClient())
    flush()

    await press("Run now: Daily project brief")
    await focusLandsOn("Back to workflow")
  })

  it("Create moves it to the new workflow's page once the list has it", async () => {
    renderSurface(new QueryClient())
    flush()
    await press("New workflow")

    const refetched = deferred<unknown>()
    state.recipesPending = refetched
    await press("Editor saves")
    expect(await screen.findByText("Opening workflow…")).toBeVisible()
    refetched.resolve({ recipes: [recipe] })
    await focusLandsOn("Back to workflows")
    expect(screen.getByTestId("recipe-page")).toHaveTextContent(
      "Research workflow"
    )
  })

  // DITTO-5149: the page opened without its form, so nothing seemed to happen.
  it("Run now on a workflow with inputs opens its page asking for them", async () => {
    state.showRecipes = true
    Object.assign(recipe, {
      inputSchema: [{ name: "city", type: "string", required: true }],
    })
    onTestFinished(() => {
      recipe.inputSchema = []
    })
    renderSurface(new QueryClient())
    flush()

    await press("Run now: Research workflow")
    expect(await screen.findByText("Asks for inputs: yes")).toBeVisible()

    // Opened from its row instead, it only shows the workflow.
    await press("Back to workflows")
    const open = await screen.findByRole("button", {
      name: /^Research workflow/,
    })
    fireEvent.click(open)
    flush()
    expect(await screen.findByText("Asks for inputs: no")).toBeVisible()
  })

  // Rows share the same buttons, so each button names its workflow.
  it("names the workflow in every row button", async () => {
    state.showRecipes = true
    state.automationsOverride = {
      automations: [
        { ...automation, name: "Weekly report" },
        { ...automation, id: "automation-draft", name: "", status: "draft" },
      ],
    }
    renderSurface(
      new QueryClient({ defaultOptions: { queries: { retry: false } } })
    )
    const buttons = async (row: RegExp) => {
      const open = await screen.findByRole("button", { name: row })
      const actions = open
        .closest(".workflow-directory-row")!
        .querySelectorAll(".workflow-directory-actions button")
      return [...actions].map((el) => el.getAttribute("aria-label"))
    }

    expect(await buttons(/^Weekly report/)).toEqual([
      "Run now: Weekly report",
      "Pause Weekly report",
      "Edit Weekly report",
      "Delete Weekly report",
    ])
    expect(await buttons(/^Untitled draft/)).toEqual([
      "Edit Untitled draft",
      "Delete Untitled draft",
    ])
    expect(await buttons(/^Research workflow/)).toEqual([
      "Run now: Research workflow",
      "Edit Research workflow",
      "Delete Research workflow",
    ])
  })

  const three = ["First", "Second", "Third"].map((name, i) => ({
    ...automation,
    id: `automation-${name}`,
    name: `${name} brief`,
    updatedAt: `2026-09-0${8 - i}T12:00:00Z`,
  }))
  const deleteRow = async (name: string) => {
    const open = await screen.findByRole("button", {
      name: new RegExp(`^${name} brief`),
    })
    const row = open.closest(".workflow-directory-row") as HTMLElement
    const button = within(row).getByRole("button", {
      name: `Delete ${name} brief`,
    })
    button.focus()
    fireEvent.click(button)
    flush()
    await press("Delete")
  }

  it.each([
    ["Second", "Third"],
    ["Third", "Second"],
  ])("deleting the %s row moves it to the %s", async (gone, next) => {
    const client = new QueryClient()
    state.automationsOverride = { automations: three }
    state.deleteWorkflow.mockImplementation(async ({ automationId }) => {
      state.automationsOverride = {
        automations: three.filter((a) => a.id !== automationId),
      }
      void client.invalidateQueries({ queryKey: ["automations"] })
    })
    renderSurface(client)
    flush()

    await deleteRow(gone)
    await waitFor(() => expect(screen.queryByText(`${gone} brief`)).toBeNull())
    await focusLandsOn(new RegExp(`^${next} brief`))
  })

  it("deleting the last workflow moves it to New workflow", async () => {
    const client = new QueryClient()
    state.automationsOverride = { automations: three.slice(0, 1) }
    state.deleteWorkflow.mockImplementation(async () => {
      state.automationsOverride = { automations: [] }
      void client.invalidateQueries({ queryKey: ["automations"] })
    })
    renderSurface(client)
    flush()

    await deleteRow("First")
    await waitFor(() => expect(screen.queryByText("First brief")).toBeNull())
    await focusLandsOn("New workflow")
  })
})

// DITTO-5046, DITTO-5047: a scheduled workflow had a second, thinner page.
describe("a scheduled workflow's page", () => {
  const scheduled = {
    ...automation,
    executionMode: "recipe" as const,
    recipeId: "recipe-edit",
    name: "Research workflow",
  }
  const show = (link?: Record<string, string>) => {
    state.automationsOverride = { automations: [scheduled] }
    if (link) params.reset(link)
    renderSurface(
      new QueryClient({ defaultOptions: { queries: { retry: false } } })
    )
    flush()
  }
  const opensWorkflow = async () => {
    expect(await screen.findByTestId("recipe-page")).toHaveTextContent(
      "Research workflow"
    )
    expect(screen.queryByTestId("automation-page")).toBeNull()
    expect(state.setParams).toHaveBeenLastCalledWith(
      { r: "recipe-edit", a: undefined, run: undefined },
      { replace: true }
    )
  }

  it("is the workflow's page, from its row", async () => {
    state.showRecipes = true
    show()
    fireEvent.click(
      await screen.findByRole("button", { name: /^Research workflow/ })
    )
    flush()
    await opensWorkflow()
  })

  it.each([true, false])(
    "is the workflow's page, from a schedule's link (listed: %s)",
    async (listed) => {
      state.showRecipes = listed
      show({ a: "automation-1" })
      await opensWorkflow()
    }
  )

  it("Back from a schedule's run goes there too", async () => {
    state.showRecipes = true
    show({ a: "automation-1", run: "run-9" })
    fireEvent.click(
      await screen.findByRole("button", { name: "Back to workflow" })
    )
    flush()
    await opensWorkflow()
  })

  it("stays the schedule's page when the workflow can't be read", async () => {
    state.recipeDetail.mockRejectedValue(new DittoHTTPError(403, "Forbidden"))
    show({ a: "automation-1" })
    expect(await screen.findByTestId("automation-page")).toBeVisible()
    expect(screen.queryByRole("alert")).toBeNull()
  })

  it("stays the schedule's page when the schedule is in a space not loaded here", async () => {
    state.showRecipes = true
    const rest = state.fetch.getMockImplementation()!
    state.fetch.mockImplementation((url) =>
      url.endsWith("/automations/automation-9")
        ? Promise.resolve({ ...scheduled, id: "automation-9" })
        : rest(url)
    )
    show({ a: "automation-9" })
    expect(await screen.findByTestId("automation-page")).toBeVisible()
  })

  it("opens the workflow, not an error, after its schedule is removed", async () => {
    // Edited from the schedule's page, where the workflow opened by id only.
    state.showRecipes = true
    show()
    fireEvent.click(await configure(/^Research workflow/))
    flush()
    await screen.findByText("Editor: Research workflow")
    params.reset({ a: "automation-1" })
    state.automationsOverride = { automations: [] }
    // The stand-in saves the workflow without a schedule.
    fireEvent.click(screen.getByRole("button", { name: "Editor saves" }))
    flush()
    await opensWorkflow()
    expect(screen.queryByRole("alert")).toBeNull()
  })
})

// DITTO-4897: deleting a scheduled workflow removed only its schedule.
describe("deleting a scheduled workflow", () => {
  const scheduled = {
    ...automation,
    executionMode: "recipe" as const,
    recipeId: "recipe-edit",
    name: "Research workflow",
  }
  const press = async (name: string) => {
    fireEvent.click(await screen.findByRole("button", { name }))
    flush()
  }
  const show = (rows: unknown[], listed = true) => {
    state.showRecipes = listed
    state.deleteWorkflow.mockReset().mockResolvedValue({ deleted: true })
    state.deleteAutomation.mockReset().mockResolvedValue({ deleted: true })
    state.automationsOverride = { automations: rows }
    renderSurface(
      new QueryClient({ defaultOptions: { queries: { retry: false } } })
    )
    flush()
  }
  const wholeWorkflow =
    'Delete workflow "Research workflow"? Its schedule and past runs are deleted too. This can\'t be undone.'
  const target = { automationId: "automation-1", recipeId: "recipe-edit" }

  it("deletes the whole workflow from its row, and says so first", async () => {
    show([scheduled])
    await press("Delete Research workflow")
    expect(await screen.findByText(wholeWorkflow)).toBeVisible()
    expect(state.deleteWorkflow).not.toHaveBeenCalled()

    await press("Delete")
    await waitFor(() =>
      expect(state.deleteWorkflow).toHaveBeenCalledWith(target)
    )
    expect(state.deleteAutomation).not.toHaveBeenCalled()
  })

  it("deletes the whole workflow from its schedule's own page, then shows the list", async () => {
    // The schedule's page is kept for a workflow this account can't read.
    state.recipeDetail.mockRejectedValue(new DittoHTTPError(403, "Forbidden"))
    params.reset({ a: "automation-1" })
    show([scheduled], false)
    await press("Page deletes")
    expect(await screen.findByText(wholeWorkflow)).toBeVisible()

    await press("Delete")
    await waitFor(() =>
      expect(state.deleteWorkflow).toHaveBeenCalledWith(target)
    )
    await waitFor(() =>
      expect(screen.queryByTestId("automation-page")).toBeNull()
    )
  })

  // DITTO-5186
  it("names the workflows that run it as a step", async () => {
    state.callers = [{ id: "parent", name: "Parent" }]
    try {
      show([scheduled])
      await press("Delete Research workflow")
      expect(
        await screen.findByText(
          `${wholeWorkflow} "Parent" runs it as a step and will fail without it.`
        )
      ).toBeVisible()
      expect(state.deleteWorkflow).not.toHaveBeenCalled()
    } finally {
      state.callers = []
    }
  })

  it("removes one schedule and keeps the workflow another schedule runs", async () => {
    show([
      scheduled,
      { ...scheduled, id: "automation-2", name: "Evening research" },
    ])
    await press("Delete Evening research")
    expect(
      await screen.findByText(
        'Remove this schedule from "Evening research"? The workflow and its other schedules stay.'
      )
    ).toBeVisible()

    await press("Remove")
    await waitFor(() =>
      expect(state.deleteAutomation).toHaveBeenCalledWith("automation-2")
    )
    expect(state.deleteWorkflow).not.toHaveBeenCalled()
  })

  // Deleting the workflow would take the other schedule with it.
  const inOtherSpace = (main: () => Promise<unknown>) => {
    activeGraphMock.set({
      alias: "work-7e683d",
      kgID: "app_work_workflow-user",
      ready: true,
    })
    state.spaceAutomations = async () => ({ ok: { automations: [scheduled] } })
    state.mainAutomations = main
    const base = state.fetch.getMockImplementation()
    state.fetch.mockImplementation((url) =>
      base!(url.replace("/recipes?kg=app_work_workflow-user", "/recipes"))
    )
    show([])
  }

  it("waits for the personal space's schedules before it asks", async () => {
    const main = deferred<unknown>()
    inOtherSpace(() => main.promise)
    await press("Delete Research workflow")
    expect(screen.queryByRole("button", { name: "Delete" })).toBeNull()

    main.resolve({ ok: { automations: [{ ...scheduled, id: "main-1" }] } })
    expect(await screen.findByText(/^Remove this schedule from/)).toBeVisible()
  })

  it("deletes nothing when those schedules can't be loaded", async () => {
    inOtherSpace(async () => ({ err: new Error("offline") }))
    await press("Delete Research workflow")
    await waitFor(() =>
      expect(toast.error).toHaveBeenCalledWith(
        "Couldn't load schedules. Try again."
      )
    )
    expect(screen.queryByRole("button", { name: "Delete" })).toBeNull()
    expect(state.deleteWorkflow).not.toHaveBeenCalled()
  })

  it("discarding a draft schedule keeps the saved workflow", async () => {
    show([{ ...scheduled, status: "draft" }])
    await press("Delete Research workflow")
    expect(await screen.findByText("Delete this draft?")).toBeVisible()

    await press("Delete")
    await waitFor(() =>
      expect(state.deleteAutomation).toHaveBeenCalledWith("automation-1")
    )
    expect(state.deleteWorkflow).not.toHaveBeenCalled()
  })
})

describe("workflow space isolation", () => {
  it("clears previous space workflows when switching spaces and lists only the active space", async () => {
    const personalRecipe = {
      ...recipe,
      id: "recipe-personal",
      kgId: "",
      name: "Morning lead outreach",
    }
    const workRecipe = {
      ...recipe,
      id: "recipe-work",
      kgId: "app_work_workflow-user",
      name: "Overdue Jira issue",
    }
    state.fetch.mockImplementation((url) => {
      if (url === "/api/v2/users/workflow-user/recipes")
        return Promise.resolve({ recipes: [personalRecipe] })
      if (
        url === "/api/v2/users/workflow-user/recipes?kg=app_work_workflow-user"
      )
        return Promise.resolve({ recipes: [workRecipe] })
      if (url.startsWith("/api/v2/users/workflow-user/recipe-actions"))
        return Promise.resolve({ actions: [] })
      if (url === "/api/v2/users/workflow-user/automation-tools")
        return Promise.resolve(tools)
      if (url === "/api/v2/users/workflow-user/workflow-recommendations")
        return Promise.resolve({ recommendations: [] })
      return Promise.reject(new Error(`Unexpected request ${url}`))
    })

    renderSurface(
      new QueryClient({ defaultOptions: { queries: { retry: false } } })
    )

    expect(
      await screen.findByRole("button", { name: /^Morning lead outreach/ })
    ).toBeVisible()
    expect(
      screen.queryByRole("button", { name: /^Overdue Jira issue/ })
    ).toBeNull()

    activeGraphMock.set({
      alias: "work-7e683d",
      kgID: "app_work_workflow-user",
      ready: true,
    })
    flush()

    expect(
      await screen.findByRole("button", { name: /^Overdue Jira issue/ })
    ).toBeVisible()
    expect(
      screen.queryByRole("button", { name: /^Morning lead outreach/ })
    ).toBeNull()
    expect(
      screen.queryByRole("button", { name: /^Daily project brief/ })
    ).toBeNull()
  })
})

describe("archived workflows toggle", () => {
  it("hides archived workflows by default and reveals them when Show archived is toggled", async () => {
    const activeRecipe = {
      ...recipe,
      id: "recipe-active",
      name: "Active digest",
    }
    const archivedRecipe = {
      ...recipe,
      id: "recipe-archived",
      name: "Retired digest",
      enabled: false,
      archivedAt: "2026-12-10T10:00:00Z",
    }
    state.fetch.mockImplementation((url) => {
      if (url === "/api/v2/users/workflow-user/recipes")
        return Promise.resolve({ recipes: [activeRecipe] })
      if (url === "/api/v2/users/workflow-user/recipes?include_archived=true")
        return Promise.resolve({ recipes: [activeRecipe, archivedRecipe] })
      if (url.startsWith("/api/v2/users/workflow-user/recipe-actions"))
        return Promise.resolve({ actions: [] })
      if (url === "/api/v2/users/workflow-user/automation-tools")
        return Promise.resolve(tools)
      if (url === "/api/v2/users/workflow-user/workflow-recommendations")
        return Promise.resolve({ recommendations: [] })
      return Promise.reject(new Error(`Unexpected request ${url}`))
    })

    renderSurface(
      new QueryClient({ defaultOptions: { queries: { retry: false } } })
    )

    expect(
      await screen.findByRole("button", { name: /^Active digest/ })
    ).toBeVisible()
    expect(screen.queryByRole("button", { name: /^Retired digest/ })).toBeNull()

    const toggle = screen.getByRole("checkbox", { name: "Show archived" })
    fireEvent.click(toggle)
    flush()

    const archivedOpen = await screen.findByRole("button", {
      name: /^Retired digest/,
    })
    expect(archivedOpen).toBeVisible()
    const archivedRow = archivedOpen.closest(
      ".workflow-directory-row"
    ) as HTMLElement
    expect(
      within(archivedRow).getByTestId("workflow-archived-chip")
    ).toHaveTextContent("Archived")
    // Said once: the chip, with no second "Archived" under the name.
    expect(within(archivedRow).getAllByText("Archived")).toHaveLength(1)
    expect(
      within(archivedRow).queryByRole("button", { name: /^Run now/ })
    ).toBeNull()

    const restoreBtn = within(archivedRow).getByRole("button", {
      name: "Restore Retired digest",
    })
    fireEvent.click(restoreBtn)
    expect(state.setRecipeArchived).toHaveBeenCalledWith({
      id: "recipe-archived",
      archived: false,
    })

    fireEvent.click(toggle)
    flush()
    await waitFor(() =>
      expect(
        screen.queryByRole("button", { name: /^Retired digest/ })
      ).toBeNull()
    )
  })

  it("hides scheduled workflows whose linked recipe is archived until Show archived is toggled", async () => {
    const scheduledArchivedRecipe = {
      ...recipe,
      id: "recipe-scheduled-archived",
      name: "Scheduled retired brief",
      enabled: false,
      archivedAt: "2026-12-10T10:00:00Z",
    }
    const scheduledArchivedAutomation = {
      ...automation,
      id: "automation-archived-recipe",
      name: "Scheduled retired brief",
      enabled: false,
      executionMode: "recipe" as const,
      recipeId: scheduledArchivedRecipe.id,
    }
    state.automationsOverride = {
      automations: [automation, scheduledArchivedAutomation],
    }
    state.fetch.mockImplementation((url) => {
      if (url === "/api/v2/users/workflow-user/recipes")
        return Promise.resolve({ recipes: [] })
      if (url === "/api/v2/users/workflow-user/recipes?include_archived=true")
        return Promise.resolve({ recipes: [scheduledArchivedRecipe] })
      if (url.startsWith("/api/v2/users/workflow-user/recipe-actions"))
        return Promise.resolve({ actions: [] })
      if (url === "/api/v2/users/workflow-user/automation-tools")
        return Promise.resolve(tools)
      if (url === "/api/v2/users/workflow-user/workflow-recommendations")
        return Promise.resolve({ recommendations: [] })
      return Promise.reject(new Error(`Unexpected request ${url}`))
    })

    renderSurface(
      new QueryClient({ defaultOptions: { queries: { retry: false } } })
    )

    expect(
      await screen.findByRole("button", { name: /^Daily project brief/ })
    ).toBeVisible()
    await waitFor(() =>
      expect(
        screen.queryByRole("button", { name: /^Scheduled retired brief/ })
      ).toBeNull()
    )

    const toggle = screen.getByRole("checkbox", { name: "Show archived" })
    fireEvent.click(toggle)
    flush()

    const archivedOpen = await screen.findByRole("button", {
      name: /^Scheduled retired brief/,
    })
    expect(archivedOpen).toBeVisible()
    const archivedRow = archivedOpen.closest(
      ".workflow-directory-row"
    ) as HTMLElement
    expect(
      within(archivedRow).getByTestId("workflow-archived-chip")
    ).toHaveTextContent("Archived")
    expect(
      within(archivedRow).queryByRole("button", { name: /^Run now/ })
    ).toBeNull()
    expect(
      within(archivedRow).queryByRole("button", { name: /^Resume/ })
    ).toBeNull()

    fireEvent.click(
      within(archivedRow).getByRole("button", {
        name: "Restore Scheduled retired brief",
      })
    )
    expect(state.setRecipeArchived).toHaveBeenCalledWith({
      id: "recipe-scheduled-archived",
      archived: false,
    })

    fireEvent.click(toggle)
    flush()
    await waitFor(() =>
      expect(
        screen.queryByRole("button", { name: /^Scheduled retired brief/ })
      ).toBeNull()
    )
  })
})

// DITTO-5392: the list had no guard, so a double-click started two runs.
describe("pressing a row's button twice", () => {
  const surface = () =>
    renderSurface(
      new QueryClient({ defaultOptions: { queries: { retry: false } } })
    )
  const settle = async () => {
    await new Promise((resolve) => setTimeout(resolve, 0))
    flush()
  }

  it.each([
    ["Daily project brief", () => state.runAutomation],
    ["Research workflow", () => state.runRecipe],
  ])("starts one run of %s and shows the press", async (name, start) => {
    state.showRecipes = true
    const answer = deferred<unknown>()
    start().mockReset().mockReturnValue(answer.promise)
    surface()
    const button = await screen.findByRole("button", {
      name: `Run now: ${name}`,
    })
    expect(button).toHaveTextContent("Run now")

    // Both clicks land before anything re-renders, then a late third.
    button.click()
    button.click()
    flush()
    expect(button).toHaveTextContent("Starting…")
    expect(button).toBeDisabled()
    button.click()
    expect(start()).toHaveBeenCalledTimes(1)

    answer.resolve({ id: "run-1", recipeRunId: "" })
    await waitFor(() =>
      expect(state.setParams).toHaveBeenCalledWith(
        expect.objectContaining({ run: "run-1" }),
        { replace: true }
      )
    )
  })

  it("can be pressed again after a start that failed", async () => {
    state.runAutomation.mockReset().mockRejectedValue(new Error("offline"))
    surface()
    const button = await screen.findByRole("button", {
      name: "Run now: Daily project brief",
    })
    button.click()
    flush()
    await settle()
    expect(button).toHaveTextContent("Run now")
    button.click()
    expect(state.runAutomation).toHaveBeenCalledTimes(2)
    await settle()
  })
})

// DITTO-5393: a slow or failed list looked like nothing was archived.
describe("Show archived while its list is on the way", () => {
  const archivedKey = ["recipes", "", "workflow-user", "archived"]
  const retired = {
    ...recipe,
    id: "recipe-archived",
    name: "Retired digest",
    archivedAt: "2026-12-10T10:00:00Z",
  }
  const showArchived = async (
    answers: Promise<unknown>[],
    client = new QueryClient({ defaultOptions: { queries: { retry: false } } })
  ) => {
    const other = state.fetch.getMockImplementation()!
    state.fetch.mockImplementation((url) =>
      url.endsWith("include_archived=true") ? answers.shift()! : other(url)
    )
    renderSurface(client)
    await screen.findByRole("button", { name: /^Daily project brief/ })
    fireEvent.click(screen.getByRole("checkbox", { name: "Show archived" }))
    flush()
    return client
  }
  // What an earlier visit left behind, read before "Retired digest" was
  // archived.
  const withOldList = () => {
    const client = new QueryClient({
      defaultOptions: { queries: { retry: false } },
    })
    client.setQueryData(
      archivedKey,
      { recipes: [recipe] },
      { updatedAt: Date.now() - 60_000 }
    )
    return client
  }

  it("says it is loading, until the list is here", async () => {
    const answer = deferred<unknown>()
    await showArchived([answer.promise])
    expect(screen.getByText("Loading archived workflows…")).toHaveAttribute(
      "role",
      "status"
    )
    expect(screen.getByTestId("archived-loading")).toBeTruthy()
    answer.resolve({ recipes: [retired] })
    await screen.findByRole("button", { name: /^Retired digest/ })
    expect(screen.queryByText("Loading archived workflows…")).toBeNull()
    expect(screen.queryByTestId("archived-loading")).toBeNull()
  })

  it("says when it failed, and tries again", async () => {
    const again = deferred<unknown>()
    await showArchived([Promise.reject(new Error("offline")), again.promise])
    expect(
      await screen.findByText("Couldn't load archived workflows.")
    ).toHaveAttribute("role", "alert")
    expect(screen.queryByTestId("archived-loading")).toBeNull()

    fireEvent.click(screen.getByRole("button", { name: "Retry" }))
    flush()
    // The message stays while it is asked for again.
    expect(await screen.findByText("Retrying…")).toBeTruthy()
    expect(screen.getByText("Couldn't load archived workflows.")).toBeTruthy()

    again.resolve({ recipes: [retired] })
    await screen.findByRole("button", { name: /^Retired digest/ })
    expect(screen.queryByText("Couldn't load archived workflows.")).toBeNull()
  })

  it("says it is loading while an older copy is read again", async () => {
    const answer = deferred<unknown>()
    await showArchived([answer.promise], withOldList())
    expect(await screen.findByTestId("archived-loading")).toBeTruthy()
    expect(screen.getByText("Loading archived workflows…")).toBeTruthy()
    answer.resolve({ recipes: [recipe, retired] })
    await screen.findByRole("button", { name: /^Retired digest/ })
    expect(screen.queryByTestId("archived-loading")).toBeNull()
  })

  it("says when an older copy can't be read again, and tries again", async () => {
    await showArchived(
      [
        Promise.reject(new Error("offline")),
        Promise.resolve({ recipes: [recipe, retired] }),
      ],
      withOldList()
    )
    expect(
      await screen.findByText("Couldn't load archived workflows.")
    ).toBeTruthy()
    expect(screen.queryByTestId("archived-loading")).toBeNull()

    fireEvent.click(screen.getByRole("button", { name: "Retry" }))
    await screen.findByRole("button", { name: /^Retired digest/ })
    expect(screen.queryByText("Couldn't load archived workflows.")).toBeNull()
  })

  it("stays quiet when a later read fails", async () => {
    const client = await showArchived([
      Promise.resolve({ recipes: [recipe, retired] }),
      Promise.reject(new Error("offline")),
    ])
    await screen.findByRole("button", { name: /^Retired digest/ })
    await client.refetchQueries({ queryKey: archivedKey })
    flush()
    expect(client.getQueryState(archivedKey)?.status).toBe("error")
    expect(screen.queryByText("Couldn't load archived workflows.")).toBeNull()
    expect(screen.getByRole("button", { name: /^Retired digest/ })).toBeTruthy()
  })

  it("restores once and shows the press", async () => {
    await showArchived([Promise.resolve({ recipes: [retired] })])
    const restored = deferred<unknown>()
    state.setRecipeArchived.mockReturnValue(restored.promise)
    const button = await screen.findByRole("button", {
      name: "Restore Retired digest",
    })
    button.click()
    button.click()
    flush()
    expect(button).toHaveTextContent("Restoring…")
    expect(state.setRecipeArchived).toHaveBeenCalledTimes(1)
    restored.reject(new Error("offline"))
    await waitFor(() => expect(button).toHaveTextContent(/^Restore$/))
  })
})

it.each(["keyboard", "pointer", "moved"])(
  "keeps the workflow list retry focus local for %s input",
  async (input) => {
    const failed = deferred<unknown>()
    state.recipesPending = failed
    renderSurface(
      new QueryClient({ defaultOptions: { queries: { retry: false } } })
    )
    failed.reject(new Error("offline"))
    await screen.findByText("Couldn't load workflows.")
    const retry = screen.getByRole("button", { name: "Retry" })
    const toggle = screen.getByRole("checkbox", { name: "Show archived" })
    const answer = deferred<unknown>()
    state.recipesPending = answer
    retry.focus()
    fireEvent.click(retry, { detail: input === "pointer" ? 1 : 0 })
    flush()
    const elsewhere = screen.getByRole("button", { name: "New workflow" })
    if (input === "moved") elsewhere.focus()
    answer.resolve({ recipes: [recipe] })
    await screen.findByRole("button", { name: /^Daily project brief/ })
    if (input === "moved") expect(document.activeElement).toBe(elsewhere)
    else expect(document.activeElement === toggle).toBe(input === "keyboard")
    expect(toggle).not.toBeChecked()
  }
)
