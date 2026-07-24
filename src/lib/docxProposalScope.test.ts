import { describe, expect, it } from "vitest"
import {
  docxProposalMatchesActiveGraph,
  resolvedDocxWriteKgID,
} from "./docxProposalScope"

describe("DOCX canonical graph scope", () => {
  it("does not reinterpret blank KG as personal main while a shared alias resolves", () => {
    const loading = {
      alias: "feedback",
      kgID: "",
      status: "loading" as const,
      label: "Loading workspace…",
      canWrite: false,
      ready: false,
    }

    expect(resolvedDocxWriteKgID(loading)).toBeUndefined()
    expect(docxProposalMatchesActiveGraph(loading, "")).toBe(false)
  })

  it("accepts blank only for an authoritative main graph and exact shared KG otherwise", () => {
    expect(
      resolvedDocxWriteKgID({
        alias: "main",
        kgID: "",
        status: "main",
        label: "Main memory",
        canWrite: true,
        ready: true,
      })
    ).toBe("")
    expect(
      docxProposalMatchesActiveGraph(
        {
          alias: "feedback",
          kgID: "app_feedback_owner",
          status: "resolved",
          label: "Feedback",
          canWrite: true,
          ready: true,
        },
        "app_feedback_owner"
      )
    ).toBe(true)
  })
})
