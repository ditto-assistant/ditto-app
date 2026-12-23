import {
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
} from "@solidjs/testing-library"
import { QueryClient, QueryClientProvider } from "@tanstack/solid-query"
import { flush, Loading } from "solid-js"
import type { JSX } from "@solidjs/web"
import { afterEach, describe, expect, it, vi } from "vitest"
import { RecipeRunSchema } from "@/api/recipes"
import { workflowQuestionFor } from "@/lib/workflowQuestion"
import { WorkflowQuestionCard } from "./WorkflowQuestionCard"

const api = vi.hoisted(() => ({ get: vi.fn() }))
vi.mock("@/hooks/useAuth", () => ({
  useAuth: () => ({ user: () => ({ uid: "me" }) }),
}))
vi.mock("@/lib/fetchDittoAPI", () => ({ fetchDittoAPIOrThrow: api.get }))
vi.mock("@/components/MarkdownRenderer", () => ({
  default: (props: { children: string }) => <div>{props.children}</div>,
}))
vi.mock("@/i18n", () => ({
  msg: (text: string) => text,
  useT: () => (text: string) => text,
  T: (props: { children: JSX.Element }) => props.children,
  Var: (props: { children: JSX.Element }) => props.children,
}))

const delivery = {
  recipeId: "plan",
  runId: "today",
  stepRunId: "confirm",
  sessionId: "planning",
  userId: "me",
  kgId: "",
  trigger: "scheduled",
}
const pair = {
  source: "notification",
  messageOrigin: "system_notification",
  metadata: { workflowQuestion: delivery },
}
const scope = { actorUID: "me", sessionId: "planning", kgID: "" }
const timestamp = new Date("2026-12-10T13:00:00Z")
const ask = {
  id: "confirm",
  recipeRunId: "today",
  createdAt: timestamp.toISOString(),
  position: 1,
  name: "Confirm plan",
  kind: "ask",
  status: "awaiting_input",
  input: {
    prompt: "Ready to go?",
    show: "Finish the budget draft",
    questions: [{ name: "keep", type: "boolean", label: "Keep this plan?" }],
  },
}
const detail = (over: Record<string, unknown> = {}) =>
  RecipeRunSchema.parse({
    id: "today",
    recipeId: "plan",
    userId: "me",
    kgId: "",
    trigger: "scheduled",
    createdAt: timestamp.toISOString(),
    status: "awaiting_input",
    stepRuns: [ask],
    ...over,
  })
const key = ["recipe-run", "today", "me"]
afterEach(() => {
  cleanup()
  api.get.mockReset()
})

describe("a scheduled question in its authoring conversation", () => {
  it("requires a server notification, owner, resolved Space and exact conversation", () => {
    expect(workflowQuestionFor(pair, scope)).toEqual(delivery)
    for (const replacement of [
      { actorUID: "other" },
      { sessionId: "main" },
      { sessionId: undefined },
      { kgID: undefined },
      { kgID: "project" },
    ])
      expect(
        workflowQuestionFor(pair, { ...scope, ...replacement })
      ).toBeUndefined()
    for (const replacement of [
      { authorUID: "other" },
      { messageOrigin: "mcp" },
      { source: "chat" },
      { metadata: {} },
      ...[
        { runId: "../other" },
        { stepRunId: "" },
        { kgId: undefined },
        { trigger: "chat" },
      ].map((patch) => ({
        metadata: { workflowQuestion: { ...delivery, ...patch } },
      })),
    ])
      expect(
        workflowQuestionFor({ ...pair, ...replacement }, scope)
      ).toBeUndefined()
  })

  it("keeps the draft on refresh and shows the saved answer after another surface answers", async () => {
    const client = new QueryClient()
    let run = detail()
    api.get.mockImplementation(async (url: string) =>
      url.endsWith("/recipes/plan")
        ? { id: "plan", userId: "me", kgId: "", name: "Morning plan" }
        : run
    )
    const view = () => (
      <QueryClientProvider client={client}>
        <Loading fallback={null}>
          <WorkflowQuestionCard delivery={delivery} timestamp={timestamp} />
        </Loading>
      </QueryClientProvider>
    )
    const first = render(view)
    expect(await screen.findByText("Morning plan")).toBeVisible()
    expect(await screen.findByText("Finish the budget draft")).toBeVisible()
    client.setQueryData(
      ["recipe", "plan", "me"],
      { id: "plan", userId: "me", kgId: "", name: "Revised morning plan" },
      { updatedAt: Date.now() + 1 }
    )
    expect(await screen.findByText("Revised morning plan")).toBeVisible()
    const yes = screen.getByRole("radio", { name: "Yes" })
    fireEvent.click(yes)
    flush()
    run = detail({ currentStep: 1 })
    await client.invalidateQueries({ queryKey: key })
    flush()
    expect(screen.getByRole("radio", { name: "Yes" })).toBe(yes)
    expect(yes).toHaveAttribute("aria-checked", "true")
    // The worker has not resumed yet, but the accepted answer is durable.
    const answered = { ...ask, output: { keep: false } }
    run = detail({ stepRuns: [answered] })
    await client.invalidateQueries({ queryKey: key })
    expect(await screen.findByText("Answer received")).toBeVisible()
    expect(screen.getByText("Resuming…")).toBeVisible()
    expect(screen.queryByRole("button", { name: "Send answer" })).toBeNull()
    expect(screen.getByText("No")).toBeVisible()

    first.unmount()
    run = detail({
      status: "completed",
      stepRuns: [{ ...answered, status: "completed" }],
    })
    client.clear()
    render(view)
    expect(await screen.findByText("Done")).toBeVisible()
    expect(screen.getByText("No")).toBeVisible()
    expect(screen.queryByRole("button", { name: "Send answer" })).toBeNull()
  })

  it("keeps a later question off the old card and rejects another Space's result", async () => {
    const client = new QueryClient()
    const run = detail({
      stepRuns: [
        { ...ask, status: "completed", output: { keep: true } },
        {
          ...ask,
          position: 2,
          id: "changes",
          input: { prompt: "Any changes?", questions: [{ name: "note" }] },
        },
      ],
    })
    api.get.mockImplementation(async (url: string) =>
      url.endsWith("/recipes/plan")
        ? { id: "plan", userId: "me", kgId: "", name: "Morning plan" }
        : run
    )
    render(() => (
      <QueryClientProvider client={client}>
        <Loading fallback={null}>
          <WorkflowQuestionCard delivery={delivery} timestamp={timestamp} />
          <WorkflowQuestionCard
            delivery={{ ...delivery, stepRunId: "changes" }}
            timestamp={timestamp}
          />
        </Loading>
      </QueryClientProvider>
    ))
    expect(await screen.findByText("Any changes?")).toBeVisible()
    expect(screen.getAllByRole("button", { name: "Send answer" })).toHaveLength(
      1
    )
    expect(screen.getByText("Yes")).toBeVisible()
    expect(screen.getAllByRole("button", { name: "Open run" })).toHaveLength(1)
    expect(
      screen
        .getByText("Yes")
        .closest("[data-workflow-run-id]")
        ?.querySelector("[hidden].flex")
    ).toBeNull()
    client.setQueryData(key, { ...run, kgId: "other" })
    await waitFor(() => expect(screen.queryByText("Any changes?")).toBeNull())
    expect(screen.queryByText("Yes")).toBeNull()
    expect(screen.queryByRole("button", { name: "Send answer" })).toBeNull()
  })
})
