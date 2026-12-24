import { flush } from "solid-js"
/// <reference lib="dom" />
import {
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
} from "@solidjs/testing-library"
import { QueryClient, QueryClientProvider } from "@tanstack/solid-query"

import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"

afterEach(cleanup)

const mocks = vi.hoisted(() => ({
  createRecipe: vi.fn(),
  createAutomation: vi.fn(),
  recordDecision: vi.fn(),
  recipes: undefined as Array<{ id: string; name: string }> | undefined,
  automations: undefined as
    | Array<{
        id: string
        enabled: boolean
        executionMode: string
        recipeId: string
        triggerType: string
        cronExpr: string
        timezone: string
      }>
    | undefined,
}))

vi.mock("@/hooks/useAuth", () => ({
  useAuth: () => ({ user: () => ({ uid: "u1" }) }),
}))

vi.mock("@/hooks/useRecipes", () => ({
  useRecipe: () => ({
    isSuccess: false,
    isError: false,
    isFetching: false,
    error: null,
    data: undefined,
  }),
  useRecipesList: () => ({
    isSuccess: true,
    get data() {
      return mocks.recipes && { recipes: mocks.recipes }
    },
  }),
  useCreateRecipe: () => ({
    isPending: false,
    mutate: mocks.createRecipe,
  }),
  useUpdateRecipe: () => ({ isPending: false, mutate: vi.fn() }),
  useDeleteRecipe: () => ({ mutate: vi.fn() }),
  useRunRecipeNow: () => ({ isPending: false, mutate: vi.fn() }),
  useRecipeByKey: () => ({ data: undefined, isPending: false }),
  useDecideWorkflowAuthoring: () => vi.fn(),
  useRecordChatCardDecision: () => mocks.recordDecision ?? vi.fn(),
}))

vi.mock("@/hooks/useAutomations", () => ({
  useAutomationsList: () => ({
    isSuccess: true,
    get data() {
      return mocks.automations && { automations: mocks.automations }
    },
  }),
  useSetAutomationEnabled: () => ({ isPending: false, mutate: vi.fn() }),
  useAutomationByKey: () => ({ data: undefined, isPending: false }),
  useCreateAutomation: () => ({
    isPending: false,
    mutate: mocks.createAutomation,
  }),
  useUpdateAutomation: () => ({ isPending: false, mutate: vi.fn() }),
  useDeleteAutomation: () => ({ isPending: false, mutate: vi.fn() }),
}))

vi.mock("@/components/workflows/ConnectAppButton", () => ({
  ConnectAppButton: (p: { requirement: { app: string } }) => (
    <button type="button">Open {p.requirement.app} connection</button>
  ),
}))

