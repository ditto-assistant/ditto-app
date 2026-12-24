/**
 * Bridge: backend view (`show_<kind>` tool result) → the Ditto A2UI catalog.
 *
 * A view is a semantic card the chat model asks for: facts, a table, a list,
 * key numbers, a comparison or a timeline. The backend validates it and writes
 * the facts a person would take as true (which compare rows differ, timeline
 * order and dates in words, which way a series trends). This module decides
 * how a validated view looks, by expanding it into catalog components:
 *
 *   facts    → Row(Text label, Text value) per fact, divided
 *   table    → Table
 *   list     → List of wrapping rows (+ rank, + tone StatusChip)
 *   metric   → Row of Metric tiles
 *   compare  → Table with the "Differs" row flag
 *   timeline → Timeline
 *   ending   → note Text, CitationChip per source, a Button per follow-up
 *
 * As with `genUIBridge.ts`, the model never authors component trees: it picks
 * a kind and supplies data, and the topology is fixed here. That keeps the
 * catalog's design rules (monochrome, no nested cards, state never colour
 * alone) true for every view, and means a new kind is a schema plus a case
 * here, with no new client component.
 */

import type { ViewValue } from "@/components/chat-message/viewProtocol"
import { distinctSuggestions } from "@/lib/suggestionText"
import type { A2UIComponent } from "../runtime/types"
import type { BridgeResult } from "./genUIBridge"

/**
 * Class a host puts on a view's surface. `a2ui.css` keys the view-only layout
 * rules to it (wrapping table cells, a pinned first column, follow-ups that
 * can run two lines), so other surfaces' tables and buttons are unchanged.
 */
export const VIEW_SURFACE_CLASS = "dt-view"

/** Local function the "next" buttons call; the host puts the text in the composer. */
export const VIEW_FILL_COMPOSER = "fillComposer"

const TONE_STATUS = {
  positive: { status: "done", label: "Good" },
  caution: { status: "needs-approval", label: "Check" },
  negative: { status: "failed", label: "Problem" },
} as const

