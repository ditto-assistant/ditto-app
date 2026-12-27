import { render, screen } from "@solidjs/testing-library"
import { QueryClient, QueryClientProvider } from "@tanstack/solid-query"
import { describe, expect, it, vi } from "vitest"
import AwayActions, { digestSchema } from "./AwayActions"

const fetchDittoAPI = vi.hoisted(() => vi.fn())
vi.mock("@/lib/fetchDittoAPI", () => ({ fetchDittoAPI }))
const openWorkflowTarget = vi.hoisted(() => vi.fn())
vi.mock("@/components/workflows/workflowNavigation", () => ({
  openWorkflowTarget,
}))

vi.mock("@/hooks/useAuth", () => ({
  useAuth: () => ({ user: () => ({ uid: "u1" }) }),
}))
vi.mock("@/hooks/useSurfaceCoordinator", () => ({
  useSurfaceCoordinator: () => ({ openThread: vi.fn() }),
}))
vi.mock("@/hooks/useAgentTaskNavigation", () => ({
  requestAgentTask: vi.fn(),
}))
vi.mock("@/components/chat-message/feedCards", () => ({
  ToolApprovalCard: () => null,
}))

function mount(
  snapshot: {
    awaySince: string
    actions: { kind: "reply"; id: string; provider?: string }[]
    workflows?: {
      recipeId: string
      runId: string
      name: string
      headline: string
      runs: number
      failures?: number
      failing?: boolean
    }[]
    dismissed: boolean
  },
  client = new QueryClient()
) {
  return render(() => (
    <QueryClientProvider client={client}>
      <AwayActions
        snapshot={snapshot}
        owner="u1"
        pair="p1"
        onCollapse={() => {}}
      />
    </QueryClientProvider>
  ))
}

describe("AwayActions", () => {
  it("shows a small labeled toggle, not an empty card, when nothing needs you", () => {
    const { container, unmount } = mount({
      awaySince: "2026-12-22T12:00:00Z",
      actions: [],
      dismissed: false,
    })
    const toggle = screen.getByRole("button", { name: "Hide summary" })
    expect(toggle.querySelector("svg")).not.toBeNull()
    expect(screen.queryByRole("button", { name: "Dismiss" })).toBeNull()
    const section = container.querySelector("section")!
    expect(section.className).not.toContain("border")
    unmount()
  })

  it("offers Show summary once dismissed", () => {
    const { unmount } = mount({
      awaySince: "2026-12-22T12:00:00Z",
      actions: [{ kind: "reply", id: "t1", provider: "Telegram" }],
      dismissed: true,
    })
    expect(screen.getByRole("button", { name: "Show summary" })).toBeTruthy()
    unmount()
  })

  it("keeps the card when there are actions to page through", () => {
    const { container, unmount } = mount({
      awaySince: "2026-12-22T12:00:00Z",
      actions: [{ kind: "reply", id: "t1", provider: "Telegram" }],
      dismissed: false,
    })
    expect(container.querySelector("section")!.className).toContain("border")
    expect(screen.getByRole("button", { name: "Hide summary" })).toBeTruthy()
    unmount()
  })

  it("lists the workflows that ran and opens a run", () => {
    const { unmount } = mount({
      awaySince: "2026-12-22T12:00:00Z",
      actions: [],
      workflows: [
        {
          recipeId: "r1",
          runId: "run-1",
          name: "Inbox triage",
          headline: "Gmail needs reconnecting",
          runs: 3,
          failures: 3,
          failing: true,
        },
      ],
      dismissed: false,
    })
    expect(screen.getByText("Failed 3 times in a row")).toBeTruthy()
    screen.getByRole("button", { name: /Inbox triage/ }).click()
    expect(openWorkflowTarget).toHaveBeenCalledWith({
      recipeId: "r1",
      runId: "run-1",
    })
    unmount()
  })

  it("keeps the decisions when the workflow list is unreadable", () => {
    const parsed = digestSchema.parse({
      awaySince: "2026-12-22T12:00:00Z",
      actions: [{ kind: "reply", id: "t1" }],
      workflows: "soon",
    })
    expect(parsed.actions).toHaveLength(1)
    expect(parsed.workflows).toBeUndefined()
  })

  it("saves a choice on the cached turn without refreshing the chat", async () => {
    fetchDittoAPI.mockResolvedValue({ ok: { state: "saved" } })
    const key = ["conversations", "u1", "", "main"]
    const awayDigest = {
      awaySince: "2026-12-22T12:00:00Z",
      actions: [
        { kind: "reply" as const, id: "t1", provider: "Telegram" },
        { kind: "reply" as const, id: "t2", provider: "Telegram" },
      ],
      dismissed: false,
    }
    const client = new QueryClient()
    client.setQueryData(key, {
      pages: [
        {
          items: [
            {
              id: "p1",
              metadata: { other: 1, awayDigest: { ...awayDigest, later: 2 } },
            },
          ],
        },
      ],
      pageParams: [""],
    })
    const digest = () =>
      client.getQueryData<{ pages: { items: { metadata: unknown }[] }[] }>(key)
        ?.pages[0].items[0].metadata

    const { unmount } = mount(awayDigest, client)
    screen.getByRole("button", { name: "Skip" }).click()
    // Fields this build does not know about stay.
    await vi.waitFor(() =>
      expect(digest()).toEqual({
        other: 1,
        awayDigest: {
          ...awayDigest,
          later: 2,
          actions: [
            { ...awayDigest.actions[0], state: "skipped" },
            awayDigest.actions[1],
          ],
        },
      })
    )
    expect(client.getQueryState(key)?.isInvalidated).toBe(false)
    unmount()
  })
})
