import { z } from "zod"

/**
 * Wire contract for a view: a typed card the chat model asks for with one
 * `show_<kind>` tool call (backend `pkg/services/views`). The backend checks
 * every view and writes the facts a person would take as true (which compare
 * rows differ, timeline order and dates in words, which way a series trends),
 * so this schema only has to recognize the shape.
 *
 * `served-views.json` is a copy of the backend's
 * `pkg/services/views/testdata/served_views.json`; `viewProtocol.test.ts`
 * parses and draws every entry, so a change on either side that the other does
 * not follow fails a test.
 */

export const VIEW_KIND = "view" as const
export const VIEW_VERSION = 1 as const

const ToneSchema = z.enum(["positive", "caution", "negative"])

const SourceSchema = z.object({
  title: z.string(),
  url: z.string().url(),
})

const FactSchema = z.object({ label: z.string(), value: z.string() })

const TableBodySchema = z.object({
  columns: z.array(z.string()).min(1),
  rows: z.array(z.array(z.string())),
  more: z.string().optional(),
})

const ListBodySchema = z.object({
  ranked: z.boolean().optional(),
  items: z.array(
    z.object({
      title: z.string(),
      detail: z.string().optional(),
      tone: ToneSchema.optional(),
    })
  ),
})

const MetricBodySchema = z.object({
  label: z.string(),
  value: z.string(),
  detail: z.string().optional(),
  series: z.array(z.number()).optional(),
  trend: z.enum(["up", "down", "flat"]).optional(),
  estimate: z.boolean().optional(),
})

const CompareBodySchema = z.object({
  options: z.array(z.string()).min(2),
  rows: z.array(
    z.object({
      label: z.string(),
      cells: z.array(z.string()),
      differs: z.boolean(),
    })
  ),
  differing: z.number(),
})

const TimelineBodySchema = z.object({
  events: z.array(
    z.object({
      when: z.string(),
      datetime: z.string(),
      title: z.string(),
      detail: z.string().optional(),
      tone: ToneSchema.optional(),
    })
  ),
  more: z.number().optional(),
  untimed: z.number().optional(),
})

const ViewBaseSchema = z.object({
  kind: z.literal(VIEW_KIND),
  version: z.literal(VIEW_VERSION),
  title: z.string().optional(),
  note: z.string().optional(),
  next: z.array(z.string()).max(3).optional(),
  sources: z.array(SourceSchema).optional(),
  words: z.string(),
})

export const ViewSchema = z.discriminatedUnion("type", [
  ViewBaseSchema.extend({
    type: z.literal("facts"),
    facts: z.array(FactSchema).min(1),
  }),
  ViewBaseSchema.extend({ type: z.literal("table"), table: TableBodySchema }),
  ViewBaseSchema.extend({ type: z.literal("list"), list: ListBodySchema }),
  ViewBaseSchema.extend({
    type: z.literal("metric"),
    metrics: z.array(MetricBodySchema).min(1),
  }),
  ViewBaseSchema.extend({
    type: z.literal("compare"),
    compare: CompareBodySchema,
  }),
  ViewBaseSchema.extend({
    type: z.literal("timeline"),
    timeline: TimelineBodySchema,
  }),
])

export type ViewValue = z.infer<typeof ViewSchema>
export type ViewType = ViewValue["type"]

/** The view tools. `show_workflow` starts with show_ too but is not one. */
export const VIEW_TOOL_NAMES = [
  "show_facts",
  "show_table",
  "show_list",
  "show_metric",
  "show_compare",
  "show_timeline",
] as const

export const isViewToolName = (name: string | undefined): boolean =>
  !!name && (VIEW_TOOL_NAMES as readonly string[]).includes(name)
