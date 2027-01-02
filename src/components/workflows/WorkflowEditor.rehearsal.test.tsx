import { flush } from "solid-js"
import {
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
} from "@solidjs/testing-library"

import {
  afterEach,
  beforeEach,
  describe,
  expect,
  it,
  onTestFinished,
  vi,
} from "vitest"
import type { RecipeRehearsal, RehearsalStep } from "@/api/recipeRehearsals"
import type { OutlineBlock } from "@/api/recipes"
import type { RehearsalPhase } from "@/hooks/useWorkflowRehearsal"
import { setTestFlags, WORKFLOW_FLAGS_ON } from "@/test/featureFlags"
import { WorkflowEditor } from "./WorkflowEditor"
import { installScrollResetGuard } from "@/lib/scroll-reset-guard"
import { hasBlockingSurfaceLeaveGuard } from "@/lib/surfaceLeaveGuard"
import type { JSX } from "@solidjs/web"

vi.mock("@/hooks/usePlanCost")

const rh = vi.hoisted(() => ({
  start: vi.fn(),
  cancel: vi.fn(),
  track: vi.fn(),
  autosave: vi.fn(),
  outline: [] as OutlineBlock[],
  ctl: null as null | {
    settle: (phase: RehearsalPhase, result?: RecipeRehearsal) => void
  },
}))

// A controllable try: `start` records what was tried; `rh.ctl.settle` plays
// the poll settling (or the backend saying trying is switched off).
vi.mock("@/hooks/useWorkflowRehearsal", async () => {
  const { createSignal } = await import("solid-js")
  return {
    useWorkflowRehearsal: () => {
      const [phase, setPhase] = createSignal<RehearsalPhase>("idle")
      const [result, setResult] = createSignal<RecipeRehearsal>()
      const [tried, setTried] = createSignal<string | null>(null)
      rh.ctl = {
        settle: (next, r) => {
          setResult(() => r)
          flush()
          setPhase(next)
          flush()
        },
      }
      return {
        phase,
        result: () => (phase() === "done" ? result() : undefined),
        triedKey: tried,
        start: (req: unknown, key: string) => {
          rh.start(req, key)
          setTried(key)
          flush()
          setResult(undefined)
          flush()
          setPhase("trying")
          flush()
        },
        adopt: (key: string) => setTried(key),
        cancel: () => {
          rh.cancel()
          setTried(null)
          flush()
          setPhase("idle")
          flush()
        },
      }
    },
  }
})
vi.mock("@/hooks/useMediaQuery", () => ({
  useMediaQuery: () => () => false,
  useReducedMotion: () => () => false,
}))
vi.mock("@/hooks/useConfirmationDialog", () => ({
  useConfirmationDialog: () => ({ requestConfirmation: vi.fn() }),
}))
vi.mock("@/hooks/useAuth", () => ({
  useAuth: () => ({ user: () => ({ uid: "u1" }) }),
}))
vi.mock("@/hooks/useActiveGraph", () => ({
  useActiveGraphState: () => () => ({
    alias: "main",
    kgID: "",
    ready: true,
    canWrite: true,
  }),
}))
vi.mock("@/hooks/useChatAgents", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/hooks/useChatAgents")>()),
  useChatAgents: () => ({ isSuccess: true, data: { agents: [] } }),
  useArtifactOwnerAgents: () => ({ isSuccess: true, data: [] }),
}))
vi.mock("@/hooks/useDraftCredits", () => ({
  LOW_DRAFT_CREDITS: 300_000_000,
  useDraftCredits: () => () => undefined,
}))
vi.mock("@tanstack/solid-query", () => ({
  useQueryClient: () => ({ invalidateQueries: vi.fn() }),
}))
vi.mock("@/api/recipes", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/api/recipes")>()),
  createRecipe: (...args: unknown[]) => {
    rh.autosave(...args)
    return Promise.resolve({ ok: { id: "draft-1" } })
  },
  outlineRecipe: () => Promise.resolve({ ok: rh.outline }),
  updateRecipe: (...args: unknown[]) => {
    rh.autosave(...args)
    return Promise.resolve({ ok: { id: "draft-1" } })
  },
  synthesizeRecipe: vi.fn(),
  synthesizeRecipeFromThread: vi.fn(),
}))
vi.mock("@/hooks/useRecipes", () => ({
  useRecipeRuns: () => ({ isSuccess: false, data: undefined }),
  useCreateRecipe: () => ({ isPending: false, mutate: vi.fn() }),
  useUpdateRecipe: () => ({ isPending: false, mutate: vi.fn() }),
}))
vi.mock("@/hooks/useAutomations", () => {
  const mutation = () => ({ isPending: false, mutate: vi.fn() })
  return {
    useCreateAutomation: mutation,
    useUpdateAutomation: mutation,
    useDeleteAutomation: mutation,
    useAutomationTools: () => ({ isSuccess: false, data: undefined }),
  }
})
vi.mock(
  "@/hooks/useFeatures",
  async () => (await import("@/test/featureFlags")).featuresMock
)
vi.mock("@/lib/analytics", () => ({ track: rh.track }))
vi.mock("./ConnectAppButton", () => ({ ConnectAppButton: () => null }))
vi.mock("@/components/automations/CronBuilder", async (original) => ({
  ...(await original<typeof import("@/components/automations/CronBuilder")>()),
  CronBuilder: () => null,
}))
vi.mock("@/components/recipes/RecipeForm", () => ({ RecipeForm: () => null }))
vi.mock("@/lib/toast", () => ({ toast: { success: vi.fn() } }))
vi.mock("@/i18n", () => ({
  msg: (text: string) => text,
  useT: () => (text: string, vars?: Record<string, unknown>) =>
    text.replace(/\{\{(\w+)\}\}/g, (_, k: string) => String(vars?.[k] ?? "")),
  T: (props: { children: JSX.Element }) => props.children,
  Var: (props: { children: JSX.Element }) => props.children,
}))

