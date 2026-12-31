import { flush } from "solid-js"
/// <reference lib="dom" />
import { fireEvent, render, screen, waitFor } from "@solidjs/testing-library"
import { QueryClient, QueryClientProvider } from "@tanstack/solid-query"

import { beforeEach, describe, expect, it, vi } from "vitest"

const mocks = vi.hoisted(() => ({
  mutate: vi.fn(),
  runNow: vi.fn(),
  runNowAsync: vi.fn(),
  openWorkflowTarget: vi.fn(),
  hookOptions: {} as Record<string, unknown>,
  hold: vi.fn(),
}))

vi.mock("@/hooks/useAuth", () => ({
  useAuth: () => ({ user: () => ({ uid: "u1" }) }),
}))
vi.mock("@/hooks/useRecipes", () => ({
  useDeleteRecipe: () => ({ mutate: vi.fn(), isPending: false }),
  useAnswerRecipeRun: () => ({ isPending: false, mutate: vi.fn() }),
  useRecipe: () => ({
    isSuccess: false,
    isError: false,
    isFetching: false,
    error: null,
    data: undefined,
  }),
  useRecipesList: () => ({ isSuccess: true, data: undefined }),
  useCreateRecipe: (opts: unknown) => {
    mocks.hookOptions.createRecipe = opts
    return { isPending: false, mutate: mocks.mutate }
  },
  useUpdateRecipe: (opts: unknown) => {
    mocks.hookOptions.updateRecipe = opts
    return { isPending: false, mutate: vi.fn() }
  },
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
  useCreateAutomation: (opts: unknown) => {
    mocks.hookOptions.createAutomation = opts
    return { isPending: false, mutate: vi.fn() }
  },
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

const proposal = (extra: Record<string, unknown> = {}) => ({
  ...gatedProposal(),
  autoApprove: [
    { tool: "read_links", label: "reads the pages it finds", effect: "read" },
  ],
  ...extra,
})

describe("RecipeApprovalCard with the autoApprove contract", () => {
  beforeEach(() => {
    mocks.mutate.mockReset()
    mocks.hold.mockReset()
    mocks.hookOptions = {}
    __resetSupersededProposals()
  })

  it("names each auto-run tool once, in the backend's words, with no warning block", () => {
    const { container } = render(
      withQuery(() => (
        <RecipeApprovalCard proposal={proposal()} idempotencyKey="c1" />
      ))
    )
    expect(screen.getByText("reads the pages it finds")).toBeInTheDocument()
    expect(
      screen.getByRole("checkbox", { name: /without asking/i })
    ).toBeChecked()
    expect(container.querySelector("[data-implications]")).toBeNull()
    expect(screen.queryByText(/destructive/i)).toBeNull()
    // Reading pages is routine: no warning color on the consent.
    expect(
      container.querySelector("[data-auto-approve]")?.className
    ).not.toMatch(/amber/)
  })

  it("keeps the warning color when a tool reaches outward", () => {
    const { container } = render(
      withQuery(() => (
        <RecipeApprovalCard
          proposal={proposal({
            autoApprove: [
              { tool: "read_links", label: "reads web pages", effect: "read" },
              {
                tool: "slack__send_message",
                label: "posts to Slack",
                effect: "send",
              },
            ],
          })}
          idempotencyKey="c1"
        />
      ))
    )
    expect(container.querySelector("[data-auto-approve]")?.className).toMatch(
      /amber/
    )
  })

  it("shows the warning block only when a card still sends implications", () => {
    const { container } = render(
      withQuery(() => (
        <RecipeApprovalCard
          proposal={proposal({ implications: ["Sends email to your team."] })}
          idempotencyKey="c1"
        />
      ))
    )
    expect(container.querySelector("[data-implications]")).not.toBeNull()
    expect(screen.getByText("Sends email to your team.")).toBeInTheDocument()
  })

  it("names each private page and sends exactly those with the save", async () => {
    mocks.mutate.mockResolvedValue({ id: "r1" })
    const { container } = render(
      withQuery(() => (
        <RecipeApprovalCard
          proposal={proposal({
            pageLinks: [
              {
                title: "Launch plan",
                url: "https://share.example.com/s/ONE",
                fingerprint: "print-one",
              },
              {
                title: "",
                url: "https://share.example.com/s/TWO",
                fingerprint: "print-two",
              },
            ],
          })}
          idempotencyKey="c1"
        />
      ))
    )
    expect(screen.getByRole("link", { name: "Launch plan" })).toHaveAttribute(
      "href",
      "https://share.example.com/s/ONE"
    )
    expect(
      screen.getByRole("link", { name: "Someone else's page" })
    ).toBeInTheDocument()
    expect(container.querySelector("[data-page-links]")).not.toBeNull()
    fireEvent.click(screen.getByRole("button", { name: /Save workflow/ }))
    flush()
    await waitFor(() => expect(mocks.mutate).toHaveBeenCalled())
    expect(mocks.mutate.mock.calls[0][0]).toMatchObject({
      acceptedPageLinks: ["print-one", "print-two"],
    })
  })

  it("shows a page with an unsafe address as text, never as a link", () => {
    render(
      withQuery(() => (
        <RecipeApprovalCard
          proposal={proposal({
            pageLinks: [
              {
                title: "Odd page",
                url: "javascript:alert(1)",
                fingerprint: "print-odd",
              },
            ],
          })}
          idempotencyKey="c1"
        />
      ))
    )
    expect(screen.getByText("Odd page")).toBeInTheDocument()
    expect(screen.queryByRole("link", { name: "Odd page" })).toBeNull()
  })

  it("says nothing about pages when the workflow links to none", async () => {
    mocks.mutate.mockResolvedValue({ id: "r1" })
    const { container } = render(
      withQuery(() => (
        <RecipeApprovalCard proposal={proposal()} idempotencyKey="c1" />
      ))
    )
    expect(container.querySelector("[data-page-links]")).toBeNull()
    fireEvent.click(screen.getByRole("button", { name: /Save workflow/ }))
    flush()
    await waitFor(() => expect(mocks.mutate).toHaveBeenCalled())
    expect(mocks.mutate.mock.calls[0][0]).not.toHaveProperty(
      "acceptedPageLinks"
    )
  })

  it("creates quietly (the card itself becomes the workflow) and keeps the card in place", async () => {
    mocks.mutate.mockResolvedValue({ id: "r1" })
    const { container } = render(
      withQuery(() => (
        <RecipeApprovalCard proposal={proposal()} idempotencyKey="c1" />
      ))
    )
    expect(mocks.hookOptions.createRecipe).toMatchObject({ quietSuccess: true })
    expect(mocks.hookOptions.updateRecipe).toMatchObject({ quietSuccess: true })
    expect(mocks.hookOptions.createAutomation).toMatchObject({
      quietSuccess: true,
    })
    fireEvent.click(screen.getByRole("button", { name: /Save workflow/ }))
    flush()
    await waitFor(() => expect(mocks.mutate).toHaveBeenCalled())
    // Foundation B: the card stays in place through scroll anchoring of the
    // column-reverse feed, not a scripted hold; the card itself must survive.
    expect(
      container.querySelector("[data-recipe-proposal-card]")
    ).not.toBeNull()
  })
})
