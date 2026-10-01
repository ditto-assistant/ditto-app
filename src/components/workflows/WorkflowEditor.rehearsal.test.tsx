import {
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
} from "@solidjs/testing-library"
import type { JSX } from "solid-js"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import type { RecipeRehearsal } from "@/api/recipeRehearsals"
import type { RehearsalPhase } from "@/hooks/useWorkflowRehearsal"
import { WorkflowEditor } from "./WorkflowEditor"

const rh = vi.hoisted(() => ({
  start: vi.fn(),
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
          setPhase(next)
        },
      }
      return {
        phase,
        result: () => (phase() === "done" ? result() : undefined),
        triedKey: tried,
        start: (req: unknown, key: string) => {
          rh.start(req, key)
          setTried(key)
          setResult(undefined)
          setPhase("trying")
        },
        adopt: (key: string) => setTried(key),
      }
    },
  }
})
vi.mock("@/hooks/useAuth", () => ({
  useAuth: () => ({ user: () => ({ uid: "u1" }) }),
}))
vi.mock("@tanstack/solid-query", () => ({
  useQueryClient: () => ({ invalidateQueries: vi.fn() }),
}))
vi.mock("@/api/recipes", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/api/recipes")>()),
  createRecipe: vi.fn().mockResolvedValue({ ok: { id: "draft-1" } }),
  updateRecipe: vi.fn().mockResolvedValue({ ok: { id: "draft-1" } }),
  synthesizeRecipe: vi.fn(),
  synthesizeRecipeFromThread: vi.fn(),
}))
vi.mock("@/hooks/useRecipes", () => ({
  useCreateRecipe: () => ({ isPending: false, mutateAsync: vi.fn() }),
  useUpdateRecipe: () => ({ isPending: false, mutateAsync: vi.fn() }),
}))
vi.mock("@/hooks/useAutomations", () => {
  const mutation = () => ({ isPending: false, mutateAsync: vi.fn() })
  return {
    useCreateAutomation: mutation,
    useUpdateAutomation: mutation,
    useDeleteAutomation: mutation,
  }
})
vi.mock("@/components/automations/CronBuilder", () => ({
  CronBuilder: () => null,
}))
vi.mock("@/components/recipes/RecipeForm", () => ({ RecipeForm: () => null }))
vi.mock("sonner-solid", () => ({ toast: { success: vi.fn() } }))
vi.mock("@/i18n", () => ({
  msg: (text: string) => text,
  useT: () => (text: string, vars?: Record<string, unknown>) =>
    text.replace(/\{\{(\w+)\}\}/g, (_, k: string) => String(vars?.[k] ?? "")),
  T: (props: { children: JSX.Element }) => props.children,
  Var: (props: { children: JSX.Element }) => props.children,
}))

beforeEach(() => {
  rh.start.mockReset()
  rh.ctl = null
})
afterEach(cleanup)

const source = { sessionId: "chat-1", pairIds: ["pair-1"] }

