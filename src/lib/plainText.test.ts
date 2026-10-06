import { describe, expect, it } from "vitest"
import { plainText } from "./plainText"

describe("plainText", () => {
  it("reads a markdown result as one line of words", () => {
    expect(
      plainText(
        "### Dinners for the coming week\n- **Mon:** Sheet-pan chicken\n- **Tue:** [Quesadillas](https://example.com)"
      )
    ).toBe(
      "Dinners for the coming week Mon: Sheet-pan chicken Tue: Quesadillas"
    )
  })

  it("reads markdown that was already flattened onto one line", () => {
    expect(
      plainText("## Briefing | 5 October - **ChatGPT (OpenAI):** launched Dots")
    ).toBe("Briefing | 5 October ChatGPT (OpenAI): launched Dots")
  })

  it("cuts on a word and says it was cut", () => {
    const cut = plainText("word ".repeat(80), 40)
    expect(cut.length).toBeLessThanOrEqual(41)
    expect(cut.endsWith("…")).toBe(true)
  })
})
