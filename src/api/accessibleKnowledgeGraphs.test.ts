import { describe, expect, it } from "vitest"
import {
  AccessibleKnowledgeGraphSchema,
  knowledgeGraphLabel,
} from "./accessibleKnowledgeGraphs"

describe("knowledgeGraphLabel", () => {
  it.each([true, false])(
    "labels the personal main alias Personal Space (isMain=%s)",
    (isMain) => {
      const graph = AccessibleKnowledgeGraphSchema.parse({
        alias: "main",
        kgID: "",
        isMain,
        mode: "personal",
        role: "owner",
      })

      expect(knowledgeGraphLabel(graph)).toBe("Personal Space")
    }
  )

  it.each([
    { name: "Research Space", isCompanyMain: false },
    { name: "Main Space", isCompanyMain: false },
    { name: "Main Space", isCompanyMain: true },
    { name: "", isCompanyMain: false },
  ])("preserves custom names and alias fallbacks: %j", (details) => {
    const graph = AccessibleKnowledgeGraphSchema.parse({
      alias: "custom-space",
      kgID: "app_custom_owner",
      mode: details.isCompanyMain ? "company" : "personal",
      role: "owner",
      ...details,
    })

    expect(knowledgeGraphLabel(graph)).toBe(details.name || "custom-space")
  })
})
