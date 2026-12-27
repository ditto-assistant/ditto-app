import { cleanup, fireEvent, render, screen } from "@solidjs/testing-library"
import { afterEach, expect, it, vi } from "vitest"
import { type InsightReport, InsightReportSchema } from "@/api/insights"
import MemoryInsightsView from "./MemoryInsightsView"

const ready = InsightReportSchema.parse({
  id: "ready",
  kind: "periodic",
  title: "Ready report",
  summary: "Ready summary",
})
let reports: InsightReport[]

vi.mock("@/hooks/useInsightReport", () => ({
  useInsightReport: () => ({
    report: () => reports[0],
    isLoading: () => false,
  }),
}))
vi.mock("@/hooks/useInsightHistory", () => ({
  useInsightHistory: () => ({
    reports: () => reports,
    isError: () => false,
    isLoading: () => false,
    hasNextPage: () => false,
  }),
}))
vi.mock("@/hooks/useInsightRateLimit", () => ({
  useInsightRateLimit: () => ({}),
}))
vi.mock("@/hooks/useAccessibleKnowledgeGraphs", () => ({
  useSelectedKgWritable: () => () => false,
}))
vi.mock("@/hooks/useHomeScreen", () => ({}))
vi.mock("./InsightScopeControls", () => ({ default: () => null }))
vi.mock("@/components/InsightReport", () => ({
  default: (props: { report: InsightReport }) => <p>{props.report.summary}</p>,
}))

afterEach(cleanup)

it.each(["pending", "failed"])(
  "can return from a %s report to a ready one",
  async (status) => {
    reports = [
      ready,
      InsightReportSchema.parse({
        id: "older",
        kind: "periodic",
        title: "Older report",
        status,
      }),
    ]
    render(() => <MemoryInsightsView />)
    await fireEvent.click(screen.getByRole("button", { name: /Older report/ }))
    expect(screen.queryByText("Ready summary")).toBeNull()
    expect(
      screen.getByRole("button", { name: /Older report/ })
    ).toHaveAttribute("aria-current", "true")
    await fireEvent.click(screen.getByRole("button", { name: /Ready report/ }))
    expect(screen.getByText("Ready summary")).toBeVisible()
  }
)

it("can read older reports when the latest build failed", async () => {
  reports = [
    InsightReportSchema.parse({
      id: "latest",
      kind: "periodic",
      title: "Latest report",
      status: "failed",
    }),
    ready,
  ]
  render(() => <MemoryInsightsView />)
  expect(screen.getByText("Couldn't build this report")).toBeVisible()
  await fireEvent.click(screen.getByRole("button", { name: /Ready report/ }))
  expect(screen.getByText("Ready summary")).toBeVisible()
})
