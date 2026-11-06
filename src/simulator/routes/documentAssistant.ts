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
    if (body.systemPrompt.startsWith("HOME_PANELS_PROTOCOL_V1")) {
      let input: {
        sources?: Array<{ id: string; kind: string; status?: string }>
        instruction?: string
      }
      try {
        input = JSON.parse(body.userPrompt)
      } catch {
        return failure(400, "Invalid Home request")
      }
      const sources = input.sources ?? []
      const instruction = input.instruction?.toLowerCase() ?? ""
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
