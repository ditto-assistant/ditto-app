import { createSignal, flush } from "solid-js"
/// <reference lib="dom" />
import { fireEvent, render, screen, waitFor } from "@solidjs/testing-library"
import { QueryClient, QueryClientProvider } from "@tanstack/solid-query"

import { beforeEach, describe, expect, it, vi } from "vitest"

const mocks = vi.hoisted(() => ({
  mutate: vi.fn(),
  runNow: vi.fn(),
  runNowAsync: vi.fn(),
  openWorkflowTarget: vi.fn(),
}))

vi.mock("@/hooks/useAuth", () => ({
  useAuth: () => ({ user: () => ({ uid: "u1" }) }),
}))
vi.mock("@/hooks/useRecipes", () => ({
  useAnswerRecipeRun: () => ({ isPending: false, mutate: vi.fn() }),
  useRecipe: () => ({
    isSuccess: false,
    isError: false,
    isFetching: false,
    error: null,
    data: undefined,
  }),
  useRecipeRuns: () => ({ isSuccess: true, data: { runs: [] } }),
  useRecipesList: () => ({ isSuccess: true, data: undefined }),
  useCreateRecipe: () => ({ isPending: false, mutate: mocks.mutate }),
  useUpdateRecipe: () => ({ isPending: false, mutate: vi.fn() }),
  useDeleteRecipe: () => ({ mutate: vi.fn() }),
  useRunRecipeNow: () => ({
    isPending: false,
    mutate: mocks.runNowAsync,
  }),
  useRecipeByKey: () => ({ data: undefined, isPending: false }),
  useDecideWorkflowAuthoring: () => vi.fn(),
  useRecordChatCardDecision: () => vi.fn(),
  useRecipeRunDetail: () => ({
    isSuccess: true,
    data: {
      status: "completed",
      errorMessage: "",
      stepRuns: [
        {
          id: "sr1",
          name: "Write the brief",
          kind: "agentic",
          status: "completed",
          output: "Your brief is ready.",
        },
      ],
    },
  }),
}))
vi.mock("@/hooks/useAutomations", () => ({
  useAutomationsList: () => ({ isSuccess: true, data: undefined }),
  useSetAutomationEnabled: () => ({ isPending: false, mutate: vi.fn() }),
  useAutomationByKey: () => ({ data: undefined, isPending: false }),
  useCreateAutomation: () => ({ isPending: false, mutate: vi.fn() }),
  useUpdateAutomation: () => ({ isPending: false, mutate: vi.fn() }),
  useDeleteAutomation: () => ({ isPending: false, mutate: vi.fn() }),
}))
vi.mock("@/components/recipes/RecipeForm", () => ({ RecipeForm: () => null }))
vi.mock("@/components/MarkdownRenderer", () => ({
  default: (p: { children: string }) => <div>{p.children}</div>,
}))
vi.mock("@/components/workflows/workflowNavigation", () => ({
  openWorkflowTarget: mocks.openWorkflowTarget,
}))

import {
  __resetSupersededProposals,
  RecipeApprovalCard,
} from "./RecipeApprovalCard"
import { RecipeApprovalProposalSchema } from "./recipeApprovalCardProtocol"
import type { JSX } from "@solidjs/web"

const withQuery = (ui: () => JSX.Element) => {
  const queryClient = new QueryClient({
    defaultOptions: { queries: { retry: false } },
  })
  return () => (
    <QueryClientProvider client={queryClient}>{ui()}</QueryClientProvider>
  )
}

type Sched = {
  runMode: "cron"
  cronExpr: string
  timezone: string
  summary: string
}

const cronSchedule: Sched = {
  runMode: "cron",
  cronExpr: "0 * * * *",
  timezone: "America/Chicago",
  summary: 'Runs on schedule "0 * * * *" (America/Chicago)',
}

