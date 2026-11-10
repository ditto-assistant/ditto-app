import { describe, expect, it } from "vitest"
import { homeDataVisualForPanel, homeEventSourceId } from "./homeDataAdapter"
import type { HomeDataset } from "@/lib/homeDataRequests"
import type { HomePanel } from "@/lib/homePanels"

const calendar: HomeDataset = {
  id: "dataset:calendar",
  requestId: "calendar",
  kind: "calendar",
  status: "ready",
  scope: "personal_account",
  scopeKey: "synthetic",
  fetchedAt: "2026-11-05T12:00:00Z",
  from: "2026-11-05T00:00:00Z",
  to: "2026-12-05T00:00:00Z",
  timezone: "America/Toronto",
  accountId: "owned",
  calendarId: "primary",
  accountLabel: "Personal",
  calendarLabel: "Sample calendar",
  complete: true,
  truncated: false,
  request: {
    id: "calendar",
    kind: "calendar",
    from: "2026-11-05T00:00:00Z",
    to: "2026-12-05T00:00:00Z",
    timezone: "America/Toronto",
  },
  events: [
    {
      id: "sample",
      title: "Sample workshop",
      startAt: "2026-11-09",
      endAt: "2026-11-10",
      allDay: true,
      status: "confirmed",
    },
  ],
}
const panel: HomePanel = {
  id: "p",
  title: "Calendar",
  layout: "calendar",
  sourceIds: [calendar.id],
}
describe("Home data presentation provenance", () => {
  it("preserves source all-day dates and exclusive ends without conversion", () => {
    const visual = homeDataVisualForPanel(panel, [calendar])
    expect(visual?.kind).toBe("calendar")
    if (!visual || !("events" in visual)) throw new Error("Missing calendar")
    expect(visual.events[0]).toMatchObject({
      startAt: "2026-11-09",
      endAt: "2026-11-10",
      allDay: true,
      sourceIds: [homeEventSourceId(calendar.id, "sample")],
    })
  })
  it("does not substitute unrelated data or turn unavailable into an empty calendar", () => {
    expect(
      homeDataVisualForPanel({ ...panel, sourceIds: ["unknown"] }, [calendar])
    ).toBeNull()
    expect(
      homeDataVisualForPanel({ ...panel, layout: "line" }, [calendar])
    ).toBeNull()
    const unavailable: HomeDataset = {
      id: calendar.id,
      requestId: "calendar",
      kind: "calendar",
      status: "unavailable",
      reason: "not_connected",
      message: "Connect calendar",
      scopeKey: calendar.scopeKey,
      request: calendar.request,
      fetchedAt: calendar.fetchedAt,
      from: calendar.from,
      to: calendar.to,
      timezone: calendar.timezone,
    }
    expect(homeDataVisualForPanel(panel, [unavailable])).toBeNull()
  })
})

it("labels the searched local day, query and human calendar without internal connection IDs", () => {
  const visual = homeDataVisualForPanel(panel, [
    {
      ...calendar,
      from: "2026-11-07T05:00:00Z",
      to: "2026-11-08T05:00:00Z",
      accountLabel: "owned",
      request: { ...calendar.request, kind: "calendar", q: "laser" },
    },
  ])
  expect(visual?.basisLabel).toContain("Searched Nov 7, 2026 for “laser”")
  expect(visual?.basisLabel).not.toContain("Nov 8")
  expect(visual?.basisLabel).not.toContain("owned")
})