vi.mock("@/components/recipes/RecipeForm", () => ({
  RecipeForm: () => null,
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

// DITTO-1470: a proposal whose required inputs are blank showed only a grey
// Save. The card now says what is missing beside Save, takes the person to
// each field, and marks the fields for assistive technology.
const proposal = {
  kind: "recipe_proposal" as const,
  status: "awaiting_confirmation",
  spec: {
    name: "Daily data-exfiltration audit",
    description: "Audit yesterday's access logs and file a Jira issue",
    steps: [
      {
        name: "Audit",
        kind: "agentic" as const,
        goal: "Audit access logs",
        allowedTools: [],
        autoApproveTools: [],
        control: null,
        condition: null,
      },
    ],
    edges: [],
    inputSchema: [
      {
        name: "jira_project",
        label: "Jira project",
        type: "string" as const,
        required: true,
        description: "",
      },
      {
        name: "severity",
        label: "Severity",
        type: "string" as const,
        required: true,
        description: "",
        kind: "radio" as const,
        options: [
          { value: "high", label: "High" },
          { value: "low", label: "Low" },
        ],
      },
    ],
  },
  stepSummary: ["Audit access logs"],
}

const saveButton = () => screen.getByRole("button", { name: /save workflow/i })

describe("RecipeApprovalCard missing setup guidance", () => {
  beforeEach(() => {
    mocks.createRecipe.mockReset()
    mocks.createAutomation.mockReset()
    mocks.recordDecision.mockReset()
    __resetSupersededProposals()
  })

  it("names every missing required value beside a disabled Save", () => {
    render(
      withQuery(() => (
        <RecipeApprovalCard proposal={proposal} idempotencyKey="setup-1" />
      ))
    )

    expect(saveButton()).toBeDisabled()
    const describedBy = saveButton().getAttribute("aria-describedby")
    expect(describedBy).toBeTruthy()
    const help = document.getElementById(describedBy!)
    expect(help).not.toBeNull()
    expect(help).toHaveTextContent(/setup incomplete/i)
    expect(help).toHaveTextContent(/add jira project/i)
    expect(help).toHaveTextContent(/choose severity/i)

    const project = screen.getByRole("textbox", { name: /jira project/i })
    expect(project).toHaveAttribute("aria-invalid", "true")
    expect(project).toHaveAttribute("aria-required", "true")
    expect(
      screen.getByRole("radiogroup", { name: /severity/i })
    ).toHaveAttribute("aria-invalid", "true")
  })

  it("takes the person to the field each action names", () => {
    render(
      withQuery(() => (
        <RecipeApprovalCard proposal={proposal} idempotencyKey="setup-2" />
      ))
    )

    fireEvent.click(screen.getByRole("button", { name: /add jira project/i }))
    expect(document.activeElement).toBe(
      screen.getByRole("textbox", { name: /jira project/i })
    )

    fireEvent.click(screen.getByRole("button", { name: /choose severity/i }))
    const group = screen.getByRole("radiogroup", { name: /severity/i })
    expect(group.contains(document.activeElement)).toBe(true)
  })

  it("says Save is available once filled, then confirms the save", async () => {
    mocks.createRecipe.mockResolvedValue({ id: "recipe-1470" })
    render(
      withQuery(() => (
        <RecipeApprovalCard proposal={proposal} idempotencyKey="setup-3" />
      ))
    )

    fireEvent.input(screen.getByRole("textbox", { name: /jira project/i }), {
      target: { value: "DITTO" },
    })
    flush()
    // One value left: only it is still named.
    expect(
      screen.queryByRole("button", { name: /add jira project/i })
    ).not.toBeInTheDocument()
    expect(
      screen.getByRole("button", { name: /choose severity/i })
    ).toBeInTheDocument()
    expect(saveButton()).toBeDisabled()

    fireEvent.click(screen.getByRole("radio", { name: "High" }))
    flush()

    expect(saveButton()).toBeEnabled()
    expect(saveButton()).not.toHaveAttribute("aria-describedby")
    expect(screen.queryByText(/setup incomplete/i)).not.toBeInTheDocument()
    expect(screen.getByText(/setup complete/i)).toBeInTheDocument()
    expect(
      screen.getByRole("textbox", { name: /jira project/i })
    ).not.toHaveAttribute("aria-invalid")

    fireEvent.click(saveButton())
    flush()
    await waitFor(() => expect(mocks.createRecipe).toHaveBeenCalledTimes(1))
    expect(mocks.createRecipe.mock.calls[0][0].inputSchema).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ name: "jira_project", default: "DITTO" }),
        expect.objectContaining({ name: "severity", default: "high" }),
      ])
    )
    await waitFor(() =>
      expect(screen.getByText(/workflow saved/i)).toBeInTheDocument()
    )
  })

  it("names an app still to connect and takes the person to it", () => {
    render(
      withQuery(() => (
        <RecipeApprovalCard
          proposal={{ ...proposal, missing: [{ app: "Jira", tools: [] }] }}
          idempotencyKey="setup-5"
        />
      ))
    )
    const help = document.getElementById(
      saveButton().getAttribute("aria-describedby")!
    )
    expect(help).toHaveTextContent(/connect jira/i)
    fireEvent.click(screen.getByRole("button", { name: /^connect jira$/i }))
    expect(document.activeElement).toBe(
      screen.getByRole("button", { name: /open jira connection/i })
    )
  })

  it("shows no setup guidance on a card that needs nothing", () => {
    render(
      withQuery(() => (
        <RecipeApprovalCard
          proposal={{
            ...proposal,
            spec: { ...proposal.spec, inputSchema: [] },
          }}
          idempotencyKey="setup-4"
        />
      ))
    )
    expect(saveButton()).toBeEnabled()
    expect(screen.queryByText(/setup incomplete/i)).not.toBeInTheDocument()
    expect(screen.queryByText(/setup complete/i)).not.toBeInTheDocument()
  })
})