beforeEach(() => {
  rh.start.mockReset()
  rh.cancel.mockReset()
  rh.track.mockReset()
  rh.autosave.mockReset()
  rh.ctl = null
  rh.outline = []
  setTestFlags(WORKFLOW_FLAGS_ON)
  flush()
})
afterEach(() => {
  cleanup()
  vi.useRealTimers()
})

const compareOutline: OutlineBlock[] = [
  {
    id: "compare",
    kind: "think",
    step: "Compare plans",
    stepNo: 2,
    field: "",
    detail: "",
    parts: [{ text: "Compare the plans", slot: "" }],
    children: [],
  },
]

const source = { sessionId: "chat-1", pairIds: ["pair-1"] }

function renderDraft(
  fromChat = true,
  providers?: string[] | null,
  existing?: { recipeId: string }
) {
  render(() => (
    <WorkflowEditor
      fromChat={fromChat}
      existing={existing}
      seedName="Vector DB pricing"
      seedInputs={[
        {
          name: "providers",
          label: "Providers",
          type: "array",
          required: true,
          default:
            providers === null
              ? undefined
              : (providers ?? ["Pinecone", "Weaviate", "Qdrant", "Milvus"]),
          description: "",
        },
      ]}
      seedSteps={[
        {
          type: "script",
          name: "Gather pricing pages",
          script: "return tools.read_links({ urls: inputs.providers })",
          outputKey: "gathered",
          autoApproveTools: ["read_links"],
        },
        {
          type: "agentic",
          name: "Compare plans",
          goal: "Compare gathered.pages and post it to Slack.",
          outputKey: "comparison",
        },
      ]}
      source={fromChat ? source : undefined}
      onDone={vi.fn()}
    />
  ))
}

const settled = (over: Partial<RecipeRehearsal>): RecipeRehearsal => ({
  id: "r1",
  status: "passed",
  summary: "Found all 4 providers",
  checks: [],
  steps: [],
  held: [],
  limits: [],
  repairNote: "",
  createdAt: "",
  finishedAt: "",
  ...over,
})

/** One step of a try, as the parsed answer holds it. */
const tried = (over: Partial<RehearsalStep>): RehearsalStep => ({
  name: "Gather pricing pages",
  status: "completed",
  outputPreview: "",
  error: "",
  failureReason: "",
  facts: [],
  ...over,
})

const createButton = () =>
  screen.getByRole("button", { name: "Create workflow" })

const TRY_HELP = "Runs it now without posting or sending anything. Free."
const TRYING = "Trying it once… nothing is posted or sent."
// A draft from a chat offers it on its quiet line; the plain editor offers it
// once, with the buttons at the bottom.
const tryIt = () =>
  screen.queryByRole("button", { name: "Try it once" }) ??
  screen.getByRole("button", { name: "Try it" })
const startTry = () => {
  fireEvent.click(tryIt())
  flush()
  expect(rh.start).toHaveBeenCalled()
}

// The fix the backend sends back for this draft: the script becomes an AI
// step. It uses nothing the draft couldn't already use.
const fixedSpec = (firstStep: Record<string, unknown> = {}) => ({
  name: "Vector DB pricing",
  steps: [
    {
      name: "Find and read pricing pages",
      key: "gathered",
      kind: "agentic",
      goal: "Find and read the pricing page of each of inputs.providers.",
      outputKey: "gathered",
      allowedTools: ["read_links"],
      autoApproveTools: ["read_links"],
      ...firstStep,
    },
    {
      name: "Compare plans",
      key: "comparison",
      kind: "agentic",
      goal: "Compare gathered.pages and post it to Slack.",
      outputKey: "comparison",
    },
  ],
  edges: [],
  inputSchema: [
    {
      name: "providers",
      label: "Providers",
      type: "array",
      required: true,
      default: ["Pinecone", "Weaviate", "Qdrant", "Milvus"],
      description: "",
    },
  ],
})
// As the backend sends it: the steps are the fix's try; the first try is a
// status and a summary (its own steps only when the backend sends them).
const withFix = (
  firstStep?: Record<string, unknown>,
  firstTrySteps: RehearsalStep[] = [],
  firstTryOver: Partial<NonNullable<RecipeRehearsal["firstTry"]>> = {}
) =>
  settled({
    status: "passed",
    summary: "Found all 4 providers",
    repairNote: "Made the first step an AI step so it reads every page.",
    steps: [
      tried({
        name: "Find and read pricing pages",
        outputPreview: "Pinecone, Weaviate, Qdrant and Milvus, with prices",
      }),
      tried({ name: "Compare plans", outputPreview: "A table of 4 plans" }),
    ],
    firstTry: {
      status: "partial",
      summary: "Only found 1 of 4 providers",
      steps: firstTrySteps,
      held: [],
      limits: [],
      ...firstTryOver,
    },
    repairedSpec: fixedSpec(firstStep),
  })
