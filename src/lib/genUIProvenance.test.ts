import { afterEach, describe, expect, it } from "vitest"
import {
  clearGenUIProvenance,
  genUIProvenanceFor,
  recordGenUIProvenance,
} from "./genUIProvenance"

describe("genUIProvenance", () => {
  afterEach(() => clearGenUIProvenance())

  it("records a submit under every id the turn may resurface as", () => {
    recordGenUIProvenance(["turn_1", "client_1", undefined], {
      uiId: "ui_a",
      cardTitle: "Hobbies",
      actionLabel: "Share hobbies",
    })
    expect(genUIProvenanceFor("turn_1")?.cardTitle).toBe("Hobbies")
    expect(genUIProvenanceFor("client_1")?.uiId).toBe("ui_a")
    expect(genUIProvenanceFor("other")).toBeUndefined()
  })

  it("ignores a record with no usable ids", () => {
    recordGenUIProvenance([undefined], {
      uiId: "ui_b",
      cardTitle: "X",
      actionLabel: "",
    })
    expect(genUIProvenanceFor("ui_b")).toBeUndefined()
  })
})
