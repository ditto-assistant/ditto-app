import { cleanup, render, screen } from "@solidjs/testing-library"
import { afterEach, describe, expect, it, vi } from "vitest"

const mocks = vi.hoisted(() => ({
  repoUrl: "",
  harness: "" as string | undefined,
  model: "" as string | undefined,
  unifiedSitePublishing: false,
  invalidateAgentJobScope: vi.fn(),
}))
vi.mock("./useCodeTasks", () => ({
  useCodeTaskList: () => ({ jobs: () => [] }),
  useCodeTask: () => () => ({
    id: "url-task",
    status: "completed",
    repoUrl: mocks.repoUrl,
    harness: mocks.harness || undefined,
    model: mocks.model || "",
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
  invalidateAgentJobScope: mocks.invalidateAgentJobScope,
  useAgentJobActions: () => ({ cancelJob: vi.fn() }),
}))
vi.mock("@/hooks/useProjects", () => ({
  useProjects: () => ({ byId: () => new Map() }),
}))
vi.mock("@/hooks/useFeatures", () => ({
  useFeature: () => () => mocks.unifiedSitePublishing,
}))
vi.mock("./TaskRecoveryStatus", () => ({ TaskRecoveryStatus: () => null }))
import { CodeTaskBar } from "./CodeTaskBar"

describe("repository chip navigation", () => {
  it.each([
    "javascript:alert(1)",
    "data:text/html,unsafe",
    "http://example.com/repo",
  ])("leaves %s without a navigable href", (url) => {
    mocks.repoUrl = url
    render(() => <CodeTaskBar jobId="url-task" />)
    expect(
      screen.getByTestId("code-task-bar").querySelector("a")
    ).not.toHaveAttribute("href")
  })
  it("keeps HTTPS repositories navigable", () => {
    mocks.repoUrl = "https://github.com/omniaura/example"
    mocks.harness = "codex"
    mocks.model = "openrouter::openai/gpt-5.5"
    render(() => <CodeTaskBar jobId="url-task" />)
    expect(screen.getByRole("link")).toHaveAttribute("href", mocks.repoUrl)
    expect(screen.getByTestId("code-task-runtime-meta")).toHaveTextContent(
      "Codex · gpt-5.5"
    )
  })
})

describe("task list refresh visibility", () => {
  afterEach(() => {
    vi.useRealTimers()
    cleanup()
    mocks.invalidateAgentJobScope.mockClear()
    Object.defineProperty(document, "visibilityState", {
      configurable: true,
      value: "visible",
    })
  })

  it("pauses 8s invalidation while hidden and refreshes when visible again", () => {
    vi.useFakeTimers()
    Object.defineProperty(document, "visibilityState", {
      configurable: true,
      value: "hidden",
    })
    render(() => <CodeTaskBar jobId="url-task" />)

    vi.advanceTimersByTime(32_000)
    expect(mocks.invalidateAgentJobScope).not.toHaveBeenCalled()

    Object.defineProperty(document, "visibilityState", {
      configurable: true,
      value: "visible",
    })
    document.dispatchEvent(new Event("visibilitychange"))
    expect(mocks.invalidateAgentJobScope).toHaveBeenCalledTimes(1)

    vi.advanceTimersByTime(8_000)
    expect(mocks.invalidateAgentJobScope).toHaveBeenCalledTimes(2)
  })
})