function renderDraft(fromChat = true) {
  render(() => (
    <WorkflowEditor
      fromChat={fromChat}
      seedName="Vector DB pricing"
      seedInputs={[
        {
          name: "providers",
          label: "Providers",
          type: "array",
          required: true,
          default: ["Pinecone", "Weaviate", "Qdrant", "Milvus"],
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
  repairNote: "",
  createdAt: "",
  finishedAt: "",
  ...over,
})

const createButton = () =>
  screen.getByRole("button", { name: "Create workflow" })

describe("trying a draft from a chat once", () => {
  it("starts one try as it opens, with the usual values and the chat", async () => {
    renderDraft()
    await waitFor(() => expect(rh.start).toHaveBeenCalledTimes(1))
    const [req] = rh.start.mock.calls[0] as [
      {
        spec: { status: string; steps: unknown[]; source?: unknown }
        inputs: Record<string, unknown>
        source: unknown
      },
    ]
    expect(req.spec.status).toBe("active")
    expect(req.spec.steps).toHaveLength(2)
    // The source rides beside the spec, not inside it.
    expect(req.spec.source).toBeUndefined()
    expect(req.source).toEqual(source)
    expect(req.inputs).toEqual({
      providers: ["Pinecone", "Weaviate", "Qdrant", "Milvus"],
    })
    expect(screen.getByText("Trying it once…")).toBeVisible()
    // Create never waits for the try.
    expect(createButton()).toBeEnabled()
  })

  it("says plainly when it worked, with nothing above Create", async () => {
    renderDraft()
    await waitFor(() => expect(rh.start).toHaveBeenCalled())
    rh.ctl!.settle("done", settled({}))
    expect(
      await screen.findByText("Tried it: Found all 4 providers")
    ).toBeVisible()
    expect(screen.queryByText(/didn't work fully when tried/)).toBeNull()
    expect(screen.queryByRole("button", { name: "Try again" })).toBeNull()
    expect(screen.queryByText(/costMillicents|\$/)).toBeNull()
  })

  it("shows a try that fell short, what happened, what it held back, and one sentence above Create", async () => {
    renderDraft()
    await waitFor(() => expect(rh.start).toHaveBeenCalled())
    rh.ctl!.settle(
      "done",
      settled({
        status: "partial",
        summary: "Only found 1 of 4 providers",
        steps: [
          {
            name: "Gather pricing pages",
            status: "completed",
            outputPreview: "Pinecone: $70 a month",
            error: "",
          },
          {
            name: "Compare plans",
            status: "skipped",
            outputPreview: "",
            error: "",
          },
        ],
        held: [
          {
            step: "Compare plans",
            tool: "slack__send_message",
            effect: "send",
            note: "[rehearsal: would send]",
          },
        ],
      })
    )
    expect(
      await screen.findByText("Tried it: Only found 1 of 4 providers")
    ).toBeVisible()
    expect(
      screen.getByText("Didn't actually post to Slack while trying.")
    ).toBeVisible()
    expect(screen.queryByText("[rehearsal: would send]")).toBeNull()
    const see = screen.getByRole("button", { name: /Show what happened/ })
    expect(see).toHaveAttribute("aria-expanded", "false")
    fireEvent.click(see)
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

  it("applies Ditto's repair to the draft, marks what changed, and can undo it", async () => {
    renderDraft()
    await waitFor(() => expect(rh.start).toHaveBeenCalled())
    rh.ctl!.settle(
      "done",
      settled({
        status: "passed",
        summary: "Found all 4 providers",
        repairNote: "Made the first step an AI step so it reads every page.",
        firstTry: { status: "partial", summary: "Only found 1 of 4 providers" },
        repairedSpec: {
          name: "Vector DB pricing",
          steps: [
            {
              name: "Find and read pricing pages",
              key: "gathered",
              kind: "agentic",
              goal: "Find and read the pricing page of each of inputs.providers.",
              outputKey: "gathered",
              allowedTools: ["search_web", "read_links"],
              autoApproveTools: ["read_links"],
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
        },
      })
    )
    expect(
      await screen.findByText(
        "Ditto fixed it: Made the first step an AI step so it reads every page."
      )
    ).toBeVisible()
    const step1 = document.querySelector('[data-step-card="1"]') as HTMLElement
    expect(step1.textContent).toContain("Find and read pricing pages")
    expect(step1.querySelector("[data-step-changed]")).not.toBeNull()
    const step2 = document.querySelector('[data-step-card="2"]') as HTMLElement
    expect(step2.querySelector("[data-step-changed]")).toBeNull()
    // The later step's reference reads as the repaired step's name.
    expect(step2.querySelector("[data-step-token]")?.textContent).toBe(
      "Find and read pricing pages"
    )
    // The repaired draft is the one that was tried: current, not stale.
    await waitFor(() =>
      expect(screen.getByText("Tried it: Found all 4 providers")).toBeVisible()
    )

    fireEvent.click(screen.getByRole("button", { name: "Undo fix" }))
    await waitFor(() =>
      expect(
        (document.querySelector('[data-step-card="1"]') as HTMLElement)
          .textContent
      ).toContain("Gather pricing pages")
    )
    expect(document.querySelector("[data-step-changed]")).toBeNull()
    expect(screen.queryByText(/Ditto fixed it/)).toBeNull()
    // Back to the draft the first try ran, which fell short.
    await waitFor(() =>
      expect(
        screen.getByText("Tried it: Only found 1 of 4 providers")
      ).toBeVisible()
    )
    expect(rh.start).toHaveBeenCalledTimes(1)
  })

  it("never tries again on its own after an edit; Try again does", async () => {
    renderDraft()
    await waitFor(() => expect(rh.start).toHaveBeenCalledTimes(1))
    rh.ctl!.settle("done", settled({}))
    await screen.findByText("Tried it: Found all 4 providers")
    fireEvent.click(screen.getByRole("button", { name: "Edit step 2" }))
    const goal = screen.getByLabelText("Goal for step 2")
    fireEvent.input(goal, { target: { value: "Compare gathered.pages." } })
    fireEvent.input(goal, { target: { value: "Compare gathered.pages!" } })
    expect(rh.start).toHaveBeenCalledTimes(1)
    expect(
      screen.getByText("Tried it before your changes: Found all 4 providers")
    ).toBeVisible()
    fireEvent.click(screen.getByRole("button", { name: "Try again" }))
    expect(rh.start).toHaveBeenCalledTimes(2)
    expect(screen.getByText("Trying it once…")).toBeVisible()
  })

  it("renders nothing about trying when it's switched off", async () => {
    renderDraft()
    await waitFor(() => expect(rh.start).toHaveBeenCalled())
    rh.ctl!.settle("unavailable")
    await waitFor(() =>
      expect(screen.queryByText("Trying it once…")).toBeNull()
    )
    expect(document.querySelector("[data-rehearsal]")).toBeNull()
  })
})

describe("trying a workflow in the plain editor", () => {
  it("offers Try it once and never starts on its own", async () => {
    renderDraft(false)
    await Promise.resolve()
    expect(rh.start).not.toHaveBeenCalled()
    const tryIt = screen.getByRole("button", { name: "Try it once" })
    fireEvent.click(tryIt)
    expect(rh.start).toHaveBeenCalledTimes(1)
    expect((rh.start.mock.calls[0][0] as { source?: unknown }).source).toBe(
      undefined
    )
    expect(screen.getByText("Trying it once…")).toBeVisible()
  })
})