const gatedProposal = (schedule?: Sched) => ({
  kind: "recipe_proposal" as const,
  status: "awaiting_confirmation",
  spec: {
    name: "Hourly AI/ML Paper Digest",
    description: "Fetch and summarize papers",
    steps: [
      {
        name: "Discover Latest AI Paper",
        kind: "agentic" as const,
        goal: "Find a paper",
        allowedTools: ["read_links"],
        autoApproveTools: ["read_links"],
        control: null,
        condition: null,
      },
    ],
    edges: [],
    inputSchema: [],
  },
  stepSummary: ["Find a paper"],
  schedule,
})

describe("RecipeApprovalCard pre-authorization consent", () => {
  beforeEach(() => {
    mocks.mutate.mockReset()
    // Every test here reuses one tool-call id; an Apply in one must not read
    // as already-applied in the next.
    __resetSupersededProposals()
  })

  // "Runs destructive actions automatically" tells a user nothing actionable.
  // The tool names let them judge it.
  it("names the tools that will run unattended", () => {
    render(
      withQuery(() => (
        <RecipeApprovalCard proposal={gatedProposal()} idempotencyKey="c1" />
      ))
    )
    expect(screen.getByText(/reads web pages/)).toBeInTheDocument()
    expect(
      screen.getByRole("checkbox", { name: /without asking/i })
    ).toBeChecked()
  })

  it("keeps the pre-authorization when the user leaves it checked", async () => {
    mocks.mutate.mockResolvedValue({ id: "r1" })
    render(
      withQuery(() => (
        <RecipeApprovalCard proposal={gatedProposal()} idempotencyKey="c1" />
      ))
    )
    fireEvent.click(screen.getByRole("button", { name: /save workflow/i }))
    flush()
    await waitFor(() => expect(mocks.mutate).toHaveBeenCalled())

    const sent = mocks.mutate.mock.calls[0][0] as {
      steps: { autoApproveTools?: string[] }[]
    }
    expect(sent.steps[0].autoApproveTools).toEqual(["read_links"])
  })

  // Declining must actually strip it from what is saved, not just from the UI.
  it("strips the pre-authorization when the user unchecks it", async () => {
    mocks.mutate.mockResolvedValue({ id: "r1" })
    render(
      withQuery(() => (
        <RecipeApprovalCard proposal={gatedProposal()} idempotencyKey="c1" />
      ))
    )
    fireEvent.click(screen.getByRole("checkbox", { name: /without asking/i }))
    flush()
    fireEvent.click(screen.getByRole("button", { name: /save workflow/i }))
    flush()
    await waitFor(() => expect(mocks.mutate).toHaveBeenCalled())

    const sent = mocks.mutate.mock.calls[0][0] as {
      steps: { autoApproveTools?: string[] }[]
    }
    expect(sent.steps[0].autoApproveTools).toEqual([])
  })

  it("offers nothing to consent to when no tool needs approval", () => {
    const plain = gatedProposal()
    plain.spec.steps[0].autoApproveTools = []
    render(
      withQuery(() => (
        <RecipeApprovalCard proposal={plain} idempotencyKey="c1" />
      ))
    )
    expect(
      screen.queryByRole("checkbox", { name: /without asking/i })
    ).toBeNull()
  })

  // The incident in one sentence: a scheduled workflow whose steps need approval
  // pauses every run and reports "completed" having done nothing. Say so first.
  it("warns that a scheduled workflow will pause when nothing is pre-authorized", () => {
    const plain = gatedProposal(cronSchedule)
    plain.spec.steps[0].autoApproveTools = []
    render(
      withQuery(() => (
        <RecipeApprovalCard proposal={plain} idempotencyKey="c1" />
      ))
    )
    expect(screen.getByText(/each run will pause/i)).toBeInTheDocument()
  })

  it("warns as soon as the user declines pre-authorization on a scheduled workflow", () => {
    render(
      withQuery(() => (
        <RecipeApprovalCard
          proposal={gatedProposal(cronSchedule)}
          idempotencyKey="c1"
        />
      ))
    )
    expect(screen.queryByText(/each run will pause/i)).toBeNull()
    fireEvent.click(screen.getByRole("checkbox", { name: /without asking/i }))
    flush()
    expect(screen.getByText(/each run will pause/i)).toBeInTheDocument()
  })

  // The follow-up demo card warned that each run would pause, over tools
  // (search_memories, save_artifact) that never need approval; its Run now
  // finished without one. The backend now names the tools that do pause.
  it("does not warn when the backend reports no tool that pauses", () => {
    const plain = {
      ...gatedProposal(cronSchedule),
      approvalTools: [] as string[],
    }
    plain.spec.steps[0].allowedTools = ["search_memories", "save_artifact"]
    plain.spec.steps[0].autoApproveTools = []
    render(
      withQuery(() => (
        <RecipeApprovalCard proposal={plain} idempotencyKey="c1" />
      ))
    )
    expect(screen.queryByText(/each run will pause/i)).toBeNull()
  })

  // Seen on production: the box "Let it run these without asking" was ticked
  // (for sending the email) and the note below still said "its steps need
  // your approval", because another tool pauses too. The note names it.
  it("names what still pauses when the ticked box does not cover it", () => {
    const partly = gatedProposal(cronSchedule)
    const covered = partly.spec.steps[0].autoApproveTools ?? []
    expect(covered.length).toBeGreaterThan(0)
    render(
      withQuery(() => (
        <RecipeApprovalCard
          proposal={{
            ...partly,
            approvalTools: [...covered, "github__list_pull_requests"],
          }}
          idempotencyKey="c1"
        />
      ))
    )
    expect(
      screen.getByRole("checkbox", { name: /without asking/i })
    ).toBeChecked()
    const note = screen.getByTestId("still-pauses")
    expect(note).toHaveTextContent(/each run will pause for your OK before it/i)
    expect(note).toHaveTextContent(/github/i)
    expect(screen.queryByText(/its steps need your approval/i)).toBeNull()
  })

  it("warns only for a reported tool that is not pre-authorized", () => {
    const unapproved = {
      ...gatedProposal(cronSchedule),
      approvalTools: ["read_links"],
    }
    unapproved.spec.steps[0].autoApproveTools = []
    const view = render(
      withQuery(() => (
        <RecipeApprovalCard proposal={unapproved} idempotencyKey="c1" />
      ))
    )
    expect(screen.getByText(/each run will pause/i)).toBeInTheDocument()
    view.unmount()

    render(
      withQuery(() => (
        <RecipeApprovalCard
          proposal={{
            ...gatedProposal(cronSchedule),
            approvalTools: ["read_links"],
          }}
          idempotencyKey="c2"
        />
      ))
    )
    expect(screen.queryByText(/each run will pause/i)).toBeNull()
    fireEvent.click(screen.getByRole("checkbox", { name: /without asking/i }))
    flush()
    expect(screen.getByText(/each run will pause/i)).toBeInTheDocument()
  })

  it("does not warn about pausing for a manual workflow, where the user is present", () => {
    const plain = gatedProposal()
    plain.spec.steps[0].autoApproveTools = []
    render(
      withQuery(() => (
        <RecipeApprovalCard proposal={plain} idempotencyKey="c1" />
      ))
    )
    expect(screen.queryByText(/each run will pause/i)).toBeNull()
  })
})

