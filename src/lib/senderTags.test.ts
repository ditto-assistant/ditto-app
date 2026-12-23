import { describe, expect, it } from "vitest"
import type { Company, CompanyMember } from "@/api/companies"
import { senderHue, senderInitials } from "@/components/chat-message/SenderTag"
import { buildSenderResolver, findOwningCompanyId } from "./senderTags"

const member = (overrides: Partial<CompanyMember>): CompanyMember => ({
  id: "m-1",
  userUid: "uid-other",
  email: "",
  name: "",
  handle: "",
  role: "member",
  status: "active",
  createdAt: "",
  ...overrides,
})

const company = (overrides: Partial<Company>): Company => ({
  id: "co-1",
  slug: "acme",
  name: "Acme",
  description: "",
  createdAt: "",
  kind: "company",
  mainKgID: "",
  role: "member",
  ...overrides,
})

describe("senderHue", () => {
  it("is deterministic and within [0, 360)", () => {
    for (const uid of ["", "a", "uid-123", "firebase-uid-XYZ"]) {
      const hue = senderHue(uid)
      expect(hue).toBe(senderHue(uid))
      expect(hue).toBeGreaterThanOrEqual(0)
      expect(hue).toBeLessThan(360)
      expect(Number.isInteger(hue)).toBe(true)
    }
  })

  it("differs for typical distinct uids", () => {
    expect(senderHue("uid-alice")).not.toBe(senderHue("uid-bob"))
  })
})

describe("senderInitials", () => {
  it("uses the first letters of a two-word resolved name", () => {
    expect(
      senderInitials({ uid: "u", label: "Jane Doe", resolved: true })
    ).toBe("JD")
  })

  it("strips the @ from a resolved handle", () => {
    expect(senderInitials({ uid: "u", label: "@jane", resolved: true })).toBe(
      "JA"
    )
  })

  it("falls back to the uid when unresolved", () => {
    expect(senderInitials({ uid: "xy-123", label: "", resolved: false })).toBe(
      "XY"
    )
  })
})

describe("findOwningCompanyId", () => {
  it("returns '' for main / missing entries", () => {
    expect(findOwningCompanyId(null, [company({})])).toBe("")
    expect(
      findOwningCompanyId({ kgID: "kg-1", isMain: true, owned: false }, [
        company({ mainKgID: "kg-1" }),
      ])
    ).toBe("")
  })

  it("matches the company whose main graph IS the active graph", () => {
    const companies = [
      company({ id: "co-personal", kind: "personal", mainKgID: "kg-p" }),
      company({ id: "co-acme", mainKgID: "kg-acme" }),
    ]
    expect(
      findOwningCompanyId(
        { kgID: "kg-acme", isMain: false, owned: true },
        companies
      )
    ).toBe("co-acme")
  })

  it("falls back to the single real company for a shared graph", () => {
    const companies = [
      company({ id: "co-personal", kind: "personal" }),
      company({ id: "co-acme", kind: "company" }),
    ]
    expect(
      findOwningCompanyId(
        { kgID: "kg-shared", isMain: false, owned: false },
        companies
      )
    ).toBe("co-acme")
  })

  it("returns '' for the user's own graph with no company match", () => {
    expect(
      findOwningCompanyId({ kgID: "kg-mine", isMain: false, owned: true }, [
        company({ id: "co-acme" }),
      ])
    ).toBe("")
  })
})

describe("buildSenderResolver", () => {
  const membersByUid = new Map<string, CompanyMember>([
    ["uid-handle", member({ userUid: "uid-handle", handle: "jane" })],
    ["uid-name", member({ userUid: "uid-name", name: "Bob Builder" })],
    ["uid-email", member({ userUid: "uid-email", email: "c@acme.com" })],
  ])
  const resolve = buildSenderResolver({
    selfUid: "uid-self",
    sharedFeed: true,
    membersByUid,
  })

  it("returns null on non-shared feeds", () => {
    const personal = buildSenderResolver({
      selfUid: "uid-self",
      sharedFeed: false,
      membersByUid,
    })
    expect(personal("uid-handle")).toBeNull()
  })

  it("returns null for self and for legacy rows without an author", () => {
    expect(resolve("uid-self")).toBeNull()
    expect(resolve("")).toBeNull()
    expect(resolve(undefined)).toBeNull()
  })

  it("prefers @handle, then name, then email", () => {
    expect(resolve("uid-handle")).toEqual({
      uid: "uid-handle",
      label: "@jane",
      resolved: true,
    })
    expect(resolve("uid-name")).toEqual({
      uid: "uid-name",
      label: "Bob Builder",
      resolved: true,
    })
    expect(resolve("uid-email")).toEqual({
      uid: "uid-email",
      label: "c@acme.com",
      resolved: true,
    })
  })

  it("yields an unresolved identity for a uid missing from the roster", () => {
    expect(resolve("uid-stranger")).toEqual({
      uid: "uid-stranger",
      label: "",
      resolved: false,
    })
  })
})
