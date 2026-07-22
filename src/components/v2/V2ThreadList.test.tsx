import { fireEvent, render, screen } from "@solidjs/testing-library"
import { describe, expect, it, vi } from "vitest"
import V2ThreadList from "./V2ThreadList"

const mocks = vi.hoisted(() => ({
  setActiveThreadId: vi.fn(),
  setMainSurface: vi.fn(),
}))

vi.mock("@/hooks/useThreads", () => ({
  useThreads: () => ({
    activeThreadId: () => null,
    isError: () => false,
    isPending: () => false,
    sessions: () => [
      {
        id: "chat-1",
        type: "chat",
        title: "Roadmap",
        status: "active",
        updatedAt: "2026-07-20T12:00:00Z",
      },
      {
        id: "source-1",
        type: "external",
        title: "Codex",
        status: "connected",
        updatedAt: "2026-07-20T12:00:00Z",
      },
    ],
    setActiveThreadId: mocks.setActiveThreadId,
  }),
}))

vi.mock("@/hooks/useHomeScreen", () => ({
  mainSurface: () => "new-chat",
  requestMainAgent: vi.fn(),
  setMainSurface: mocks.setMainSurface,
}))

describe("V2ThreadList", () => {
  it("owns chats without a second creation entry point", () => {
    render(() => <V2ThreadList />)

    expect(screen.getByText("Chats")).toBeInTheDocument()
    expect(screen.queryByLabelText("New agent")).not.toBeInTheDocument()
    expect(screen.queryByText("Agents")).not.toBeInTheDocument()
  })

  it("separates connected sources from chat conversations", () => {
    render(() => <V2ThreadList />)

    expect(
      screen.getByRole("region", { name: "Connected sources" })
    ).toBeInTheDocument()
    expect(screen.getByRole("button", { name: "Codex" })).toBeInTheDocument()
    expect(
      screen.getByRole("button", { name: /Roadmap.*Ditto conversation/ })
    ).toBeInTheDocument()

    fireEvent.click(screen.getByRole("button", { name: "Codex" }))
    expect(mocks.setMainSurface).toHaveBeenCalledWith("chat")
    expect(mocks.setActiveThreadId).toHaveBeenCalledWith("source-1")
  })
})
