/// <reference lib="dom" />
import { cleanup, render } from "@solidjs/testing-library"
import {
  focusManager,
  QueryClient,
  QueryClientProvider,
} from "@tanstack/solid-query"
import { afterEach, expect, it, vi } from "vitest"
import receipt from "../../sandbox/feedback/backend-integration.json"
import { FeedbackReportSchema } from "@/api/feedbackReports"
import {
  useFeedbackReport,
  useFeedbackReports,
  useFeedbackSummary,
} from "./useFeedbackReports"
import FeedbackTabContent from "@/components/modals/Settings/FeedbackTabContent"

const transport = vi.hoisted(() => ({ phase: 0, fail: false, reads: 0 }))
vi.mock("@solidjs/router", () => ({
  useSearchParams: () => [{}, vi.fn()],
}))
vi.mock("@/api/userContent", () => ({ uploadFile: vi.fn() }))
vi.mock("@/hooks/useAuth", () => ({
  useAuth: () => ({ user: () => ({ uid: "synthetic-user" }) }),
}))
vi.mock("@/lib/analytics", () => ({ track: vi.fn() }))
vi.mock("@/lib/toast", () => ({ toast: { success: vi.fn(), error: vi.fn() } }))
vi.mock("@/contexts/ComposeContext", () => ({ useComposeContext: () => ({}) }))
vi.mock("@/hooks/useThreads", () => ({ useThreads: () => ({}) }))
vi.mock("@/hooks/useHomeScreen", () => ({ requestNewChat: vi.fn() }))
vi.mock("@/components/chat-message/FeedbackReportDialog", () => ({
  FeedbackReportDialog: () => null,
  FeedbackStatusBadge: (props: { status: string }) => (
    <span>{props.status}</span>
  ),
  FeedbackEngineeringBadge: (props: { state?: string }) => (
    <span>{props.state}</span>
  ),
}))
vi.mock("@/lib/fetchDittoAPI", () => ({
  fetchDittoAPI: vi.fn(() => {
    throw new Error("Mutations refused in integration replay")
  }),
  fetchDittoAPIOrThrow: async (
    path: string,
    schema: { parse: (data: unknown) => unknown }
  ) => {
    transport.reads++
    if (transport.fail) throw new Error("Synthetic read outage")
    const phase = receipt.phases[transport.phase]!
    if (path === "/api/v4/users/synthetic-user/feedback-summary")
      return schema.parse({ total: phase.user.length, counts: phase.counts })
    if (path === "/api/v4/users/synthetic-user/feedback-reports/report-12")
      return schema.parse(phase.user[0])
    if (path === "/api/v4/users/synthetic-user/feedback-reports?limit=100")
      return schema.parse(phase.user)
    throw new Error("Unexpected replay read: " + path)
  },
}))

afterEach(() => {
  cleanup()
  vi.useRealTimers()
  focusManager.setFocused(undefined)
  transport.phase = 0
  transport.fail = false
  transport.reads = 0
})

function mount() {
  const client = new QueryClient({
    defaultOptions: { queries: { retry: false } },
  })
  const Page = () => {
    const list = useFeedbackReports()
    const detail = useFeedbackReport(() => "report-12")
    const summary = useFeedbackSummary()
    return (
      <>
        <input aria-label="Local draft" value="unsent draft" />
        <span>
          {list.isSuccess ? list.data?.[0]?.status : ""}/
          {detail.isSuccess ? detail.data?.engineering?.state : ""}/
          {summary.isSuccess ? (summary.data?.counts.resolved ?? 0) : 0}
        </span>
      </>
    )
  }
  return {
    ...render(() => (
      <QueryClientProvider client={client}>
        <Page />
      </QueryClientProvider>
    )),
    client,
  }
}

it("replays actual backend SQL projections through real API schemas and mounted refresh queries", async () => {
  vi.useFakeTimers()
  focusManager.setFocused(true)
  const view = mount()
  await vi.advanceTimersByTimeAsync(10)
  const draft = view.getByLabelText("Local draft")
  for (let n = 1; n < receipt.phases.length; n++) {
    // Model a change immediately after the backend sweep: wait the configured
    // hourly daytime backend period, then require client visibility within a minute.
    await vi.advanceTimersByTimeAsync(3_600_000)
    transport.phase = n
    await vi.advanceTimersByTimeAsync(60_010)
    const phase = receipt.phases[n]!
    expect(view.container.textContent, phase.name).toBe(
      `${phase.user[0]!.status}/${phase.user[0]!.engineering!.state}/${"resolved" in phase.counts ? phase.counts.resolved : 0}`
    )
    expect(view.getByLabelText("Local draft")).toBe(draft)
    expect((draft as HTMLInputElement).value).toBe("unsent draft")
  }
})

it("keeps cached data on failure, retries on a later poll and refreshes on return", async () => {
  vi.useFakeTimers()
  focusManager.setFocused(true)
  const view = mount()
  await vi.advanceTimersByTimeAsync(10)
  transport.phase = receipt.phases.findIndex((p) => p.name === "available")
  transport.fail = true
  await vi.advanceTimersByTimeAsync(60_010)
  expect(
    view.client.getQueryData(["feedback-report", "report-12", "synthetic-user"])
  ).toMatchObject({ status: "planned" })
  transport.fail = false
  await vi.advanceTimersByTimeAsync(60_010)
  expect(view.container.textContent).toBe("resolved/shipped/2")
  focusManager.setFocused(false)
  const reads = transport.reads
  transport.phase = receipt.phases.findIndex((p) => p.name === "rollback")
  await vi.advanceTimersByTimeAsync(900_000)
  expect(transport.reads).toBe(reads)
  focusManager.setFocused(true)
  await vi.advanceTimersByTimeAsync(10)
  expect(view.container.textContent).toBe("in_progress/in_progress/0")
})

it("keeps private issue context outside the consumer API contract", () => {
  for (const phase of receipt.phases) {
    expect(phase.user.every((report) => !("issueLinks" in report))).toBe(true)
    const parsed = FeedbackReportSchema.parse(phase.staff[0])
    expect("issueLinks" in parsed).toBe(false)
  }
})

it("keeps the actual feedback screen and settled rows visible after a background failure", async () => {
  vi.useFakeTimers()
  focusManager.setFocused(true)
  const client = new QueryClient({
    defaultOptions: { queries: { retry: false } },
  })
  const view = render(() => (
    <QueryClientProvider client={client}>
      <input aria-label="Unsent local note" value="retained note" />
      <FeedbackTabContent />
    </QueryClientProvider>
  ))
  await vi.advanceTimersByTimeAsync(10)
  expect(view.getAllByText("Synthetic shared report")).toHaveLength(2)
  const row = view.getAllByText("Synthetic shared report")[0]!
  const note = view.getByLabelText("Unsent local note")
  transport.fail = true
  await vi.advanceTimersByTimeAsync(60_010)
  expect(view.getAllByText("Synthetic shared report")).toHaveLength(2)
  expect(view.getAllByText("Synthetic shared report")[0]).toBe(row)
  expect(view.getByLabelText("Unsent local note")).toBe(note)
  transport.fail = false
  transport.phase = receipt.phases.findIndex((p) => p.name === "available")
  await vi.advanceTimersByTimeAsync(60_010)
  expect(view.getAllByText("resolved")).toHaveLength(2)
})
