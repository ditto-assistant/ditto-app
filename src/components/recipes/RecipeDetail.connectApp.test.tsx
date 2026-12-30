/// <reference lib="dom" />
import { cleanup, render, screen } from "@solidjs/testing-library"
import { QueryClient, QueryClientProvider } from "@tanstack/solid-query"
import type { JSX } from "@solidjs/web"
import { createSignal, flush } from "solid-js"
import { afterEach, describe, expect, it, vi } from "vitest"
import type { Recipe } from "@/api/recipes"
import { ConfirmationDialogProvider } from "@/hooks/useConfirmationDialog"

const mocks = vi.hoisted(() => ({
  detail: undefined as Recipe | undefined,
  catalog: (() => []) as () => string[],
  catalogEnabled: (() => false) as () => boolean,
  setArchived: vi.fn(),
  runNow: vi.fn(),
  del: vi.fn(),
}))

vi.mock("@/hooks/useAuth", () => ({
  useAuth: () => ({ user: () => ({ uid: "user-1" }) }),
}))
vi.mock("@/hooks/useActiveGraph", () => ({
  useActiveGraphState: () => () => ({
    alias: "main",
    kgID: "",
    ready: true,
    canWrite: true,
  }),
}))
vi.mock("@/i18n", () => ({
  msg: (text: string) => text,
  useT: () => (text: string, vars?: Record<string, unknown>) =>
    text.replace(/{{(\w+)}}/g, (all, key) => String(vars?.[key] ?? all)),
  T: (props: { children: JSX.Element }) => props.children,
  Var: (props: { children: JSX.Element }) => props.children,
  Plural: () => null,
}))
vi.mock("@/hooks/useRecipes", () => ({
  useRecipe: () => ({
    get isSuccess() {
      return mocks.detail !== undefined
    },
    get isPending() {
      return mocks.detail === undefined
    },
    get isError() {
      return false
    },
    get data() {
      return mocks.detail
    },
  }),
  useRecipeRuns: () => ({
    isSuccess: true,
    isPending: false,
    isError: false,
    data: { runs: [] },
  }),
  useRunRecipeNow: () => ({ isPending: false, mutate: mocks.runNow }),
  useWorkflowStatus: () => ({ isSuccess: false, data: undefined }),
  useDeleteRecipe: () => ({ isPending: false, mutate: mocks.del }),
  useSetRecipeArchived: () => ({ isPending: false, mutate: mocks.setArchived }),
  usePreauthorizeRecipeStep: () => ({ isPending: false, mutate: vi.fn() }),
}))
vi.mock("@/hooks/useAutomations", () => ({
  useAutomationTools: (enabled: () => boolean) => {
    mocks.catalogEnabled = enabled
    return {
      isSuccess: true,
      isRefetchError: false,
      get data() {
        return { tools: mocks.catalog().map((name) => ({ name })) }
      },
    }
  },
}))
vi.mock("@/components/workflows/ConnectAppButton", () => ({
  ConnectAppButton: (props: { requirement: { app: string } }) => (
    <button type="button">Connect {props.requirement.app}</button>
  ),
}))
vi.mock("@/components/workflows/startGuide", () => ({
  useStartGuide: () => vi.fn(),
}))
vi.mock("@/components/MarkdownRenderer", () => ({
  default: (props: { children: string }) => <div>{props.children}</div>,
}))
vi.mock("./RecipeIssues", () => ({ RecipeIssues: () => null }))
vi.mock("./RecipeCanvas", () => ({
  RecipeCanvas: () => null,
  recipeToCanvasEdges: () => [],
  recipeToCanvasNodes: () => [],
}))

import { RecipeDetail } from "./RecipeDetail"

const baseRecipe = (over: Partial<Recipe> = {}): Recipe =>
  ({
    id: "r-connect",
    userId: "user-1",
    name: "Weekly digest",
    description: "Summarizes weekly notes",
    enabled: true,
    status: "active",
    runsInChat: false,
    inputSchema: [],
    steps: [],
    edges: [],
    pendingActionsCount: 0,
    issues: [],
    createdAt: "2026-12-10T00:00:00Z",
    updatedAt: "2026-12-10T00:00:00Z",
    ...over,
  }) as Recipe

function renderDetail(opts: {
  recipe: Recipe
  writable?: boolean
  onArchived?: () => void
}) {
  const client = new QueryClient({
    defaultOptions: { queries: { retry: false } },
  })
  return render(() => (
    <QueryClientProvider client={client}>
      <ConfirmationDialogProvider>
        <RecipeDetail
          recipe={opts.recipe}
          schedules={[]}
          writable={opts.writable}
          onBack={() => {}}
          onSelectRun={() => {}}
          onDeleted={() => {}}
          onArchived={opts.onArchived}
        />
      </ConfirmationDialogProvider>
    </QueryClientProvider>
  ))
}

