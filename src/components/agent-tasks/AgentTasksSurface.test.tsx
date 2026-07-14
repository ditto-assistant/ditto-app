/// <reference lib="dom" />
import { render, screen } from "@solidjs/testing-library"
import { describe, expect, it, vi } from "vitest"

vi.mock("./AgentJobsList", () => ({
  AgentJobsList: () => <button type="button">New Task</button>,
}))

import { AgentTasksSurface } from "./AgentTasksSurface"

describe("Tasks surface copy and accessibility", () => {
  it("uses the current Tasks label in its landmark, heading, and action", () => {
    render(() => <AgentTasksSurface />)

    expect(screen.getByRole("region", { name: "Tasks" })).toBeInTheDocument()
    expect(screen.getByRole("heading", { name: "Tasks" })).toBeInTheDocument()
    expect(screen.getByRole("button", { name: "New Task" })).toBeInTheDocument()
    expect(screen.queryByText("Agent Tasks")).not.toBeInTheDocument()
  })
})
