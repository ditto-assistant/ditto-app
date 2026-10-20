/// <reference lib="dom" />
import { cleanup, render } from "@solidjs/testing-library"
import {
  focusManager,
  QueryClient,
  QueryClientProvider,
} from "@tanstack/solid-query"
import { expect, it, vi } from "vitest"
import { writeFileSync } from "node:fs"
import {
  useFeedbackReport,
  useFeedbackReports,
  useFeedbackSummary,
} from "./useFeedbackReports"
const live = vi.hoisted(() => ({ reads: 0, status: "", badge: "" }))
vi.mock("@/api/userContent", () => ({ uploadFile: vi.fn() }))
vi.mock("@/hooks/useAuth", () => ({
  useAuth: () => ({ user: () => ({ uid: "synthetic-user" }) }),
}))
vi.mock("@/lib/analytics", () => ({ track: vi.fn() }))
vi.mock("sonner-solid", () => ({ toast: { success: vi.fn(), error: vi.fn() } }))
vi.mock("@/lib/fetchDittoAPI", () => ({
  fetchDittoAPI: () => {
    throw Error("Mutations refused")
  },
  fetchDittoAPIOrThrow: async (
    path: string,
    schema: { parse: (value: unknown) => unknown }
  ) => {
    const root = process.env.FEEDBACK_LIVE_URL!
    if (!/^http:\/\/127\.0\.0\.1:\d+$/.test(root))
      throw Error("Unexpected fixture")
    const response = await fetch(root + "/projection", {
      headers: { Authorization: "Bearer synthetic-review" },
    })
    if (!response.ok) throw Error("Fixture read failed")
    const reports = await response.json()
    live.reads++
    live.status = reports[0].status
    live.badge = reports[0].engineering.state
    if (path.endsWith("feedback-summary"))
      return schema.parse({ total: 1, counts: { [live.status]: 1 } })
    if (path.includes("feedback-reports?")) return schema.parse(reports)
    return schema.parse(reports[0])
  },
}))
it.skipIf(!process.env.FEEDBACK_LIVE_URL)(
  "uses real minute timers against retained SQL and River projections",
  async () => {
    const probe = await fetch(process.env.FEEDBACK_LIVE_URL + "/projection", {
      headers: { Authorization: "Bearer synthetic-review" },
    })
    expect(probe.status).toBe(200)
    focusManager.setFocused(true)
    const client = new QueryClient({
      defaultOptions: { queries: { retry: false } },
    })
    function Page() {
      const list = useFeedbackReports()
      const detail = useFeedbackReport(() => "live")
      const summary = useFeedbackSummary()
      return (
        <>
          <input aria-label="Draft" value="unsent fixture note" />
          <output>
            {list.isSuccess ? list.data?.[0]?.status : ""}/
            {detail.isSuccess ? detail.data?.engineering?.state : ""}/
            {summary.isSuccess ? summary.data?.total : 0}
          </output>
        </>
      )
    }
    const view = render(() => (
      <QueryClientProvider client={client}>
        <Page />
      </QueryClientProvider>
    ))
    const draft = view.getByLabelText("Draft")
    const samples = []
    const start = Date.now()
    try {
      for (let minute = 0; minute < 16; minute++) {
        const tickStart = Date.now()
        const before = live.reads
        await new Promise((r) => setTimeout(r, 60_500))
        expect(Date.now() - tickStart, "Continuous timer gap").toBeLessThan(
          75_000
        )
        expect(live.reads).toBeGreaterThan(before)
        expect(view.container.textContent).toBe(
          `${live.status}/${live.badge}/1`
        )
        expect(view.getByLabelText("Draft")).toBe(draft)
        expect((draft as HTMLInputElement).value).toBe("unsent fixture note")
        samples.push({
          minute: minute + 1,
          elapsedMs: Date.now() - start,
          reads: live.reads,
          status: live.status,
          badge: live.badge,
        })
        if (process.env.FEEDBACK_LIVE_UI_RECEIPT)
          writeFileSync(
            process.env.FEEDBACK_LIVE_UI_RECEIPT,
            JSON.stringify(samples, null, 2)
          )
      }
    expect(new Set(samples.map(s => s.status))).toEqual(new Set(["in_progress", "resolved", "planned"]))
    } finally {
      cleanup()
      client.clear()
      focusManager.setFocused(undefined)
    }
  },
  1_100_000
)
