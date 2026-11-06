import { createSignal, flush } from "solid-js"
import { cleanup, fireEvent, render, screen } from "@solidjs/testing-library"
import { afterEach, describe, expect, it, vi } from "vitest"
import {
  type HomeChartVisual,
  HomeDataGrid,
  HomeDataPanel,
  type HomeDataVisual,
  type HomeEventVisual,
} from "./HomeDataPanel"

afterEach(cleanup)
const source = "document:synthetic-measurements"
const chart: HomeChartVisual = {
  kind: "line",
  title: "Synthetic measurements",
  xLabel: "Day",
  yLabel: "Samples",
  series: [
    {
      id: "observed",
      label: "Observed",
      points: [
        { id: "one", x: 1, y: -4, sourceIds: [source] },
        { id: "two", x: 2, y: 0, sourceIds: [source] },
        { id: "three", x: 8, y: 12, sourceIds: [source] },
      ],
    },
  ],
}
const mount = (data: HomeDataVisual, open = vi.fn()) =>
  render(() => (
    <HomeDataPanel
      data={data}
      onOpenSource={open}
      locale="en-US"
      timeZone="America/Los_Angeles"
    />
  ))

describe("Home data panels", () => {
  it("keeps card order, node identity and focused controls when changing the calendar composition", () => {
    const [layouts, setLayouts] = createSignal<readonly string[]>([
      "stats",
      "calendar",
      "line",
    ])
    render(() => (
      <HomeDataGrid layouts={layouts()}>
        <article aria-label="First">
          <button type="button">Source A</button>
        </article>
        <article aria-label="Second">
          <button type="button">Source B</button>
        </article>
        <article aria-label="Third">
          <button type="button">Source C</button>
        </article>
      </HomeDataGrid>
    ))
    const articles = screen.getAllByRole("article")
    const button = screen.getByRole("button", { name: "Source B" })
    button.focus()
    setLayouts(["stats", "timeline", "line"])
    flush()
    expect(screen.getAllByRole("article")).toEqual(articles)
    expect(
      articles.map((article) => article.getAttribute("aria-label"))
    ).toEqual(["First", "Second", "Third"])
    expect(button).toHaveFocus()
  })

  it("shows two agenda events until expanded, preserves native sources and keeps the toggle focused", async () => {
    const open = vi.fn()
    const events = Array.from({ length: 4 }, (_, index) => ({
      id: `event-${index}`,
      title: `Appointment ${index + 1}`,
      startAt: `2026-11-0${index + 1}`,
      allDay: true,
      sourceIds: [`calendar:event-${index}`],
    }))
    mount({ kind: "calendar", title: "Synthetic agenda", events }, open)
    expect(screen.getAllByRole("listitem")).toHaveLength(2)
    expect(screen.queryByText("Appointment 3")).not.toBeInTheDocument()
    const firstSource = screen.getByRole("button", {
      name: "Open source 1 for Appointment 1",
    })
    const toggle = screen.getByRole("button", { name: "Show all 4 events" })
    expect(toggle).toHaveAttribute("aria-controls", screen.getByRole("list").id)
    expect(toggle).toHaveAttribute("aria-expanded", "false")
    toggle.focus()
    await fireEvent.click(toggle)
    expect(screen.getAllByRole("listitem")).toHaveLength(4)
    expect(screen.getByRole("button", { name: "Show less" })).toBe(toggle)
    expect(toggle).toHaveAttribute("aria-expanded", "true")
    expect(toggle).toHaveFocus()
    expect(
      screen.getByRole("button", { name: "Open source 1 for Appointment 1" })
    ).toBe(firstSource)
    await fireEvent.click(
      screen.getByRole("button", { name: "Open source 1 for Appointment 4" })
    )
    expect(open).toHaveBeenCalledWith("calendar:event-3")
    await fireEvent.click(toggle)
    expect(screen.getAllByRole("listitem")).toHaveLength(2)
    expect(events).toHaveLength(4)
    await fireEvent.click(toggle)
    await fireEvent.click(screen.getByRole("button", { name: "Next month" }))
    await fireEvent.click(
      screen.getByRole("button", { name: "Previous month" })
    )
    expect(screen.getAllByRole("listitem")).toHaveLength(2)
    expect(
      screen.getByRole("button", { name: "Show all 4 events" })
    ).toHaveAttribute("aria-expanded", "false")
  })

  it("keeps the timeline complete without the calendar agenda limit", () => {
    mount({
      kind: "timeline",
      title: "Synthetic timeline",
      events: Array.from({ length: 4 }, (_, index) => ({
        id: `event-${index}`,
        title: `Appointment ${index + 1}`,
        startAt: `2026-11-0${index + 1}`,
        allDay: true,
        sourceIds: [source],
      })),
    })
    expect(screen.getAllByRole("listitem")).toHaveLength(4)
    expect(
      screen.queryByRole("button", { name: /Show all/ })
    ).not.toBeInTheDocument()
  })

  it("keeps date-only all-day events on their supplied day and exposes native source actions", async () => {
    const open = vi.fn()
    mount(
      {
        kind: "calendar",
        title: "Synthetic agenda",
        events: [
          {
            id: "event",
            title: "Planning day",
            startAt: "2026-11-05",
            allDay: true,
            sourceIds: ["calendar:event"],
          },
        ],
      },
      open
    )
    expect(screen.getByText("November 2026")).toBeInTheDocument()
    expect(screen.getByText(/Thu, Nov 5/)).toHaveAttribute(
      "datetime",
      "2026-11-05"
    )
    await fireEvent.click(
      screen.getByRole("button", { name: "Open source 1 for Planning day" })
    )
    expect(open).toHaveBeenCalledWith("calendar:event")
  })

  it("compares offset timestamps by their instant and formats them in the viewer timezone", () => {
    mount({
      kind: "timeline",
      title: "Synthetic timeline",
      events: [
        {
          id: "late",
          title: "Review",
          startAt: "2026-11-05T01:00:00Z",
          endAt: "2026-11-04T23:00:00-05:00",
          sourceIds: ["calendar:review"],
        },
      ],
    })
    expect(screen.queryByRole("status")).not.toBeInTheDocument()
    expect(screen.getByText(/Wed, Nov 4, 5:00 PM/)).toBeInTheDocument()
  })

  it("keeps month navigation focused while showing a truthful empty month", async () => {
    mount({
      kind: "calendar",
      title: "Synthetic agenda",
      events: [
        {
          id: "event",
          title: "Planning day",
          startAt: "2026-11-05",
          allDay: true,
          sourceIds: [source],
        },
      ],
    })
    const next = screen.getByRole("button", { name: "Next month" })
    next.focus()
    await fireEvent.click(next)
    expect(screen.getByText("December 2026")).toBeInTheDocument()
    expect(
      screen.getByText(
        "No matching events from this search in the displayed month."
      )
    ).toBeInTheDocument()
    expect(next).toHaveFocus()
  })

  it.each(["line", "bar", "area", "scatter"] as const)(
    "renders %s with measured negative/zero values and inspectable evidence",
    async (kind) => {
      const open = vi.fn()
      const view = mount({ ...chart, kind }, open)
      expect(
        screen.getByRole("img", { name: /Exact values/ })
      ).toBeInTheDocument()
      await fireEvent.click(screen.getByText("Inspect data and sources"))
      expect(screen.getByRole("table")).toBeInTheDocument()
      expect(screen.getByRole("cell", { name: "-4" })).toBeInTheDocument()
      expect(screen.getByRole("cell", { name: "0" })).toBeInTheDocument()
      await fireEvent.click(
        screen.getByRole("button", { name: "Open source 1 for Observed 1" })
      )
      expect(open).toHaveBeenCalledWith(source)
      expect(view.container.innerHTML).not.toMatch(/NaN|Infinity/)
      for (const rect of view.container.querySelectorAll("svg rect")) {
        expect(Number(rect.getAttribute("x"))).toBeGreaterThanOrEqual(0)
        expect(
          Number(rect.getAttribute("x")) + Number(rect.getAttribute("width"))
        ).toBeLessThanOrEqual(520)
        expect(Number(rect.getAttribute("height"))).toBeGreaterThanOrEqual(0)
      }
    }
  )

  it("preserves unequal numeric distances instead of treating a line as categories", () => {
    const view = mount(chart)
    const positions = [...view.container.querySelectorAll("svg circle")].map(
      (circle) => Number(circle.getAttribute("cx"))
    )
    expect(
      (positions[2] - positions[1]) / (positions[1] - positions[0])
    ).toBeCloseTo(6)
  })

  it("keeps a singleton timestamp within a fixed one-day display window", () => {
    render(() => (
      <HomeDataPanel
        data={{
          ...chart,
          xType: "time",
          series: [
            {
              id: "single",
              label: "Observed",
              points: [
                {
                  id: "one",
                  x: Date.parse("2026-11-05T12:00:00Z"),
                  y: 4,
                  sourceIds: [source],
                },
              ],
            },
          ],
        }}
        onOpenSource={vi.fn()}
        locale="en-US"
        timeZone="UTC"
      />
    ))
    const plot = screen.getByRole("img")
    const xLabels = plot.nextElementSibling!.nextElementSibling!
    expect([...xLabels.children].map((node) => node.textContent)).toEqual([
      "Nov 5",
      "Nov 6",
    ])
    expect(plot.querySelector("circle")).toHaveAttribute("cx", "260")
  })

  it.each(["line", "bar", "area", "scatter"] as const)(
    "uses a nonnegative display domain for all-zero %s data",
    (kind) => {
      mount({
        ...chart,
        kind,
        series: [
          {
            ...chart.series[0],
            points: chart.series[0].points.map((point) => ({ ...point, y: 0 })),
          },
        ],
      })
      const yLabels = screen.getByRole("img").previousElementSibling!
      expect([...yLabels.children].map((node) => node.textContent)).toEqual([
        "1",
        "0.5",
        "0",
      ])
      expect(screen.getAllByRole("cell", { name: "0" })).toHaveLength(3)
    }
  )

  it("preserves a browsed month on refresh but resets for a different dataset or requested window", async () => {
    const event = {
      id: "event",
      title: "Planning day",
      startAt: "2026-11-05",
      allDay: true,
      sourceIds: [source],
    }
    const initial: HomeEventVisual = {
      kind: "calendar",
      title: "Synthetic agenda",
      datasetKey: "calendar:a",
      rangeStart: "2026-11-01",
      rangeEnd: "2026-12-01",
      events: [event],
    }
    const [data, setData] = createSignal(initial)
    render(() => (
      <HomeDataPanel
        data={data()}
        onOpenSource={vi.fn()}
        locale="en-US"
        timeZone="America/Los_Angeles"
      />
    ))
    const next = screen.getByRole("button", { name: "Next month" })
    next.focus()
    await fireEvent.click(next)
    setData({
      ...initial,
      events: [{ ...event, title: "Updated title" }],
      updatedAt: "2026-11-05T12:00:00Z",
    })
    flush()
    expect(screen.getByText("December 2026")).toBeInTheDocument()
    expect(next).toHaveFocus()
    for (const change of [
      { datasetKey: "calendar:b" },
      { rangeEnd: "2027-01-01" },
      { rangeStart: "2026-11-02" },
    ]) {
      setData((current) => ({ ...current, ...change }))
      flush()
      expect(screen.getByText("November 2026")).toBeInTheDocument()
      expect(screen.getByRole("button", { name: "Next month" })).toBe(next)
      expect(next).toHaveFocus()
      await fireEvent.click(next)
    }
  })

  it("anchors an empty calendar to its requested date-only window and shows its data basis", () => {
    mount({
      kind: "calendar",
      title: "December agenda",
      rangeStart: "2026-12-01",
      basisLabel: "Connected calendar · requested month",
      events: [],
    })
    expect(screen.getByText("December 2026")).toBeInTheDocument()
    expect(
      screen.getByText("Connected calendar · requested month")
    ).toBeInTheDocument()
    expect(
      screen.getByText(
        "No matching events from this search in the displayed month."
      )
    ).toBeInTheDocument()
    expect(
      screen.queryByRole("button", { name: /Open source/ })
    ).not.toBeInTheDocument()
  })

  it("withholds supplied bounds without an explicit basis", async () => {
    mount({
      ...chart,
      series: [
        {
          ...chart.series[0],
          points: [{ ...chart.series[0].points[0], lower: -8, upper: 2 }],
        },
      ],
    })
    expect(screen.getByText(/bounds or basis are missing/)).toBeInTheDocument()
    await fireEvent.click(screen.getByText("Inspect data and sources"))
    expect(screen.queryByText("-8–2")).not.toBeInTheDocument()
    cleanup()
    mount({
      ...chart,
      basisLabel: "Synthetic source-provided interval",
      series: [
        {
          ...chart.series[0],
          points: [{ ...chart.series[0].points[0], lower: -8, upper: 2 }],
        },
      ],
    })
    expect(
      screen.getByText(/Synthetic source-provided interval/)
    ).toBeInTheDocument()
    await fireEvent.click(screen.getByText("Inspect data and sources"))
    expect(screen.getByText("-8–2")).toBeInTheDocument()
  })

  it("does not round small measurements to zero, and retains source focus across updates", () => {
    const [data, setData] = createSignal<HomeDataVisual>({
      kind: "stats",
      title: "Synthetic stats",
      metrics: [
        {
          id: "metric",
          label: "Measured rate",
          value: 0.000001,
          sourceIds: [source],
        },
      ],
    })
    render(() => (
      <HomeDataPanel data={data()} onOpenSource={vi.fn()} locale="en-US" />
    ))
    expect(screen.getByText("0.000001")).toBeInTheDocument()
    const button = screen.getByRole("button", { name: /Open source/ })
    button.focus()
    setData({
      kind: "stats",
      title: "Synthetic stats",
      metrics: [
        { id: "metric", label: "Measured rate", value: 0, sourceIds: [source] },
      ],
    })
    flush()
    expect(screen.getByRole("button", { name: /Open source/ })).toBe(button)
    expect(button).toHaveFocus()
    expect(screen.getByText("0")).toBeInTheDocument()
  })

  it("rejects invalid values, impossible dates, missing sources, and excess rows without fabricating a chart", () => {
    const invalid: HomeDataVisual[] = [
      {
        ...chart,
        series: [
          {
            id: "bad",
            label: "Bad",
            points: [{ id: "bad", x: 1, y: NaN, sourceIds: [source] }],
          },
        ],
      },
      {
        kind: "calendar",
        title: "Bad date",
        events: [
          {
            id: "bad",
            title: "Bad date",
            startAt: "2026-02-31",
            allDay: true,
            sourceIds: [source],
          },
        ],
      },
      {
        kind: "stats",
        title: "No evidence",
        metrics: [{ id: "bad", label: "Bad", value: 4, sourceIds: [] }],
      },
      {
        kind: "stats",
        title: "Too many",
        metrics: Array.from({ length: 7 }, (_, i) => ({
          id: String(i),
          label: "Metric",
          value: i,
          sourceIds: [source],
        })),
      },
    ]
    for (const data of invalid) {
      mount(data)
      expect(screen.getByRole("status")).toHaveTextContent(
        "valid, source-linked data"
      )
      expect(screen.queryByRole("img")).not.toBeInTheDocument()
      cleanup()
    }
  })

  it("renders an honest empty state without a zero measurement", () => {
    mount({ kind: "stats", title: "Empty", metrics: [] })
    expect(
      screen.getByText("No measurements in this view.")
    ).toBeInTheDocument()
    expect(screen.queryByText("0")).not.toBeInTheDocument()
  })
})
