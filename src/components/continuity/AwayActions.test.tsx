import { render, screen } from "@solidjs/testing-library"
import { QueryClient, QueryClientProvider } from "@tanstack/solid-query"
import { describe, expect, it, vi } from "vitest"
import AwayActions from "./AwayActions"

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

function mount(snapshot: {
  awaySince: string
  actions: { kind: "reply"; id: string; provider?: string }[]
  dismissed: boolean
}) {
  const client = new QueryClient()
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
})
