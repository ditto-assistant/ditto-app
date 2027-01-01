/// <reference lib="dom" />
import { cleanup, render, screen } from "@solidjs/testing-library"
import { afterEach, expect, it, vi } from "vitest"
import { DittoHTTPError } from "@/types/errors"
import { AutomationRunDetail } from "./AutomationRunDetail"

vi.mock("@/hooks/usePlanCost")

vi.mock("@/hooks/useAutomations", () => ({
  useAutomationRunDetail: (id: () => string) => ({
    ...(id() === "missing"
      ? {
          isError: true,
          error: new DittoHTTPError(404, "automation not found"),
        }
      : {}),
    isSuccess: id() !== "missing",
    data:
      id() === "missing"
        ? undefined
        : {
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

it("says a missing run is gone, without a retry that can't help", () => {
  render(() => <AutomationRunDetail runId="missing" onBack={vi.fn()} />)
  expect(screen.getByRole("alert")).toHaveTextContent(
    "This run was deleted, or it isn't in this account."
  )
  expect(screen.queryByRole("button", { name: "Retry" })).toBeNull()
})
