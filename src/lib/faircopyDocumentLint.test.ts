import { describe, expect, it } from "vitest"
import {
  formatFaircopyDiagnosticsForAssistant,
  lintFaircopyDocumentText,
} from "./faircopyDocumentLint"

describe("lintFaircopyDocumentText", () => {
  it("flags default style issues in document text", () => {
    const diagnostics = lintFaircopyDocumentText(
      "This is really useful — it just works."
    )

    expect(diagnostics.map((diagnostic) => diagnostic.ruleId)).toContain(
      "no-em-dash"
    )
    expect(
      diagnostics.find((diagnostic) => diagnostic.ruleId === "no-em-dash")
        ?.severity
    ).toBe("error")
    expect(diagnostics.map((diagnostic) => diagnostic.ruleId)).toContain(
      "no-weasel-words"
    )
  })

  it("respects rule severity overrides", () => {
    const diagnostics = lintFaircopyDocumentText("This can improve outcomes.", {
      rules: {
        "no-weak-modals": { severity: "error" },
      },
    })

    expect(diagnostics).toHaveLength(1)
    expect(diagnostics[0]?.severity).toBe("error")
    expect(diagnostics[0]?.ruleId).toBe("no-weak-modals")
  })

  it("lets users allowlist phrases they intentionally want", () => {
    const diagnostics = lintFaircopyDocumentText("This really matters.", {
      allowlistPhrases: ["really"],
    })

    expect(diagnostics).toEqual([])
  })

  it("formats diagnostics for agent feedback", () => {
    const diagnostics = lintFaircopyDocumentText("This really matters.")

    expect(formatFaircopyDiagnosticsForAssistant(diagnostics)[0]).toContain(
      "warn[no-weasel-words] line 1"
    )
  })
})
