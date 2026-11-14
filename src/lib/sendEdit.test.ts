import { describe, expect, it } from "vitest"
import {
  chatTooLong,
  emailDraftFromFields,
  emailDraftToFields,
  emailEdits,
  emailProblem,
  normalizeAddress,
  sameAddresses,
  splitAddressInput,
} from "./sendEdit"

describe("normalizeAddress", () => {
  it.each([
    ["ana@example.com", "ana@example.com"],
    ["  Ana.Ruiz+tag@sub.example.co  ", "Ana.Ruiz+tag@sub.example.co"],
  ])("accepts a bare address %s", (raw, want) => {
    expect(normalizeAddress(raw)).toBe(want)
  })

  it.each([
    "Ana <ana@example.com>",
    "ana@example.com\n",
    "ana@example.com\r\nBcc: x@evil.io",
    "ana@example.com, bo@example.com",
    "ana@localhost",
    "ana@@example.com",
    "@example.com",
    "ana@example..com",
    ".ana@example.com",
    "ana example@example.com",
    `${"a".repeat(250)}@example.com`,
    "",
  ])("refuses %j", (raw) => {
    expect(normalizeAddress(raw)).toBeNull()
  })
})

describe("emailEdits", () => {
  const shown = {
    to: ["sam@example.com"],
    cc: [],
    bcc: [],
    subject: "Hello",
    body: "hi",
  }
  const all = ["to", "cc", "bcc", "subject", "body"]

  it("sends only the fields the person changed", () => {
    expect(
      emailEdits(
        shown,
        { to: ["SAM@example.com"], cc: [], subject: " Hello ", body: "hi" },
        all
      )
    ).toEqual({})
    expect(
      emailEdits(shown, { bcc: ["me@example.com"], subject: "New" }, all)
    ).toEqual({ bcc: ["me@example.com"], subject: "New" })
  })

  it("never sends a field the server does not let change", () => {
    expect(
      emailEdits(shown, { to: ["x@example.com"], body: "new" }, ["body"])
    ).toEqual({ body: "new" })
  })
})

describe("emailProblem", () => {
  const base = {
    to: ["a@example.com"],
    cc: [],
    bcc: [],
    subject: "s",
    body: "b",
  }

  it("needs a recipient unless the reply's recipient is fixed", () => {
    expect(emailProblem({ ...base, to: [] }, {})).toBe("no-recipient")
    expect(emailProblem({ ...base, to: [] }, { toFixed: true })).toBeUndefined()
  })

  it("refuses a subject with a line break", () => {
    expect(
      emailProblem({ ...base, subject: "Hi\r\nBcc: x" }, { hasSubject: true })
    ).toBe("invalid-subject")
  })

  it("needs a body", () => {
    expect(emailProblem({ ...base, body: "  " }, {})).toBe("empty-body")
  })
})

describe("drafts", () => {
  it("round-trip through the draft store's field lists", () => {
    const draft = { to: [], subject: "", body: "<p>x</p>" }
    expect(emailDraftFromFields(emailDraftToFields(draft))).toEqual(draft)
    expect(emailDraftFromFields(undefined)).toEqual({})
  })
})

describe("limits", () => {
  it("counts Slack's bytes as well as characters", () => {
    expect(chatTooLong("😀".repeat(1000), 4000, 4000)).toBe(false)
    expect(chatTooLong("😀".repeat(1001), 4000, 4000)).toBe(true)
    expect(chatTooLong("😀".repeat(1001), 4000)).toBe(false)
  })

  it("splits typed and pasted lists", () => {
    expect(splitAddressInput("a@x.io, b@x.io;c@x.io\nd@x.io")).toEqual([
      "a@x.io",
      "b@x.io",
      "c@x.io",
      "d@x.io",
    ])
    expect(sameAddresses(["A@x.io"], ["a@x.io"])).toBe(true)
  })
})