const stepCard = (n: number) =>
  document.querySelector(`[data-step-card="${n}"]`) as HTMLElement

describe("a try only ever starts from a tap", () => {
  it("never starts by itself when a draft from a chat opens, or when it is edited", async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true })
    renderDraft()
    // Long enough for any effect that would have started one.
    await vi.advanceTimersByTimeAsync(50)
    expect(rh.start).not.toHaveBeenCalled()
    expect(screen.queryByText(TRYING)).toBeNull()
    // One quiet line: the action, what it does, and that it costs nothing.
    expect(tryIt()).toBeEnabled()
    expect(tryIt()).not.toHaveClass("bg-primary")
    expect(screen.getByText(TRY_HELP)).toBeVisible()
    fireEvent.click(screen.getByRole("button", { name: "Edit step 2" }))
    flush()
    fireEvent.input(screen.getByLabelText("Goal for step 2"), {
      target: { value: "Compare gathered.pages!" },
    })
    flush()
    await vi.advanceTimersByTimeAsync(50)
    expect(rh.start).not.toHaveBeenCalled()
    // Create never needed a try.
    expect(createButton()).toBeEnabled()
  })

  it("tries with the usual values and the chat when asked, and says nothing is sent", () => {
    renderDraft()
    startTry()
    expect(rh.start).toHaveBeenCalledTimes(1)
    const [req] = rh.start.mock.calls[0] as [
      {
        spec: Record<string, unknown> & { steps: unknown[] }
        inputs: Record<string, unknown>
        source: unknown
      },
    ]
    expect(req.spec.status).toBe("active")
    expect(req.spec.steps).toHaveLength(2)
    // The source rides beside the spec; nothing that is only for creating
    // (the key, where it started, whether it is scheduled) goes with a try.
    for (const key of ["source", "idempotencyKey", "entry", "scheduled"])
      expect(req.spec).not.toHaveProperty(key)
    expect(req.source).toEqual(source)
    expect(req.inputs).toEqual({
      providers: ["Pinecone", "Weaviate", "Qdrant", "Milvus"],
    })
    expect(screen.getByText(TRYING)).toBeVisible()
    expect(createButton()).toBeEnabled()
    expect(rh.track).toHaveBeenCalledWith("workflows", {
      action: "try_started",
    })
  })

  it("can be cancelled while it runs, back to the quiet line", () => {
    renderDraft()
    startTry()
    fireEvent.click(
      document.querySelector<HTMLElement>('[data-rehearsal="trying"] button')!
    )
    flush()
    expect(rh.cancel).toHaveBeenCalledOnce()
    expect(screen.queryByText(TRYING)).toBeNull()
    expect(tryIt()).toBeEnabled()
  })

  it("offers a try once in the plain editor, with no chat to compare with", () => {
    renderDraft(false)
    expect(rh.start).not.toHaveBeenCalled()
    expect(screen.getAllByRole("button", { name: /^Try it/ })).toHaveLength(1)
    startTry()
    expect((rh.start.mock.calls[0][0] as { source?: unknown }).source).toBe(
      undefined
    )
    expect(screen.getByText(TRYING)).toBeVisible()
  })

  it("offers a try with every workflow flag off", () => {
    setTestFlags({})
    flush()
    renderDraft()
    expect(
      screen.getByRole("button", { name: "Try it once" })
    ).toBeInTheDocument()
    expect(createButton()).toBeEnabled()
  })

  it("renders nothing about trying when the backend says it's switched off", async () => {
    renderDraft()
    startTry()
    rh.ctl!.settle("unavailable")
    flush()
    await waitFor(() => expect(screen.queryByText(TRYING)).toBeNull())
    expect(document.querySelector("[data-rehearsal]")).toBeNull()
  })
})

describe("a needed input with no usual value", () => {
  it("says why a try needs a value, and takes one for the try only", () => {
    renderDraft(true, null)
    expect(
      screen.getByText(
        "A try needs a value for Providers. It's used for this try only."
      )
    ).toBeVisible()
    expect(tryIt()).toBeDisabled()
    const needs = document.querySelector(
      "[data-rehearsal-needs]"
    ) as HTMLElement
    const field = needs.querySelector("input") as HTMLInputElement
    fireEvent.input(field, { target: { value: "Pinecone, Qdrant" } })
    flush()
    // Typing keeps the field (and focus) in place.
    expect(needs.querySelector("input")).toBe(field)
    expect(tryIt()).toBeEnabled()
    startTry()
    expect((rh.start.mock.calls[0][0] as { inputs: unknown }).inputs).toEqual({
      providers: ["Pinecone", "Qdrant"],
    })
    // It was not written into the workflow as a usual value.
    const spec = (
      rh.start.mock.calls[0][0] as {
        spec: { inputSchema: { name: string; default?: unknown }[] }
      }
    ).spec
    expect(spec.inputSchema[0].default).toBeUndefined()
  })

  // DITTO-5150: the button at the bottom was off, with the reason far above.
  it("says so beside Try it, which goes to the field", () => {
    renderDraft(false, null)
    const button = screen.getByRole("button", { name: "Try it" })
    expect(button).toBeEnabled()
    expect(button).toHaveAccessibleDescription(
      /It needs a value for Providers first\./
    )
    fireEvent.click(button)
    flush()
    expect(rh.start).not.toHaveBeenCalled()
    const field = screen.getByLabelText("Providers", {
      selector: "[data-rehearsal-need] input",
    })
    expect(field).toHaveFocus()

    fireEvent.input(field, { target: { value: "Pinecone" } })
    flush()
    expect(button).not.toHaveAccessibleDescription(/It needs a value/)
    fireEvent.click(button)
    flush()
    expect(rh.start).toHaveBeenCalledOnce()
  })
})

