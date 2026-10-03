import { render, screen } from "@solidjs/testing-library"
import { describe, expect, it, vi } from "vitest"

const mocks = vi.hoisted(() => ({ repoUrl: "" }))
vi.mock("./useCodeTasks", () => ({
  useCodeTaskList: () => ({ jobs: () => [] }),
  useCodeTask: () => () => ({
    id: "url-task",
    status: "completed",
    repoUrl: mocks.repoUrl,
  }),
}))
vi.mock("@/hooks/useAuth", () => ({
  useAuth: () => ({ user: () => ({ uid: "url-owner" }) }),
}))
vi.mock("@/hooks/useActiveGraph", () => ({
  useActiveGraphState: () => () => ({ kgID: "" }),
  writableActiveGraphTarget: () => null,
}))
vi.mock("@/hooks/useAgentJobs", () => ({
  invalidateAgentJobScope: vi.fn(),
  useAgentJobActions: () => ({ cancelJob: vi.fn() }),
}))
vi.mock("@/hooks/useProjects", () => ({
  useProjects: () => ({ byId: () => new Map() }),
}))
vi.mock("./TaskRecoveryStatus", () => ({ TaskRecoveryStatus: () => null }))
import { V2CodeTaskBar } from "./V2CodeTaskBar"

describe("repository chip navigation", () => {
  it.each([
    "javascript:alert(1)",
    "data:text/html,unsafe",
    "http://example.com/repo",
  ])("leaves %s without a navigable href", (url) => {
    mocks.repoUrl = url
    render(() => <V2CodeTaskBar jobId="url-task" />)
    expect(
      screen.getByTestId("code-task-bar").querySelector("a")
    ).not.toHaveAttribute("href")
  })
  it("keeps HTTPS repositories navigable", () => {
    mocks.repoUrl = "https://github.com/omniaura/example"
    render(() => <V2CodeTaskBar jobId="url-task" />)
    expect(screen.getByRole("link")).toHaveAttribute("href", mocks.repoUrl)
  })
})
