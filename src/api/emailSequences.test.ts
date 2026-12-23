import { describe, expect, it } from "vitest"
import {
  EmailSeqInboxListSchema,
  EmailSeqSendListSchema,
  minuteToClock,
  parseRecipients,
} from "./emailSequences"

describe("parseRecipients", () => {
  it("reads a CSV header and turns other columns into variables", () => {
    const r = parseRecipients(
      'Email,First Name,Company\npat@example.com,Pat,"Example, Inc."\n\nsam@example.com,Sam,'
    )
    expect(r.error).toBeUndefined()
    expect(r.columns).toEqual(["first_name", "company"])
    expect(r.recipients).toEqual([
      {
        email: "pat@example.com",
        vars: { first_name: "Pat", company: "Example, Inc." },
      },
      { email: "sam@example.com", vars: { first_name: "Sam" } },
    ])
  })

  it("accepts a range pasted from a spreadsheet (tabs)", () => {
    const r = parseRecipients("first_name\temail\nPat\tpat@example.com")
    expect(r.recipients).toEqual([
      { email: "pat@example.com", vars: { first_name: "Pat" } },
    ])
  })

  it("refuses a list with no email column", () => {
    expect(parseRecipients("name\nPat").error).toBe("no_email_column")
    expect(parseRecipients("  \n").recipients).toEqual([])
  })

  it("treats a quote inside an unquoted cell as text", () => {
    const r = parseRecipients(
      'email,note,next\npat@example.com,12" laptop,follow up'
    )
    expect(r.recipients[0].vars).toEqual({
      note: '12" laptop',
      next: "follow up",
    })
  })

  it("keeps escaped quotes inside a quoted cell", () => {
    const r = parseRecipients('email,note\npat@example.com,"say ""hi"""')
    expect(r.recipients[0].vars.note).toBe('say "hi"')
  })
})

describe("email sequence schemas", () => {
  it("parses the backend's inbox list, null list included", () => {
    expect(
      EmailSeqInboxListSchema.parse({ inboxes: null, ready: false })
    ).toEqual({ inboxes: [], ready: false })
    const v = EmailSeqInboxListSchema.parse({
      ready: true,
      inboxes: [
        {
          id: "0b8f7a8e-0000-4000-8000-000000000001",
          fromEmail: "omar@outreach.example.com",
          fromName: "Omar",
          status: "active",
          pauseReason: "",
          timezone: "America/Denver",
          dailyCap: 30,
          warmupStartCap: 5,
          warmupDailyIncrease: 2,
          windowStartMinute: 540,
          windowEndMinute: 1020,
          minGapSeconds: 120,
          weekdaysOnly: true,
          lastSentAt: null,
          warmupStartedOn: "2026-12-20",
          ownerUid: "u1",
          googleTokenId: null,
          todayCap: 11,
          sentToday: 3,
          inWindow: true,
        },
      ],
    })
    expect(v.inboxes[0].todayCap).toBe(11)
    expect(v.inboxes[0].lastSentAt).toBeNull()
  })

  it("parses a pending send without the server-only fields", () => {
    const v = EmailSeqSendListSchema.parse({
      sends: [
        {
          id: "s1",
          enrollmentId: "e1",
          inboxId: "i1",
          step: 0,
          status: "pending_approval",
          toEmail: "pat@example.com",
          subject: "Hi",
          body: "Hello",
          createdAt: "2026-12-23T07:00:00Z",
          sentAt: null,
          encVersion: 0,
        },
      ],
    })
    expect(v.sends[0].createdAt).toBeInstanceOf(Date)
    expect(v.sends[0]).not.toHaveProperty("encVersion")
  })
})

describe("minuteToClock", () => {
  it("formats minutes after midnight", () => {
    expect(minuteToClock(540)).toBe("09:00")
    expect(minuteToClock(1005)).toBe("16:45")
    expect(minuteToClock(1440)).toBe("24:00")
  })
})