describe("what a try reports", () => {
  it("says plainly when it worked, with nothing above Create", async () => {
    renderDraft()
    startTry()
    rh.ctl!.settle("done", settled({}))
    flush()
    expect(
      await screen.findByText("Tried it: Found all 4 providers")
    ).toBeVisible()
    expect(screen.queryByText(/didn't work fully when tried/)).toBeNull()
    expect(screen.queryByRole("button", { name: "Try again" })).toBeNull()
    expect(screen.queryByText(/costMillicents|\$/)).toBeNull()
    expect(rh.track).toHaveBeenCalledWith("workflows", {
      action: "try_result",
      verdict: "passed",
      repair_offered: false,
    })
  })

  it("opens a try that worked to what happened too", async () => {
    renderDraft()
    startTry()
    rh.ctl!.settle(
      "done",
      settled({
        steps: [
          tried({ outputPreview: "4 pricing pages, one per provider" }),
          tried({ name: "Compare plans", outputPreview: "A table of 4 plans" }),
        ],
      })
    )
    flush()
    await screen.findByText("Tried it: Found all 4 providers")
    const see = screen.getByRole("button", { name: /Show what happened/ })
    expect(see).toHaveAttribute("aria-expanded", "false")
    expect(screen.queryByText("A table of 4 plans")).toBeNull()
    fireEvent.click(see)
    flush()
    expect(see).toHaveAttribute("aria-expanded", "true")
    expect(screen.getByText("4 pricing pages, one per provider")).toBeVisible()
    expect(screen.getByText("A table of 4 plans")).toBeVisible()
    // It worked: nothing to try again, nothing above Create.
    expect(screen.queryByRole("button", { name: "Try again" })).toBeNull()
  })

  it("says why a step failed in the backend's plain words when the step carries them", async () => {
    renderDraft()
    startTry()
    rh.ctl!.settle(
      "done",
      settled({
        status: "failed",
        summary: 'It stopped at "Gather pricing pages".',
        steps: [
          tried({
            status: "failed",
            error:
              "output_format: the step's answer did not match its declared output: the answer was not JSON",
            failureReason:
              "Ditto finished the work but couldn't format the result. Run it again.",
          }),
          tried({ name: "Compare plans", status: "skipped" }),
        ],
      })
    )
    flush()
    fireEvent.click(
      await screen.findByRole("button", { name: /Show what happened/ })
    )
    flush()
    expect(
      screen.getByText(
        "Ditto finished the work but couldn't format the result. Run it again."
      )
    ).toBeVisible()
    expect(screen.queryByText(/output_format|not JSON/)).toBeNull()
  })

  it("falls back to the step's own error when it carries no plain reason", async () => {
    renderDraft()
    startTry()
    rh.ctl!.settle(
      "done",
      settled({
        status: "failed",
        summary: 'It stopped at "Gather pricing pages".',
        steps: [
          tried({ status: "failed", error: "The page didn't open in time." }),
        ],
      })
    )
    flush()
    fireEvent.click(
      await screen.findByRole("button", { name: /Show what happened/ })
    )
    flush()
    expect(screen.getByText("The page didn't open in time.")).toBeVisible()
  })

  it("shows a try that fell short: what happened, what it held back, what it couldn't cover, and one sentence above Create", async () => {
    renderDraft()
    startTry()
    rh.ctl!.settle(
      "done",
      settled({
        status: "partial",
        summary: "Only found 1 of 4 providers",
        steps: [
          tried({ outputPreview: "Pinecone: $70 a month" }),
          tried({ name: "Compare plans", status: "skipped" }),
        ],
        held: [
          {
            step: "Compare plans",
            tool: "slack__send_message",
            effect: "send",
            note: "[rehearsal: would send]",
          },
        ],
        limits: [
          '"Gather pricing pages" was tried on the first 2 of 4 items. A real run does all of them.',
        ],
      })
    )
    flush()
    expect(
      await screen.findByText("Tried it: Only found 1 of 4 providers")
    ).toBeVisible()
    expect(
      screen.getByText("Didn't actually post to Slack while trying.")
    ).toBeVisible()
    expect(screen.queryByText("[rehearsal: would send]")).toBeNull()
    // What the try could not cover, in the backend's words, under the result.
    expect(
      screen.getByText(
        '"Gather pricing pages" was tried on the first 2 of 4 items. A real run does all of them.'
      )
    ).toBeVisible()
    const see = screen.getByRole("button", { name: /Show what happened/ })
    expect(see).toHaveAttribute("aria-expanded", "false")
    fireEvent.click(see)
    flush()
    expect(screen.getByText("Pinecone: $70 a month")).toBeVisible()
    expect(
      screen.getByText(
        "It didn't work fully when tried. You can still create it, or change something first."
      )
    ).toBeVisible()
    expect(createButton()).toBeEnabled()
    expect(createButton().getAttribute("aria-describedby")).toContain(
      "wf-tried-short"
    )
  })

  // A guide is a conversation, not steps that run on their own: there is
  // nothing to try, on the quiet line (a draft from a chat, or one that needs
  // a value first) as at the bottom.
  it("offers no try for a guide", () => {
    const guide = (fromChat: boolean) =>
      render(() => (
        <WorkflowEditor
          fromChat={fromChat}
          seedName="Plan a trip"
          seedRunsInChat
          seedInputs={[
            {
              name: "city",
              label: "City",
              type: "string",
              required: true,
              description: "",
            },
          ]}
          seedSteps={[
            {
              type: "agentic",
              name: "Follow the guide",
              goal: "Ask where they want to go, then plan it.",
            },
          ]}
          onDone={() => {}}
        />
      ))
    for (const fromChat of [true, false]) {
      const view = guide(fromChat)
      expect(screen.queryByRole("button", { name: "Try it once" })).toBeNull()
      expect(screen.queryByRole("button", { name: "Try it" })).toBeNull()
      view.unmount()
    }
  })

  it("says today's tries are used up, and that it can still be created", async () => {
    renderDraft()
    startTry()
    rh.ctl!.settle("limit")
    flush()
    expect(
      await screen.findByText(
        "You've used today's tries. You can still create it."
      )
    ).toBeVisible()
    // Trying again today can't help, so it isn't offered.
    expect(screen.queryByRole("button", { name: "Try again" })).toBeNull()
    expect(screen.queryByRole("button", { name: "Try it once" })).toBeNull()
    expect(createButton()).toBeEnabled()
    expect(rh.track).toHaveBeenCalledWith("workflows", {
      action: "try_result",
      verdict: "limit",
    })
  })

  it("says when two tries are already running, with Try again", async () => {
    renderDraft()
    startTry()
    rh.ctl!.settle("busy")
    flush()
    expect(
      await screen.findByText(
        "Two tries are already running. Wait for one to finish, then try again."
      )
    ).toBeVisible()
    fireEvent.click(screen.getByRole("button", { name: "Try again" }))
    flush()
    expect(rh.start).toHaveBeenCalledTimes(2)
  })

  it("says plainly when it stopped waiting, with Try again", async () => {
    renderDraft()
    startTry()
    rh.ctl!.settle("timeout")
    flush()
    expect(
      await screen.findByText(
        "The try took more than 2 minutes, so we stopped waiting. You can still create it."
      )
    ).toBeVisible()
    expect(screen.getByRole("button", { name: "Try again" })).toBeEnabled()
    expect(createButton()).toBeEnabled()
  })

  it("never tries again on its own after an edit; Try again does", async () => {
    renderDraft()
    startTry()
    rh.ctl!.settle("done", settled({}))
    flush()
    await screen.findByText("Tried it: Found all 4 providers")
    fireEvent.click(screen.getByRole("button", { name: "Edit step 2" }))
    flush()
    const goal = screen.getByLabelText("Goal for step 2")
    fireEvent.input(goal, { target: { value: "Compare gathered.pages." } })
    flush()
    fireEvent.input(goal, { target: { value: "Compare gathered.pages!" } })
    flush()
    expect(rh.start).toHaveBeenCalledTimes(1)
    expect(
      screen.getByText("Tried it before your changes: Found all 4 providers")
    ).toBeVisible()
    fireEvent.click(screen.getByRole("button", { name: "Try again" }))
    flush()
    expect(rh.start).toHaveBeenCalledTimes(2)
    expect(screen.getByText(TRYING)).toBeVisible()
  })
})

describe("a fix Ditto has is an offer", () => {
  it("is never applied or saved by itself: it says what it would change and waits", async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true })
    renderDraft()
    startTry()
    rh.ctl!.settle("done", withFix())
    flush()
    expect(
      await screen.findByText(
        "Ditto has a fix: Made the first step an AI step so it reads every page."
      )
    ).toBeVisible()
    // What changes, before anything does.
    expect(
      screen.getByRole("list", { name: "What the fix changes" })
    ).toHaveTextContent("Step 1 is rewritten: Find and read pricing pages")
    // The draft on screen is untouched, and what is reported is ITS try.
    expect(stepCard(1).textContent).toContain("Gather pricing pages")
    expect(document.querySelector("[data-step-changed]")).toBeNull()
    expect(
      screen.getByText("Tried it: Only found 1 of 4 providers")
    ).toBeVisible()
    expect(screen.queryByText("Tried it: Found all 4 providers")).toBeNull()
    expect(screen.queryByText(/Using Ditto's fix/)).toBeNull()
    // Nothing was written anywhere: no autosave of a draft nobody chose.
    await vi.advanceTimersByTimeAsync(1_200)
    expect(rh.autosave).not.toHaveBeenCalled()
    expect(stepCard(1).textContent).toContain("Gather pricing pages")
    expect(rh.track).toHaveBeenCalledWith("workflows", {
      action: "try_result",
      verdict: "partial",
      repair_offered: true,
    })
  })

  it("still opens to what happened while the fix is on offer", async () => {
    renderDraft()
    startTry()
    rh.ctl!.settle("done", withFix())
    flush()
    await screen.findByRole("button", { name: "Use fix" })
    // The line reports the first try, and it can be opened.
    expect(
      screen.getByText("Tried it: Only found 1 of 4 providers")
    ).toBeVisible()
    const see = screen.getByRole("button", { name: /Show what happened/ })
    fireEvent.click(see)
    flush()
    // What Ditto's changed draft did when it was tried, named as that.
    expect(
      screen.getByText("With Ditto's fix: Found all 4 providers")
    ).toBeVisible()
    expect(
      screen.getByText("Pinecone, Weaviate, Qdrant and Milvus, with prices")
    ).toBeVisible()
    expect(screen.getByText("A table of 4 plans")).toBeVisible()
    // Opening it changed nothing: the fix is still only an offer.
    expect(stepCard(1).textContent).toContain("Gather pricing pages")
    expect(screen.getByRole("button", { name: "Use fix" })).toBeVisible()
    expect(rh.start).toHaveBeenCalledTimes(1)
  })

  it("shows the first try's own steps under the offer when the backend sends them", async () => {
    renderDraft()
    startTry()
    rh.ctl!.settle(
      "done",
      withFix(undefined, [
        tried({ outputPreview: "Pinecone: $70 a month" }),
        tried({
          name: "Compare plans",
          status: "failed",
          error: "output_format: the answer was not JSON",
          failureReason:
            "Ditto finished the work but couldn't format the result. Run it again.",
        }),
      ])
    )
    flush()
    fireEvent.click(
      await screen.findByRole("button", { name: /Show what happened/ })
    )
    flush()
    const tries = [...document.querySelectorAll("[data-rehearsal-try]")].map(
      (el) => el.textContent ?? ""
    )
    expect(tries).toHaveLength(2)
    // The first try first: its steps, a short preview, and the plain reason.
    expect(tries[0]).toContain("First try: Only found 1 of 4 providers")
    expect(tries[0]).toContain("Pinecone: $70 a month")
    expect(tries[0]).toContain(
      "Ditto finished the work but couldn't format the result. Run it again."
    )
    expect(tries[0]).not.toContain("not JSON")
    expect(tries[1]).toContain("With Ditto's fix: Found all 4 providers")
    expect(tries[1]).toContain("A table of 4 plans")
  })

  // QA-130: the line read "The trial returned only OK" while the step said
  // "Last try: QA & Testing Notes…", which was the fix's try.
  it("puts the first try's results in the outline until the fix is taken", async () => {
    rh.outline = compareOutline
    renderDraft()
    const line = () => screen.queryByTestId("workflow-outline-result")
    await screen.findByText("Compare the plans", {}, { timeout: 3_000 })
    startTry()
    const answer = (text: string) =>
      tried({ name: "Compare plans", facts: [{ key: "", text }] })
    rh.ctl!.settle("done", {
      ...withFix(undefined, [answer("OK")]),
      steps: [
        tried({ name: "Find and read pricing pages" }),
        answer("Memory report"),
      ],
    })
    flush()
    await waitFor(() => expect(line()).toHaveTextContent("Last try: OK"))
    fireEvent.click(screen.getByRole("button", { name: "Use fix" }))
    flush()
    await waitFor(
      () => expect(line()).toHaveTextContent("Last try: Memory report"),
      { timeout: 3_000 }
    )
  })

  // An older backend sends no steps for the first try: nothing is said,
  // rather than the fix's result.
  it("says nothing in the outline when the first try's steps are unknown", async () => {
    rh.outline = compareOutline
    renderDraft()
    await screen.findByText("Compare the plans", {}, { timeout: 3_000 })
    startTry()
    rh.ctl!.settle("done", {
      ...withFix(),
      steps: [
        tried({ name: "Compare plans", facts: [{ key: "", text: "Report" }] }),
      ],
    })
    flush()
    await screen.findByRole("button", { name: "Use fix" })
    expect(screen.queryByTestId("workflow-outline-result")).toBeNull()
  })

  it("says what the first try held back and couldn't cover, not the fix's try", async () => {
    renderDraft()
    startTry()
    rh.ctl!.settle("done", {
      ...withFix(undefined, [tried({})], {
        limits: ["The first try's limit."],
      }),
      limits: ["The fix's limit."],
      held: [
        {
          step: "Compare plans",
          tool: "slack__send_message",
          effect: "send",
          note: "",
        },
      ],
    })
    flush()
    expect(await screen.findByText("The first try's limit.")).toBeVisible()
    expect(screen.queryByText("The fix's limit.")).toBeNull()
    expect(screen.queryByText(/Didn't actually/)).toBeNull()
    fireEvent.click(screen.getByRole("button", { name: "Use fix" }))
    flush()
    expect(await screen.findByText("The fix's limit.")).toBeVisible()
    expect(screen.getByText(/Didn't actually/)).toBeVisible()
  })

  it("keeps the first try behind the disclosure once the fix is taken", async () => {
    renderDraft()
    startTry()
    rh.ctl!.settle(
      "done",
      withFix(undefined, [tried({ outputPreview: "Pinecone: $70 a month" })])
    )
    flush()
    fireEvent.click(await screen.findByRole("button", { name: "Use fix" }))
    flush()
    await waitFor(() =>
      expect(screen.getByText("Tried it: Found all 4 providers")).toBeVisible()
    )
    fireEvent.click(screen.getByRole("button", { name: /Show what happened/ }))
    flush()
    const tries = [...document.querySelectorAll("[data-rehearsal-try]")].map(
      (el) => el.textContent ?? ""
    )
    expect(tries[0]).toContain("First try: Only found 1 of 4 providers")
    expect(tries[0]).toContain("Pinecone: $70 a month")
    // The try being reported is now the fix's: its steps, with no second label.
    expect(tries[1]).toContain("A table of 4 plans")
    expect(screen.queryByText(/With Ditto's fix:/)).toBeNull()
  })

  it("Use fix applies it, marks what changed, and Undo puts the draft back", async () => {
    renderDraft()
    startTry()
    rh.ctl!.settle("done", withFix())
    flush()
    fireEvent.click(await screen.findByRole("button", { name: "Use fix" }))
    flush()
    await waitFor(() =>
      expect(stepCard(1).textContent).toContain("Find and read pricing pages")
    )
    expect(stepCard(1).querySelector("[data-step-changed]")).not.toBeNull()
    expect(stepCard(2).querySelector("[data-step-changed]")).toBeNull()
    // The later step's reference reads as the fixed step's name.
    expect(stepCard(2).querySelector("[data-step-token]")?.textContent).toBe(
      "Find and read pricing pages"
    )
    expect(
      screen.getByText(
        "Using Ditto's fix: Made the first step an AI step so it reads every page."
      )
    ).toBeVisible()
    expect(screen.queryByText(/Ditto has a fix/)).toBeNull()
    // The fixed draft is the one the second try ran: current, not stale.
    await waitFor(() =>
      expect(screen.getByText("Tried it: Found all 4 providers")).toBeVisible()
    )
    expect(rh.track).toHaveBeenCalledWith("workflows", {
      action: "repair_used",
    })

    fireEvent.click(screen.getByRole("button", { name: "Undo" }))
    flush()
    await waitFor(() =>
      expect(stepCard(1).textContent).toContain("Gather pricing pages")
    )
    expect(document.querySelector("[data-step-changed]")).toBeNull()
    expect(screen.queryByText(/Using Ditto's fix/)).toBeNull()
    // Back on the draft the first try ran, with the fix on offer again.
    await waitFor(() =>
      expect(
        screen.getByText("Tried it: Only found 1 of 4 providers")
      ).toBeVisible()
    )
    expect(screen.getByRole("button", { name: "Use fix" })).toBeVisible()
    expect(rh.track).toHaveBeenCalledWith("workflows", {
      action: "repair_undone",
    })
    // None of it started another try.
    expect(rh.start).toHaveBeenCalledTimes(1)
  })

  it("counts as a change to an existing workflow until it is undone", async () => {
    renderDraft(false, undefined, { recipeId: "r-1" })
    startTry()
    const fix = withFix()
    // A branch, so the fix opens in the graph editor.
    const repairedSpec = {
      ...fix.repairedSpec!,
      edges: [{ from: "gathered", to: "comparison", kind: "seq" }],
    } as typeof fix.repairedSpec
    rh.ctl!.settle("done", { ...fix, repairedSpec })
    flush()
    const useFix = await screen.findByRole("button", { name: "Use fix" })
    expect(hasBlockingSurfaceLeaveGuard()).toBe(false)
    fireEvent.click(useFix)
    flush()
    expect(screen.getByText("Graph editor")).toBeInTheDocument()
    expect(hasBlockingSurfaceLeaveGuard()).toBe(true)
    fireEvent.click(screen.getByRole("button", { name: "Undo" }))
    flush()
    expect(hasBlockingSurfaceLeaveGuard()).toBe(false)
  })

  it("is not offered once the draft has been edited", async () => {
    renderDraft()
    startTry()
    rh.ctl!.settle("done", withFix())
    flush()
    await screen.findByRole("button", { name: "Use fix" })
    fireEvent.click(screen.getByRole("button", { name: "Edit step 2" }))
    flush()
    fireEvent.input(screen.getByLabelText("Goal for step 2"), {
      target: { value: "Compare gathered.pages!" },
    })
    flush()
    expect(screen.queryByRole("button", { name: "Use fix" })).toBeNull()
    expect(screen.queryByText(/Ditto has a fix/)).toBeNull()
  })

  it("never offers a fix that would use a tool or skip an approval the draft didn't have", async () => {
    for (const widened of [
      { allowedTools: ["read_links", "search_memories"] },
      { autoApproveTools: ["read_links", "slack__send_message"] },
    ]) {
      renderDraft()
      startTry()
      rh.ctl!.settle("done", withFix(widened))
      flush()
      await screen.findByText("Tried it: Only found 1 of 4 providers")
      expect(screen.queryByRole("button", { name: "Use fix" })).toBeNull()
      expect(screen.queryByText(/Ditto has a fix/)).toBeNull()
      expect(stepCard(1).textContent).toContain("Gather pricing pages")
      cleanup()
      rh.start.mockReset()
    }
  })

  it("shows a note with no fix as plain text", async () => {
    renderDraft()
    startTry()
    rh.ctl!.settle(
      "done",
      settled({
        status: "partial",
        summary: "Only found 1 of 4 providers",
        repairNote: "Couldn't fix it automatically.",
      })
    )
    flush()
    const note = await screen.findByText("Couldn't fix it automatically.")
    expect(note.querySelector("button")).toBeNull()
    expect(screen.queryByRole("button", { name: "Use fix" })).toBeNull()
    expect(screen.queryByText(/Ditto has a fix/)).toBeNull()
  })
})

describe("trying comes first on a new workflow", () => {
  const tryFirstButton = () => screen.queryByRole("button", { name: "Try it" })
  const createButton = () =>
    screen.getByRole("button", { name: "Create workflow" })

  it("makes Try it the main action and keeps Create one tap away", () => {
    renderDraft()
    expect(tryFirstButton()).toBeVisible()
    expect(tryFirstButton()).toBeEnabled()
    // Create is still there and still works; it is just not the lead.
    expect(createButton()).toBeEnabled()
    expect(
      screen.getByText(
        "Trying it runs it once now, without posting or sending anything. Free."
      )
    ).toBeVisible()
  })

  it("starts a try from the action row, and never by itself", () => {
    renderDraft()
    expect(rh.start).not.toHaveBeenCalled()
    fireEvent.click(tryFirstButton()!)
    flush()
    expect(rh.start).toHaveBeenCalledTimes(1)
    expect(screen.getByText(TRYING)).toBeVisible()
  })

  // DITTO-5408: the page scrolls, so the second click lands on another button.
  it("leaves the rest of the page alone on a double-click", () => {
    renderDraft()
    const more = screen.getByRole("button", { name: "More options" })
    const open = more.getAttribute("aria-expanded")
    fireEvent.click(tryFirstButton()!, { detail: 1 })
    flush()
    fireEvent.click(more, { detail: 2 })
    flush()
    expect(rh.start).toHaveBeenCalledTimes(1)
    expect(more).toHaveAttribute("aria-expanded", open)
  })

  it("moves focus to the try's report when the pressed button goes away", () => {
    renderDraft()
    const button = tryFirstButton()!
    button.focus()
    expect(document.activeElement).toBe(button)
    fireEvent.click(button)
    flush()
    // Starting the try removes the button; focus must not fall to the page.
    expect(tryFirstButton()).toBeNull()
    const report = screen.getByRole("group", { name: "Trying it once" })
    expect(document.activeElement).toBe(report)
    expect(report).toContainElement(screen.getByText(TRYING))
    // Reachable from code only: it is not a stop in the tab order.
    expect(report).toHaveAttribute("tabindex", "-1")
  })

  // Both sit near the top, and the page's reset guard undoes a scroll that
  // lands there unless it is told (DITTO-5150).
  it.each([
    { to: "the report", usual: undefined, target: "[role=group]" },
    { to: "the field", usual: null, target: "[data-rehearsal-need] input" },
  ])("brings $to into view and stays there", async ({ usual, target }) => {
    renderDraft(false, usual)
    const page = document.querySelector("form")!.parentElement!
    let top = 1052
    page.style.overflowY = "auto"
    Object.defineProperties(page, {
      scrollHeight: { value: 3000 },
      clientHeight: { value: 600 },
      scrollTop: {
        get: () => top,
        set: (value: number) => {
          top = value
        },
      },
    })
    const guard = installScrollResetGuard(page)
    onTestFinished(guard.dispose)
    const el = [...document.querySelectorAll<HTMLElement>(target)].find(
      (x) => usual === null || x.getAttribute("aria-label") === "Trying it once"
    )!
    el.getBoundingClientRect = () => new DOMRect(0, 200 - top, 200, 40)

    fireEvent.click(screen.getByRole("button", { name: "Try it" }))
    flush()
    fireEvent.scroll(page)
    // Longer than the guard's frames after a change on the page.
    await new Promise((done) => setTimeout(done, 200))
    expect(el).toHaveFocus()
    expect(top).toBe(0)
  })

  it("leaves the Enter that commits composed text (an IME) alone", () => {
    renderDraft(false)
    const name = screen.getByDisplayValue("Vector DB pricing")
    expect(tryFirstButton()).toBeVisible()
    expect(fireEvent.keyDown(name, { key: "Enter", isComposing: true })).toBe(
      true
    )
    // Some browsers report the composing key as 229 without isComposing.
    expect(fireEvent.keyDown(name, { key: "Enter", keyCode: 229 })).toBe(true)
    // An ordinary Enter is still held.
    expect(fireEvent.keyDown(name, { key: "Enter", keyCode: 13 })).toBe(false)
  })

  it("does not create the workflow on Enter in a field while Try leads", () => {
    renderDraft(false)
    const name = screen.getByDisplayValue("Vector DB pricing")
    expect(tryFirstButton()).toBeVisible()
    // fireEvent returns false when the default (the implicit submit through
    // Create) was prevented.
    expect(fireEvent.keyDown(name, { key: "Enter" })).toBe(false)
    expect(rh.start).not.toHaveBeenCalled()
    // Other keys, and Enter on the buttons themselves, are left alone.
    expect(fireEvent.keyDown(name, { key: "a" })).toBe(true)
    expect(fireEvent.keyDown(createButton(), { key: "Enter" })).toBe(true)
    expect(fireEvent.keyDown(tryFirstButton()!, { key: "Enter" })).toBe(true)
  })

  it("lets Enter in a field create again once Create leads", async () => {
    renderDraft(false)
    const name = screen.getByDisplayValue("Vector DB pricing")
    fireEvent.click(tryFirstButton()!)
    flush()
    rh.ctl!.settle("done", settled({}))
    flush()
    expect(
      await screen.findByText("Tried it: Found all 4 providers")
    ).toBeVisible()
    expect(tryFirstButton()).toBeNull()
    expect(fireEvent.keyDown(name, { key: "Enter" })).toBe(true)
  })

  it("hands the lead back to Create once this draft has been tried", async () => {
    renderDraft()
    fireEvent.click(tryFirstButton()!)
    flush()
    rh.ctl!.settle("done", settled({}))
    flush()
    expect(
      await screen.findByText("Tried it: Found all 4 providers")
    ).toBeVisible()
    expect(tryFirstButton()).toBeNull()
    expect(createButton()).toBeEnabled()
  })
})
