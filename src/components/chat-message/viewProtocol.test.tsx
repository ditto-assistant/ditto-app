import { flush } from "solid-js"
import { cleanup, fireEvent, render } from "@solidjs/testing-library"
import { afterEach, describe, expect, it, vi } from "vitest"
import catalog from "@/a2ui/catalog/ditto.catalog.json"
import { VIEW_FILL_COMPOSER, viewToA2UI } from "@/a2ui/bridge/viewBridge"
import { A2UISurface } from "@/a2ui/render/A2UIRenderer"
import { createSurface } from "@/a2ui/runtime/surface"
import { matchGenerativeCard } from "./GenerativeCardRuntime"
import served from "./served-views.json"
import { isViewToolName, ViewSchema, type ViewValue } from "./viewProtocol"

afterEach(cleanup)

/**
 * `served-views.json` is the backend's own output for one call of each kind
 * (backend `pkg/services/views/testdata/served_views.json`, regenerated with
 * UPDATE_VIEWS_FIXTURE=1). Parsing and drawing every entry here is what keeps
 * the Go and Zod shapes in step.
 */
const views = (served as unknown[]).map((raw) => ViewSchema.parse(raw))

function mount(view: ViewValue, fillComposer = vi.fn()) {
  const { components, data } = viewToA2UI(view)
  const surface = createSurface({
    functions: { [VIEW_FILL_COMPOSER]: fillComposer },
  })
  surface.apply({
    version: "v0.9",
    createSurface: { surfaceId: "v", catalogId: "c" },
  })
  for (const [key, value] of Object.entries(data)) {
    surface.apply({
      version: "v0.9",
      updateDataModel: { surfaceId: "v", path: `/${key}`, value },
    })
  }
  surface.apply({
    version: "v0.9",
    updateComponents: { surfaceId: "v", components },
  })
  return render(() => <A2UISurface surface={surface} conversation />)
}

function byType<T extends ViewValue["type"]>(
  type: T
): Extract<ViewValue, { type: T }> {
  const view = views.find(
    (v): v is Extract<ViewValue, { type: T }> => v.type === type
  )
  if (!view) throw new Error(`no served ${type} view`)
  return view
}

describe("served views", () => {
  it("covers every kind the backend serves", () => {
    expect(new Set(views.map((v) => v.type))).toEqual(
      new Set(["facts", "table", "list", "metric", "compare", "timeline"])
    )
  })

  it("is matched by the generative card registry as a view", () => {
    for (const raw of served as unknown[]) {
      expect(matchGenerativeCard(JSON.stringify(raw))?.kind).toBe("view")
    }
  })

  it("bridges only to catalog components", () => {
    const known = new Set(Object.keys(catalog.components))
    for (const view of views) {
      for (const component of viewToA2UI(view).components) {
        expect(known.has(component.component), component.component).toBe(true)
      }
    }
  })

  it("draws every view without a render error", () => {
    for (const view of views) {
      const { container, unmount } = mount(view)
      expect(container.querySelector(".dt-render-error")).toBeNull()
      expect(container.textContent).not.toContain("missing component")
      unmount()
    }
  })
})

describe("view rendering", () => {
  it("marks compare rows the backend found different, with a word", () => {
    const { container } = mount(byType("compare"))
    const flagged = container.querySelectorAll("tr[data-flagged]")
    expect(flagged.length).toBe(byType("compare").compare.differing)
    expect(flagged[0]?.textContent).toContain("Differs")
  })

  it("writes the trend as a word and marks estimates", () => {
    const { container } = mount(byType("metric"))
    expect(container.textContent).toContain("Up")
    expect(container.textContent).toContain("Down")
    expect(container.textContent).toContain("Estimate")
    expect(container.querySelectorAll(".dt-metric-bars > span").length).toBe(
      5 + 3
    )
  })

  it("draws timeline dates in the backend's words with machine dates", () => {
    const { container } = mount(byType("timeline"))
    const times = [...container.querySelectorAll("time")]
    expect(times.map((t) => t.textContent)).toEqual(
      byType("timeline").timeline.events.map((e) => e.when)
    )
    expect(times[0]?.getAttribute("datetime")).toBe("2026-10-06T07:05")
  })

  it("marks no compare row when every row differs", () => {
    const view = byType("compare")
    const { container } = mount({
      ...view,
      compare: {
        ...view.compare,
        rows: view.compare.rows.map((row) => ({ ...row, differs: true })),
      },
    })
    expect(container.textContent).not.toContain("Differs")
    expect(container.querySelector("tr[data-flagged]")).toBeNull()
  })

  it("keeps short table cells whole and lets long ones wrap", () => {
    const { container } = mount({
      ...byType("table"),
      table: {
        columns: ["Flight", "Stops"],
        rows: [["TP 1351", "1 stop (Porto, 2h 10m)"]],
      },
    })
    const [short, long] = [...container.querySelectorAll("tbody td")]
    expect(short).toHaveAttribute("data-short")
    expect(long).not.toHaveAttribute("data-short")
  })

  it("skips blank follow-ups and keeps the card", () => {
    const view = byType("compare")
    const { container } = mount({
      ...view,
      next: ["", "   ", "Which is lighter?"],
    })
    const buttons = [...container.querySelectorAll("button")].filter(
      (b) => !b.closest("a")
    )
    expect(buttons.map((b) => b.textContent?.trim())).toEqual([
      "Which is lighter?",
    ])
  })

  it("draws no trend for a direction it does not know", () => {
    const view = byType("metric")
    const { container } = mount({
      ...view,
      metrics: view.metrics.map((m) => ({
        ...m,
        trend: "sideways" as unknown as "up",
      })),
    })
    expect(container.querySelector(".dt-metric-trend")).toBeNull()
    expect(container.textContent).not.toContain("Flat")
  })

  it("leaves out timeline events it cannot draw", () => {
    const surface = createSurface({})
    surface.apply({
      version: "v0.9",
      createSurface: { surfaceId: "v", catalogId: "c" },
    })
    surface.apply({
      version: "v0.9",
      updateDataModel: {
        surfaceId: "v",
        path: "/events",
        value: [{ when: "Sat, Oct 10" }, null],
      },
    })
    surface.apply({
      version: "v0.9",
      updateComponents: {
        surfaceId: "v",
        components: [
          {
            id: "root",
            component: "Timeline",
            items: { path: "/events" },
            emptyState: "empty",
          },
          { id: "empty", component: "Text", text: "Nothing to show." },
        ],
      },
    })
    const { container } = render(() => (
      <A2UISurface surface={surface} conversation />
    ))
    expect(container.querySelector("li")).toBeNull()
    expect(container.textContent).toContain("Nothing to show.")
  })

  it("numbers a ranked list and shows tone as a word", () => {
    const { container } = mount(byType("list"))
    expect(container.textContent).toContain("1")
    expect(container.textContent).toContain("Check")
    expect(container.textContent).toContain("Good")
  })

  it("puts a follow-up in the composer instead of sending it", () => {
    const fill = vi.fn()
    const view = byType("compare")
    const { getByText } = mount(view, fill)
    fireEvent.click(getByText(view.next?.[0] ?? ""))
    flush()
    expect(fill).toHaveBeenCalledWith({ text: view.next?.[0] })
  })
})

describe("view tool names", () => {
  it("recognizes only the view tools", () => {
    expect(isViewToolName("show_compare")).toBe(true)
    expect(isViewToolName("show_workflow")).toBe(false)
    expect(isViewToolName(undefined)).toBe(false)
  })
})
