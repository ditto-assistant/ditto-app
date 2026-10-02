import { describe, expect, it } from "vitest"
import {
  goalDescription,
  scriptDescription,
  toolActionTitle,
} from "./stepDescription"

const t = ((s: string) => s) as Parameters<typeof scriptDescription>[1]

describe("stepDescription", () => {
  it("describes a script by the tools it calls, not its code", () => {
    const script = `const week = await tools.search_memories({ queries: ["work"] })
return await tools.save_artifact({ path: "a.md", content: "x" })`
    expect(scriptDescription(script, t)).toBe(
      "Searches your memories and saves a file"
    )
  })

  it("falls back to words for connected-app tools and to a phrase for pure code", () => {
    expect(toolActionTitle("googledrive__download_file", t)).toBe(
      "Googledrive download file"
    )
    expect(scriptDescription("return 1 + 1", t)).toBe(
      "Prepares results for the next step"
    )
  })

  it("drops the unattended instruction meant for the model", () => {
    expect(
      goalDescription(
        "Write the review. This runs unattended: never ask me questions."
      )
    ).toBe("Write the review.")
  })
})

describe("goalDescription with next steps", () => {
  it("hides the answer-format instruction meant for the model", () => {
    expect(
      goalDescription(
        'List my open promises. Finish with your answer as JSON: {"summary": …}'
      )
    ).toBe("List my open promises.")
  })
})
