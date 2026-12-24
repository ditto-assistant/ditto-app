import { describe, expect, it } from "vitest"
import {
  chatTooLong,
  containsDiscordMassMention,
  emailDraftFromFields,
  emailDraftToFields,
  emailEdits,
  emailProblem,
  normalizeAddress,
  resolvePending,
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
    cc: [] as string[],
    bcc: [] as string[],
    subject: "s",
    bodyHasContent: true,
  }

  it("follows the server: any recipient, a To only where the app needs one", () => {
    expect(emailProblem({ ...base, to: [] }, {})).toBe("no-recipient")
    expect(emailProblem({ ...base, to: [] }, { toFixed: true })).toBeUndefined()
    // Connected Gmail sends to Cc alone; Outlook and native Gmail need a To.
    expect(
      emailProblem({ ...base, to: [], cc: ["c@example.com"] }, {})
    ).toBeUndefined()
    expect(
      emailProblem(
        { ...base, to: [], cc: ["c@example.com"] },
        { toRequired: true }
      )
    ).toBe("no-to")
  })

  it("counts the 50-recipient limit across To, Cc and Bcc", () => {
    const many = (n: number, d: string) =>
      Array.from({ length: n }, (_, i) => `p${i}@${d}.com`)
    expect(
      emailProblem({ ...base, to: many(25, "a"), cc: many(25, "b") }, {})
    ).toBeUndefined()
    expect(
      emailProblem({ ...base, to: many(25, "a"), cc: many(26, "b") }, {})
    ).toBe("too-many")
  })

  it("allows a subject-only email, not an empty one", () => {
    expect(emailProblem({ ...base, bodyHasContent: false }, {})).toBeUndefined()
    expect(
      emailProblem({ ...base, subject: " ", bodyHasContent: false }, {})
    ).toBe("empty")
  })

  it("refuses a subject with a line break", () => {
    expect(
      emailProblem({ ...base, subject: "Hi\r\nBcc: x" }, { hasSubject: true })
    ).toBe("invalid-subject")
  })

  it("never sends while typed recipient text is unresolved", () => {
    expect(emailProblem({ ...base, unresolved: ["cc"] }, {})).toBe(
      "unresolved-recipient"
    )
  })
})

describe("resolvePending", () => {
  it("adds valid typed addresses and flags anything else", () => {
    const lists = { to: ["a@example.com"], cc: [], bcc: [] }
    expect(
      resolvePending(lists, { cc: "c@example.com, A@example.com", bcc: "Ana" })
    ).toEqual({
      lists: {
        to: ["a@example.com"],
        cc: ["c@example.com", "A@example.com"],
        bcc: [],
      },
      unresolved: ["bcc"],
      added: ["cc"],
    })
  })
})

describe("drafts", () => {
  it("round-trip through the draft store's field lists", () => {
    const draft = {
      to: [],
      subject: "",
      body: "<p>x</p>",
      pending: { cc: "ana@exa" },
    }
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

describe("subject rule (server parity)", () => {
  const base = { to: ["a@example.com"], cc: [], bcc: [], bodyHasContent: true }
  it("trims before checking control characters", () => {
    expect(
      emailProblem({ ...base, subject: "Plans\t" }, { hasSubject: true })
    ).toBeUndefined()
    expect(
      emailProblem({ ...base, subject: "Pl\tans" }, { hasSubject: true })
    ).toBe("invalid-subject")
  })
})

it("distinguishes Discord broadcasts from email addresses", () => {
  expect(containsDiscordMassMention("support@here.com")).toBe(false)
  expect(containsDiscordMassMention("user_@here.com")).toBe(false)
  expect(containsDiscordMassMention(".@here")).toBe(true)
  expect(containsDiscordMassMention("ping:@here")).toBe(true)
  expect(containsDiscordMassMention("(@EVERYONE)")).toBe(true)
})