// A script step cannot pause for approval, so declining the permission can
// leave it failing every run. The client cannot tell a gated tool from one that
// never needs approval (save_artifact), so it warns without blocking; the
// backend refuses the save when a gated tool truly needs consent.
describe("RecipeApprovalCard consent for script steps", () => {
  beforeEach(() => mocks.mutate.mockReset())

  const scriptProposal = (...names: string[]) => {
    const p = gatedProposal(cronSchedule)
    const base = p.spec.steps[0]
    p.spec.steps = names.map((name) => ({
      ...base,
      name,
      kind: "script" as unknown as "agentic",
    }))
    return p
  }

  it("warns, without blocking Create, when the permission a script may need is declined", async () => {
    render(
      withQuery(() => (
        <RecipeApprovalCard
          proposal={scriptProposal("Fetch daily pick")}
          idempotencyKey="c1"
        />
      ))
    )
    const apply = () => screen.getByRole("button", { name: /save workflow/i })
    expect(screen.queryByRole("status")).toBeNull()

    fireEvent.click(screen.getByRole("checkbox"))
    flush()
    await waitFor(() =>
      expect(screen.getByRole("status").textContent).toContain(
        "Fetch daily pick is a script step."
      )
    )
    expect((apply() as HTMLButtonElement).disabled).toBe(false)
  })

  it("names several script steps with plural grammar", async () => {
    render(
      withQuery(() => (
        <RecipeApprovalCard
          proposal={scriptProposal("Fetch", "Post")}
          idempotencyKey="c1"
        />
      ))
    )
    fireEvent.click(screen.getByRole("checkbox"))
    flush()
    await waitFor(() =>
      expect(screen.getByRole("status").textContent).toContain(
        "Fetch, Post are script steps."
      )
    )
  })

  it("does not warn for an agentic step, which can wait for approval", async () => {
    render(
      withQuery(() => (
        <RecipeApprovalCard
          proposal={gatedProposal(cronSchedule)}
          idempotencyKey="c1"
        />
      ))
    )
    fireEvent.click(screen.getByRole("checkbox"))
    flush()
    await waitFor(() =>
      expect(
        (
          screen.getByRole("button", {
            name: /save workflow/i,
          }) as HTMLButtonElement
        ).disabled
      ).toBe(false)
    )
    expect(screen.queryByRole("status")).toBeNull()
  })
})

