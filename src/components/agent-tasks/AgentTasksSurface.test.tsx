/// <reference lib="dom" />
import { fireEvent, render, screen } from "@solidjs/testing-library"
import { beforeEach, describe, expect, it, vi } from "vitest"

const homeScreenMocks = vi.hoisted(() => ({
  returnSurface: "new-chat",
  returnFromAgentTasks: vi.fn(),
}))

vi.mock("@/hooks/useHomeScreen", () => ({
  agentTasksReturnSurface: () => homeScreenMocks.returnSurface,
  returnFromAgentTasks: homeScreenMocks.returnFromAgentTasks,
}))

vi.mock("./AgentJobsList", () => ({
  AgentJobsList: () => <button type="button">New Task</button>,
}))

import { AgentTasksSurface } from "./AgentTasksSurface"

describe("Tasks surface copy and accessibility", () => {
  beforeEach(() => {
    homeScreenMocks.returnSurface = "new-chat"
    homeScreenMocks.returnFromAgentTasks.mockReset()
  })

  it("uses the current Tasks label in its landmark, heading, and action", () => {
    render(() => <AgentTasksSurface />)

    expect(screen.getByRole("region", { name: "Tasks" })).toBeInTheDocument()
    expect(screen.getByRole("heading", { name: "Tasks" })).toBeInTheDocument()
    expect(screen.getByRole("button", { name: "New Task" })).toBeInTheDocument()
    expect(screen.queryByText("Agent Tasks")).not.toBeInTheDocument()
  })

  it("returns to folders when the Folders surface opened Tasks", async () => {
    homeScreenMocks.returnSurface = "files"
    render(() => <AgentTasksSurface />)

    const back = screen.getByRole("button", { name: "Back to folders" })
    await fireEvent.click(back)

    expect(homeScreenMocks.returnFromAgentTasks).toHaveBeenCalledOnce()
  })

  it("does not show a folders return action for other entry points", () => {
    render(() => <AgentTasksSurface />)

    expect(
      screen.queryByRole("button", { name: "Back to folders" })
    ).not.toBeInTheDocument()
  })
})