export function viewToA2UI(view: ViewValue): BridgeResult {
  const components: A2UIComponent[] = []
  const rootChildren: string[] = []
  const data: Record<string, unknown> = {}

  const push = (component: A2UIComponent) => {
    components.push(component)
    return component.id
  }
  const text = (
    id: string,
    value: string,
    extra: Partial<A2UIComponent> = {}
  ) => push({ id, component: "Text", variant: "body", text: value, ...extra })
  const empty = (id: string) =>
    text(id, "Nothing to show.", { variant: "caption", tone: "muted" })

  if (view.title) {
    rootChildren.push(text("title", view.title, { variant: "title" }))
  }

  switch (view.type) {
    case "facts": {
      const rows: string[] = []
      view.facts.forEach((fact, i) => {
        if (i > 0)
          rows.push(push({ id: `fact-${i}-div`, component: "Divider" }))
        rows.push(
          push({
            id: `fact-${i}`,
            component: "Row",
            gap: "md",
            align: "baseline",
            wrap: false,
            children: [`fact-${i}-label`, `fact-${i}-value`],
          })
        )
        text(`fact-${i}-label`, fact.label, {
          variant: "caption",
          tone: "muted",
          weight: 1,
        })
        text(`fact-${i}-value`, fact.value, { weight: 2 })
      })
      rootChildren.push(
        push({ id: "facts", component: "Column", gap: "sm", children: rows })
      )
      break
    }

    case "table": {
      const { columns, rows, more } = view.table
      data.rows = rows.map((row) =>
        Object.fromEntries(row.map((cell, i) => [`c${i}`, cell]))
      )
      rootChildren.push(
        push({
          id: "table",
          component: "Table",
          caption: view.title ?? columns.join(", "),
          columns: columns.map((label, i) => ({
            key: `c${i}`,
            label,
            align: i > 0 && isNumericColumn(rows, i) ? "end" : "start",
          })),
          rows: { path: "/rows" },
          emptyState: empty("table-empty"),
        })
      )
      if (more) {
        rootChildren.push(
          text("table-more", more, { variant: "caption", tone: "muted" })
        )
      }
      break
    }

    case "list": {
      const { items, ranked } = view.list
      data.items = items.map((item, i) => ({
        title: item.title,
        detail: item.detail ?? "",
        hasDetail: Boolean(item.detail),
        rank: String(i + 1),
        hasTone: Boolean(item.tone),
        toneStatus: item.tone ? TONE_STATUS[item.tone].status : "idle",
        toneLabel: item.tone ? TONE_STATUS[item.tone].label : "",
      }))
      // Built from Row and Text rather than ListRow, which truncates to one
      // line: a view's items are the answer, so they wrap instead.
      push({
        id: "item",
        component: "Column",
        padding: "sm",
        children: ["item-row"],
      })
      push({
        id: "item-row",
        component: "Row",
        gap: "md",
        align: "start",
        wrap: false,
        children: [...(ranked ? ["item-rank"] : []), "item-body", "item-tone"],
      })
      if (ranked) {
        push({
          id: "item-rank",
          component: "Text",
          variant: "label",
          tone: "muted",
          text: { path: "rank" },
        })
      }
      push({
        id: "item-body",
        component: "Column",
        gap: "xs",
        weight: 1,
        children: ["item-title", "item-detail"],
      })
      push({
        id: "item-title",
        component: "Text",
        variant: "label",
        text: { path: "title" },
      })
      push({
        id: "item-detail",
        component: "Text",
        variant: "caption",
        visible: { path: "hasDetail" },
        text: { path: "detail" },
      })
      push({
        id: "item-tone",
        component: "StatusChip",
        visible: { path: "hasTone" },
        status: { path: "toneStatus" },
        label: { path: "toneLabel" },
      })
      rootChildren.push(
        push({
          id: "list",
          component: "List",
          items: { path: "/items" },
          template: "item",
          emptyState: empty("list-empty"),
        })
      )
      break
    }

    case "metric": {
      const tiles = view.metrics.map((metric, i) => {
        data[`series${i}`] = metric.series ?? []
        return push({
          id: `metric-${i}`,
          component: "Metric",
          weight: 1,
          label: metric.label,
          value: metric.value,
          ...(metric.detail ? { detail: metric.detail } : {}),
          ...(metric.series?.length ? { series: { path: `/series${i}` } } : {}),
          ...(metric.trend ? { trend: metric.trend } : {}),
          estimate: metric.estimate === true,
        })
      })
      rootChildren.push(
        push({
          id: "metrics",
          component: "Row",
          gap: "lg",
          align: "start",
          children: tiles,
        })
      )
      break
    }

    case "compare": {
      const { options, rows } = view.compare
      data.rows = rows.map((row) => ({
        label: row.label,
        differs: row.differs,
        ...Object.fromEntries(row.cells.map((cell, i) => [`o${i}`, cell])),
      }))
      rootChildren.push(
        push({
          id: "compare",
          component: "Table",
          caption: view.title ?? `Comparing ${options.join(" and ")}`,
          columns: [
            { key: "label", label: "" },
            ...options.map((label, i) => ({ key: `o${i}`, label })),
          ],
          rows: { path: "/rows" },
          // The mark says which rows to look at, so it shows only when some
          // rows match: on every row it would be noise.
          ...(rows.some((row) => row.differs) &&
          rows.some((row) => !row.differs)
            ? { flag: { key: "differs", label: "Differs" } }
            : {}),
          emptyState: empty("compare-empty"),
        })
      )
      break
    }

    case "timeline": {
      const { events, more, untimed } = view.timeline
      data.events = events
      rootChildren.push(
        push({
          id: "timeline",
          component: "Timeline",
          items: { path: "/events" },
          emptyState: empty("timeline-empty"),
        })
      )
      const counts = [
        more ? `And ${more} more.` : "",
        untimed
          ? `${untimed} ${untimed === 1 ? "event" : "events"} without a readable date left out.`
          : "",
      ]
        .filter(Boolean)
        .join(" ")
      if (counts) {
        rootChildren.push(
          text("timeline-counts", counts, { variant: "caption", tone: "muted" })
        )
      }
      break
    }
  }

  /* --- Ending ------------------------------------------------------------ */
  if (view.note) {
    rootChildren.push(
      text("note", view.note, { variant: "caption", tone: "muted" })
    )
  }
  if (view.sources?.length) {
    const chips = view.sources.map((source, i) =>
      push({
        id: `source-${i}`,
        component: "CitationChip",
        href: source.url,
        label: source.title,
        index: i + 1,
      })
    )
    rootChildren.push(
      push({ id: "sources", component: "Row", gap: "xs", children: chips })
    )
  }
  // A blank follow-up would be an empty button that fills nothing; it is
  // skipped rather than failing the whole card. The server drops exact
  // repeats only, so "Run the tests" and "run the tests." would otherwise be
  // two buttons with the same request (ditto-assistant/ditto-app#3759).
  const next = viewFollowUps(view)
  if (next.length) {
    const buttons = next.map((next, i) =>
      push({
        id: `next-${i}`,
        component: "Button",
        variant: "outline",
        label: next,
        action: {
          functionCall: { call: VIEW_FILL_COMPOSER, args: { text: next } },
        },
      })
    )
    rootChildren.push(
      push({ id: "next", component: "Row", gap: "sm", children: buttons })
    )
  }

  components.unshift({
    id: "root",
    component: "Column",
    gap: "md",
    padding: "md",
    children: rootChildren,
  })
  return { components, data }
}

/** A view's follow-up texts as its buttons show them: trimmed, distinct, non-blank. */
export function viewFollowUps(view: Pick<ViewValue, "next">): string[] {
  return distinctSuggestions(view.next ?? [])
}

/** A column whose every non-empty cell starts like a number reads right-aligned. */
export function isNumericColumn(rows: string[][], i: number): boolean {
  const cells = rows.map((row) => row[i]?.trim() ?? "").filter(Boolean)
  return (
    cells.length > 0 &&
    cells.every((cell) =>
      /^[-+]?[$€£¥]?\s?\d[\d,.]*\s?(%|[a-zA-Z]{1,3})?$/.test(cell)
    )
  )
}