describe("RecipeApprovalCard after Apply", () => {
  beforeEach(() => {
    mocks.mutate.mockReset()
    mocks.runNow.mockReset()
    mocks.openWorkflowTarget.mockReset()
    __resetSupersededProposals()
  })

  it("restores each overlapping run on the saved proposal", () => {
    const proposal = RecipeApprovalProposalSchema.parse({
      ...gatedProposal(),
      status: "applied",
      appliedRecipeId: "recipe-new",
      lastRunId: "latest",
      overlappingRunIds: '["earlier"]',
    })
    render(
      withQuery(() => (
        <RecipeApprovalCard proposal={proposal} idempotencyKey="tc-saved" />
      ))
    )
    const links = screen.getAllByRole("button", { name: "Open run" })
    expect(links).toHaveLength(2)
    fireEvent.click(links[0])
    expect(mocks.openWorkflowTarget).toHaveBeenCalledWith({
      recipeId: "recipe-new",
      runId: "earlier",
    })
    fireEvent.click(screen.getByRole("button", { name: "Open" }))
    expect(mocks.openWorkflowTarget).toHaveBeenLastCalledWith({
      recipeId: "recipe-new",
      runId: "latest",
    })
  })

  // "Workflow saved" used to be a dead end, then a snapshot of the proposal.
  // Once created the card IS the saved workflow: it leads with Open, and runs
  // in place with the run page one click away.
  it("becomes the saved workflow, leading with Open, and runs in place", async () => {
    const [lastRunId, setLastRunId] = createSignal<string>()
    mocks.mutate.mockResolvedValue({ id: "recipe-new" })
    mocks.runNowAsync.mockResolvedValue({ id: "run-9" })
    render(
      withQuery(() => (
        <RecipeApprovalCard
          proposal={{ ...gatedProposal(), lastRunId: lastRunId() }}
          idempotencyKey="tc-next"
        />
      ))
    )
    fireEvent.click(screen.getByRole("button", { name: /Save workflow/ }))
    flush()
    await screen.findByText("Workflow saved")
    const actions = screen.getAllByRole("button").map((b) => b.textContent)
    expect(actions[0]).toMatch(/^Open/)
    expect(screen.queryByRole("button", { name: /Save workflow/ })).toBeNull()

    fireEvent.click(screen.getByRole("button", { name: /Run now/ }))
    flush()
    await vi.waitFor(() =>
      expect(mocks.runNowAsync).toHaveBeenCalledWith({
        id: "recipe-new",
        kgId: "",
        // The stored card learns the run, so a reload still opens it.
        savedCardToolCallId: "tc-next",
      })
    )
    // No navigation: the result shows on the card.
    expect(mocks.openWorkflowTarget).not.toHaveBeenCalled()
    await screen.findByText("Your brief is ready.")
    fireEvent.click(screen.getByRole("button", { name: /Open run/ }))
    flush()
    expect(mocks.openWorkflowTarget).toHaveBeenLastCalledWith({
      recipeId: "recipe-new",
      runId: "run-9",
    })

    fireEvent.click(screen.getByRole("button", { name: /^Open$/ }))
    flush()
    expect(mocks.openWorkflowTarget).toHaveBeenLastCalledWith({
      recipeId: "recipe-new",
      runId: "run-9",
    })

    setLastRunId("run-from-other-surface")
    flush()
    fireEvent.click(screen.getByRole("button", { name: /Open run/ }))
    expect(mocks.openWorkflowTarget).toHaveBeenLastCalledWith({
      recipeId: "recipe-new",
      runId: "run-from-other-surface",
    })
  })
})

