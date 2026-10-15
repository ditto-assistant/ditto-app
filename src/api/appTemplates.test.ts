import { describe, expect, it } from "vitest"
import { appFolderFromName, validAppFolder } from "./appTemplates"

describe("appFolderFromName", () => {
  it("slugs a display name", () => {
    expect(appFolderFromName("  Sales CRM!  ")).toBe("sales-crm")
  })

  it("never ends on a separator the 63-character cut lands on", () => {
    const name = "a".repeat(62) + " b"
    const folder = appFolderFromName(name)
    expect(folder).toBe("a".repeat(62))
    expect(validAppFolder(folder)).toBe(true)
  })
})
