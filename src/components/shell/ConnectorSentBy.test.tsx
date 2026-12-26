import { fireEvent, render, screen } from "@solidjs/testing-library"
import { beforeEach, describe, expect, it, vi } from "vitest"
import type { ConnectorSendOrigin } from "@/api/connectorSendOrigins"
import ConnectorSentBy from "./ConnectorSentBy"

const mocks = vi.hoisted(() => ({
  openThread: vi.fn(),
  openMainAgent: vi.fn(),
}))
vi.mock("@/hooks/useThreads", () => ({ useOptionalThreads: () => ({}) }))
vi.mock("@/hooks/useActiveGraph", () => ({
  useActiveGraphKgID: () => () => "",
}))
vi.mock("@/hooks/useSurfaceCoordinator", () => ({
  useSurfaceCoordinator: () => mocks,
}))

const origin = (over: Partial<ConnectorSendOrigin>): ConnectorSendOrigin => ({
  kind: "agent",
  name: "Scout",
  agentId: "a",
  threadId: "t-1",
  kgId: "",
  authorization: "approved",
  ...over,
})

describe("ConnectorSentBy", () => {
  beforeEach(() => vi.clearAllMocks())

  it.each([
    [{}, "Sent by Scout · Approved"],
    [{ authorization: "always_allowed" }, "Sent by Scout · Always allowed"],
    [{ authorization: "not_held" }, "Sent by Scout · Sent without asking"],
    [{ name: "", threadId: "main" }, "Sent by Ditto · Approved"],
    [{ name: "", agentId: "" }, "Sent by an agent · Approved"],
    [{ kind: "workflow", name: "" }, "Sent by a workflow · Approved"],
    [{ kind: "endpoint", name: "Laptop CLI" }, "Sent by Laptop CLI · Approved"],
    [{ authorization: "something_new" }, "Sent by Scout"],
  ] as [Partial<ConnectorSendOrigin>, string][])(
    "%o reads %s",
    (over, text) => {
      render(() => <ConnectorSentBy origin={origin(over)} />)
      expect(screen.getByTestId("connector-sent-by")).toHaveTextContent(text)
    }
  )

  it("opens the chat that sent it", () => {
    render(() => <ConnectorSentBy origin={origin({})} />)
    fireEvent.click(screen.getByRole("button"))
    expect(mocks.openThread).toHaveBeenCalledWith("t-1")
  })

  it("opens Main through its own route", () => {
    render(() => <ConnectorSentBy origin={origin({ threadId: "main" })} />)
    fireEvent.click(screen.getByRole("button"))
    expect(mocks.openMainAgent).toHaveBeenCalled()
  })

  it.each([
    ["a deleted agent", { agentId: "" }],
    ["a chat in another Space", { kgId: "app_x_y" }],
    ["a workflow", { kind: "workflow", agentId: "", threadId: "" }],
  ] as [string, Partial<ConnectorSendOrigin>][])(
    "is plain text for %s",
    (_, over) => {
      render(() => <ConnectorSentBy origin={origin(over)} />)
      expect(screen.queryByRole("button")).toBeNull()
    }
  )
})
