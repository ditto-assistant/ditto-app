import { explicitlyRequestsHomeForecast } from "@/lib/homeDataRequests"
import { failure, reply, route } from "./router"

/** A stateless demo answer: never pretend that a production model ran. */
export const documentAssistantRoutes = [
  route("POST", "/v1/prompt", ({ body }) => {
    if (
      typeof body.userPrompt !== "string" ||
      !body.userPrompt.trim() ||
      typeof body.systemPrompt !== "string" ||
      !body.systemPrompt.trim()
    ) {
      return failure(400, "Add an instruction for this document.")
    }
    if (body.systemPrompt.startsWith("HOME_DATA_REQUESTS_V1")) {
      let input: unknown
      try {
        const parsed: unknown = JSON.parse(body.userPrompt)
        if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) {
          return failure(400, "Invalid Home request")
        }
        input = parsed as typeof input
      } catch {
        return failure(400, "Invalid Home request")
      }
      if (!input || typeof input !== "object" || Array.isArray(input)) {
        return failure(400, "Invalid Home request")
      }
      const instruction =
        "instruction" in input && typeof input.instruction === "string"
          ? input.instruction.toLowerCase()
          : ""
      const calendar = /calendar|appointment|schedule|meeting/.test(instruction)
      const memory = /memory|memories|forecast|predict/.test(instruction)
      return reply({
        version: 1,
        focus: calendar || memory ? "data" : "clarify",
        message: "Ask for a calendar or recorded-memory view.",
        reads: [
          ...(calendar
            ? [
                {
                  id: "calendar",
                  kind: "calendar",
                  range: { preset: "next_7_days" },
                },
              ]
            : []),
          ...(memory
            ? [
                {
                  id: "memories",
                  kind: "memory_stats",
                  range: { preset: "last_30_days" },
                  bucket: "day",
                  ...(explicitlyRequestsHomeForecast(instruction)
                    ? { forecastDays: 14 }
                    : {}),
                },
              ]
            : []),
        ],
      })
    }
    if (body.systemPrompt.startsWith("HOME_PANELS_PROTOCOL_V1")) {
      let input: {
        sources?: Array<{ id: string; kind: string; status?: string }>
        instruction?: string
        datasets?: Array<{ id: string; kind: string; status: string }>
      }
      try {
        const parsed: unknown = JSON.parse(body.userPrompt)
        if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) {
          return failure(400, "Invalid Home request")
        }
        input = parsed as typeof input
      } catch {
        return failure(400, "Invalid Home request")
      }
      const sources = input.sources ?? []
      const instruction = input.instruction?.toLowerCase() ?? ""
      if (input.datasets?.length) {
        const panels = input.datasets
          .filter((entry) => entry.status === "ready")
          .flatMap((dataset) => {
            const layouts =
              dataset.kind === "calendar"
                ? /timeline/.test(instruction)
                  ? ["calendar", "timeline"]
                  : ["calendar"]
                : /all chart types/.test(instruction)
                  ? ["line", "bar", "area", "scatter", "stats"]
                  : /scatter/.test(instruction)
                    ? ["scatter"]
                    : /area/.test(instruction)
                      ? ["area"]
                      : /bar/.test(instruction)
                        ? ["bar", "stats"]
                        : ["line", "stats"]
            return layouts.map((layout) => ({
              id: `sample-${layout}`,
              title: `Sample ${layout}`,
              layout,
              sourceIds: [dataset.id],
            }))
          })
          .slice(0, 6)
        return reply({
          message: "Simulator preview: these are synthetic data views.",
          filter: null,
          panels,
        })
      }
      const photos = /photos|images|gallery/.test(instruction)
      const attention = /attention|needs me|needs my/.test(instruction)
      const selected = sources
        .filter((source) =>
          photos
            ? source.kind === "image"
            : attention
              ? source.status === "attention"
              : true
        )
        .slice(0, 8)
      return reply({
        message:
          "Simulator preview: this view uses sample Home content. In your signed-in preview, Ditto builds it from the recent sources in your space.",
        filter:
          photos || attention
            ? { sourceIds: selected.map((source) => source.id) }
            : null,
        panels: [
          {
            id: "demo-home-panel",
            title: photos
              ? "A little visual inspiration"
              : attention
                ? "A few things need you"
                : "Your world, at a glance",
            layout: photos ? "gallery" : attention ? "list" : "brief",
            sourceIds: selected.map((source) => source.id),
            body: photos
              ? "A collection of images already on your Home."
              : "Open a source to pick up the thread. You can keep this view close by pinning it to Home.",
          },
        ],
      })
    }
    return reply({
      type: "answer",
      message:
        "This is a simulator response. In the live app, Ditto can answer questions about this file and propose edits for you to review. This demo has not changed your document.",
    })
  }),
]
