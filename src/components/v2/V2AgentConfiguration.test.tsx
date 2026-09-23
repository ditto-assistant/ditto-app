import { cleanup, fireEvent, render, screen } from "@solidjs/testing-library"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import { ChatAgentSchema } from "@/api/chatAgents"
import V2AgentConfiguration from "./V2AgentConfiguration"

const mocks = vi.hoisted(() => ({
  pending: false,
  error: false,
  reads: 0,
  metadata: {} as Record<string, unknown>,
  contextEnabled: undefined as (() => boolean) | undefined,
  retry: vi.fn(),
}))
vi.mock("@/hooks/useActiveGraph", () => ({
  useActiveGraphKgID: () => () => "graph-a",
}))
vi.mock("@/hooks/useAuth", () => ({
  useAuth: () => ({ user: () => ({ uid: "me" }) }),
}))
vi.mock("@/lib/useDittoQuery", () => ({
  useDittoQuery: (options: {
    queryKey: () => string[]
    enabled: () => boolean
  }) => {
    if (options.queryKey()[0] === "agent-detail-context") {
      mocks.contextEnabled = options.enabled
      return {
        isPending: false,
        isError: false,
        data: {
          thought_trains: [
            {
              id: 7,
              items: [
                { id: 1, item_type: "subject", label: "Pricing research" },
                {
                  id: 2,
                  item_type: "note",
                  label: "Instructions",
                  content: "Cite primary evidence.",
                },
              ],
            },
          ],
        },
      }
    }
    return {
      isPending: mocks.pending,
      isError: mocks.error,
      get data() {
        mocks.reads++
        if (mocks.pending) throw new Error("pending read")
        return mocks.error ? undefined : { metadata: mocks.metadata }
      },
      refetch: mocks.retry,
    }
  },
}))
const agent = ChatAgentSchema.parse({
  id: "research",
  kind: "chat",
  name: "Research",
})
beforeEach(() => {
  mocks.pending = false
  mocks.error = false
  mocks.reads = 0
  mocks.metadata = {}
  mocks.retry.mockReset()
})
afterEach(cleanup)
describe("actual agent configuration", () => {
  it("shows saved purpose, context, instructions and allowlisted tools", () => {
    mocks.metadata = {
      description: "Compare vendors",
      thought_train_id: 7,
      allowed_tools: ["search_memory"],
    }
    render(() => <V2AgentConfiguration agent={agent} onEdit={() => {}} />)
    expect(screen.getByText("Compare vendors")).toBeVisible()
    expect(screen.getByText("Pricing research")).toBeVisible()
    expect(screen.getByText("search memory")).toBeVisible()
    expect(screen.getByText("Cite primary evidence.")).toBeInTheDocument()
    expect(mocks.contextEnabled?.()).toBe(true)
    expect(screen.queryByText("Only you")).toBeNull()
  })
  it("does not fetch or present another member's private context", () => {
    mocks.metadata = {
      thought_train_id: 7,
      thought_train_owner_uid: "someone-else",
    }
    render(() => <V2AgentConfiguration agent={agent} onEdit={() => {}} />)
    expect(mocks.contextEnabled?.()).toBe(false)
    expect(
      screen.getByText("Shared context is managed by its owner.")
    ).toBeVisible()
    expect(screen.queryByText("Pricing research")).toBeNull()
  })
  it("guards idle-pending data reads without suspending the surrounding interface", () => {
    mocks.pending = true
    render(() => <V2AgentConfiguration agent={agent} onEdit={() => {}} />)
    expect(screen.getByRole("status")).toHaveTextContent(
      "Loading configuration"
    )
    expect(mocks.reads).toBe(0)
  })
  it("provides an honest retry on configuration errors", () => {
    mocks.error = true
    render(() => <V2AgentConfiguration agent={agent} onEdit={() => {}} />)
    fireEvent.click(screen.getByRole("button", { name: "Retry configuration" }))
    expect(mocks.retry).toHaveBeenCalledOnce()
    expect(screen.queryByText("Knowledge")).toBeNull()
  })
})
