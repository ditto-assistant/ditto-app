import { describe, expect, it, vi } from "vitest"

// After an in-app account switch Firebase's default app still holds account A.
vi.mock("firebase/auth", () => ({
  getAuth: () => ({ currentUser: { uid: "member-a" } }),
}))
vi.mock("@/lib/firebase", () => ({
  getActiveAuth: () => ({ currentUser: { uid: "member-b" } }),
}))
vi.mock("@/lib/apiBase", () => ({ getAPIBaseURL: () => "https://api.test" }))
const fetchAs = vi.fn()
vi.mock("@/lib/fetch", () => ({
  fetchWithDittoHeadersForUser: (user: { uid: string }) => fetchAs(user.uid),
}))

const {
  appFolderFromName,
  createAppFromTemplate,
  listAppTemplates,
  validAppFolder,
} = await import("./appTemplates")

describe("app templates API", () => {
  it("acts as the account selected in Ditto, not Firebase's default", async () => {
    fetchAs.mockResolvedValueOnce(
      new Response(JSON.stringify({ templates: [] }))
    )
    await listAppTemplates()
    fetchAs.mockResolvedValueOnce(
      new Response(
        JSON.stringify({
          templateId: "ditto-crm",
          projectDir: "crm",
          serviceName: "ditto-app-0123456789ab",
          serviceUrl: "https://x/",
          access: "space",
        })
      )
    )
    await createAppFromTemplate("ditto-crm", {
      kg: "",
      projectDir: "crm",
      access: "space",
    })
    expect(fetchAs.mock.calls).toEqual([["member-b"], ["member-b"]])
  })
})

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