afterEach(() => cleanup())

const step = (allowedTools: string[]) =>
  ({
    id: "s1",
    name: "Read the inbox",
    kind: "agentic",
    goal: "Summarize unread email",
    allowedTools,
    autoApproveTools: [],
  }) as unknown as Recipe["steps"][number]

const show = (over: Partial<Recipe>, writable?: boolean) => {
  mocks.detail = baseRecipe(over)
  renderDetail({ recipe: mocks.detail, writable })
}

describe("RecipeDetail apps a step lost", () => {
  it("offers to connect the app a saved step can no longer use", () => {
    mocks.catalog = () => ["search_web", "slack__send_message"]
    show({ steps: [step(["gmail_search", "slack__send_message"])] })
    expect(screen.getByRole("button", { name: "Connect Gmail" })).toBeVisible()
    expect(screen.queryByRole("button", { name: "Connect Slack" })).toBeNull()
  })

  it("keeps the button that is waiting on a connection when the catalog refreshes", () => {
    const [catalog, setCatalog] = createSignal(["search_web"])
    mocks.catalog = catalog
    show({ steps: [step(["gmail_search", "slack__send_message"])] })
    const gmail = screen.getByRole("button", { name: "Connect Gmail" })

    setCatalog(["search_web", "slack__send_message"])
    flush()
    expect(screen.queryByRole("button", { name: "Connect Slack" })).toBeNull()
    expect(screen.getByRole("button", { name: "Connect Gmail" })).toBe(gmail)

    setCatalog(["search_web", "slack__send_message", "gmail_search"])
    flush()
    expect(screen.queryByRole("button", { name: /^Connect/ })).toBeNull()
  })

  it("claims nothing while the catalog is empty", () => {
    mocks.catalog = () => []
    show({ steps: [step(["gmail_search"])] })
    expect(mocks.catalogEnabled()).toBe(true)
    expect(screen.queryByRole("button", { name: /^Connect/ })).toBeNull()
  })

  // Write access is a `latest()` read. When it gated the request, a workflow
  // link opened while the access list refetched crashed the page (DITTO-4313).
  it("offers nothing on a read-only workflow without gating the catalog on write access", () => {
    mocks.catalog = () => ["search_web"]
    show({ steps: [step(["gmail_search"])] }, false)
    expect(mocks.catalogEnabled()).toBe(true)
    expect(screen.queryByRole("button", { name: /^Connect/ })).toBeNull()
  })

  it.each([
    ["uses no app", { steps: [step(["search_web"])] }],
    [
      "belongs to someone else",
      { userId: "user-2", steps: [step(["gmail_search"])] },
    ],
    [
      "is archived",
      { archivedAt: "2026-12-12T00:00:00Z", steps: [step(["gmail_search"])] },
    ],
  ] as const)("does not load the catalog when the workflow %s", (_, over) => {
    mocks.catalog = () => ["search_web"]
    show(over as unknown as Partial<Recipe>)
    expect(mocks.catalogEnabled()).toBe(false)
    expect(screen.queryByRole("button", { name: /^Connect/ })).toBeNull()
  })
})

describe("RecipeDetail inputs a step lost", () => {
  it("marks an input the workflow no longer has, and says so on the step", () => {
    const goal = "Write about inputs.topic for inputs.team"
    show({
      inputSchema: [
        { name: "team", type: "string", required: false, description: "" },
      ],
      steps: [{ ...step([]), goal }],
    })
    expect(screen.getByText("Topic (missing)")).toBeVisible()
    expect(
      screen.getByText("Mentions an input that no longer exists: Topic")
    ).toBeVisible()
    cleanup()

    show({
      inputSchema: ["team", "topic"].map((name) => ({
        name,
        type: "string" as const,
        required: false,
        description: "",
      })),
      steps: [{ ...step([]), goal }],
    })
    expect(screen.queryByText(/missing|no longer exists/)).toBeNull()
  })

  it("counts an input only the step's condition reads", () => {
    show({
      steps: [
        {
          ...step([]),
          condition: {
            key: "inputs.topic",
            op: "exists",
            value: "",
            otherwise: "skip",
          },
        },
      ],
    })
    expect(
      screen.getByText("Mentions an input that no longer exists: Topic")
    ).toBeVisible()
  })
})
