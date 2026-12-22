/// <reference lib="dom" />
import { cleanup, render, screen } from "@solidjs/testing-library"
import { afterEach, expect, it, vi } from "vitest"
import { AutomationRunDetail } from "./AutomationRunDetail"

vi.mock("@/hooks/useAutomations", () => ({
  useAutomationRunDetail: (id: () => string) => ({
    isSuccess: true,
    data: {
      run: {
        id: id(),
        trigger: id(),
        status: "completed",
        startedAt: "2026-12-22T08:00:00Z",
        output: "Garden count 23 as of December 21",
        inputTokens: 0,
        outputTokens: 0,
        costMillicents: 0,
        toolCalls: 0,
      },
      events: [],
      actions: [],
    },
  }),
  useResolveAutomationAction: () => ({}),
}))
vi.mock("@/components/MarkdownRenderer", () => ({
  default: (props: { children: string }) => <p>{props.children}</p>,
}))

afterEach(cleanup)
it.each(["scheduled", "manual"])(
  "shows the original %s observation",
  (trigger) => {
    render(() => <AutomationRunDetail runId={trigger} onBack={vi.fn()} />)
    expect(screen.getByText("Garden count 23 as of December 21")).toBeVisible()
    const notice = screen.queryByText(/Source freshness unverified/)
    if (trigger === "scheduled") expect(notice).toBeVisible()
    else expect(notice).toBeNull()
  }
)