// A choice asked in a plain box hides its choices, and text that is not one
// of them was dropped without a word. The card asks with the form field.
describe("RecipeApprovalCard typed inputs", () => {
  beforeEach(() => {
    mocks.mutate.mockReset()
    __resetSupersededProposals()
  })

  const withChoice = (def?: string) => {
    const base = gatedProposal()
    return {
      ...base,
      spec: {
        ...base.spec,
        inputSchema: [
          {
            name: "tone",
            label: "Tone",
            type: "string" as const,
            kind: "radio" as const,
            options: [{ value: "warm", label: "Warm" }, { value: "brief" }],
            required: true,
            description: "",
            ...(def ? { default: def } : {}),
          },
        ],
      },
    }
  }

  it("shows a required choice's options and saves the one picked", async () => {
    mocks.mutate.mockResolvedValue({ id: "r1" })
    render(
      withQuery(() => (
        <RecipeApprovalCard proposal={withChoice()} idempotencyKey="c1" />
      ))
    )
    const save = screen.getByRole("button", { name: /save workflow/i })
    expect(save).toBeDisabled()
    // The star is hidden from a screen reader: the group's name says it.
    expect(
      screen.getByRole("radiogroup", { name: /^Tone\s*\(required\)$/ })
    ).toBeTruthy()
    fireEvent.click(screen.getByRole("radio", { name: "Warm" }))
    flush()
    expect(save).not.toBeDisabled()
    fireEvent.click(save)
    flush()
    await waitFor(() => expect(mocks.mutate).toHaveBeenCalled())
    const sent = mocks.mutate.mock.calls[0][0] as {
      inputSchema: { name: string; default?: unknown }[]
    }
    expect(sent.inputSchema[0].default).toBe("warm")
  })

  it("starts a choice at the proposal's value", () => {
    render(
      withQuery(() => (
        <RecipeApprovalCard
          proposal={withChoice("brief")}
          idempotencyKey="c1"
        />
      ))
    )
    expect(screen.getByRole("radio", { name: "brief" })).toHaveAttribute(
      "aria-checked",
      "true"
    )
    expect(
      screen.getByRole("button", { name: /save workflow/i })
    ).not.toBeDisabled()
  })
})
