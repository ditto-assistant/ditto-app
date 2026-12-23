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
    return reply({
      type: "answer",
      message:
        "This is a simulator response. In the live app, Ditto can answer questions about this file and propose edits for you to review. This demo has not changed your document.",
    })
  }),
]
