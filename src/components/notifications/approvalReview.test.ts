import { describe, expect, it } from "vitest"
import {
  type ApprovalReview,
  originFields,
  readableName,
  reviewFields,
  reviewTitle,
  type ReviewValue,
  shortFields,
  valueFields,
  whoAsked,
} from "./approvalReview"

const t = ((text: string, values?: Record<string, unknown>) =>
  text.replace(/\{\{(\w+)\}\}/g, (_, key) =>
    String(values?.[key] ?? "")
  )) as never

const flag: ApprovalReview = {
  toolName: "backroom__update_feature_flag",
  toolTitle: "backroom: update feature flag",
  surface: "inference_endpoint",
  arguments: {
    flag: "smart_replies",
    enabled: true,
    rolloutPercent: 100,
    asked_by: "omar",
    note: "",
    targeting: { plans: ["pro", "team"], excludeUserIDs: null },
  },
}

const plain = (value: ReviewValue): unknown =>
  value.kind === "text"
    ? value.text
    : value.kind === "list"
      ? value.items.map(plain)
      : Object.fromEntries(value.fields.map((f) => [f.label, plain(f.value)]))
const asObject = (fields: { label: string; value: ReviewValue }[]) =>
  plain({ kind: "group", fields })

describe("readableName", () => {
  it.each([
    ["askedBy", "Asked by"],
    ["asked_by", "Asked by"],
    ["asked-by", "Asked by"],
    ["ASKED_BY", "Asked by"],
    ["userID", "User ID"],
    ["userIDs", "User IDs"],
    ["callbackUrl", "Callback URL"],
    ["HTMLBody", "HTML body"],
    ["rolloutPercent", "Rollout percent"],
    ["名前", "名前"],
    ["_", "_"],
  ])("%s reads as %s", (name, label) => {
    expect(readableName(name)).toBe(label)
  })
})

describe("the values of a held call", () => {
  it("shows every value as words, nested ones too", () => {
    expect(asObject(reviewFields(flag, t))).toEqual({
      Flag: "smart_replies",
      Enabled: "Yes",
      "Rollout percent": "100",
      "Asked by": "omar",
      Note: "Empty",
      Targeting: { Plans: ["pro", "team"], "Exclude user IDs": "None" },
    })
  })

  it("opens JSON inside a string and leaves other text exactly as it is", () => {
    expect(
      asObject(
        valueFields(
          { payload: '{"askedBy":"omar"}', code: "{not json", gap: "  a\n b" },
          t
        )
      )
    ).toEqual({
      Payload: { "Asked by": "omar" },
      Code: "{not json",
      Gap: "  a\n b",
    })
  })

  it("keeps the exact time beside a readable one", () => {
    const [{ value }] = valueFields({ startAt: "2026-12-30T08:35:00Z" }, t)
    expect(value).toMatchObject({ exact: "2026-12-30T08:35:00Z" })
    expect(plain(value)).not.toContain("T08")
  })

  it("keeps a closed card short and says that there is more", () => {
    const { fields, more } = shortFields(flag, t)
    expect(fields.map((field) => field.label)).toEqual([
      "Flag",
      "Enabled",
      "Rollout percent",
      "Asked by",
    ])
    expect(more).toBe(true)
    expect(shortFields({ ...flag, arguments: { flag: "a" } }, t).more).toBe(
      false
    )
  })

  it("keeps a value when a blank one reads the same", () => {
    const { fields } = shortFields(
      { ...flag, arguments: { asked_by: "", askedBy: "omar" } },
      t
    )
    expect(fields.map(({ value }) => plain(value))).toContain("omar")
  })

  const reply = {
    ...flag,
    toolName: "googlesuper__reply_to_thread",
    toolTitle: "Google: reply to thread",
    arguments: {
      is_html: false,
      message_body: "Hi Sam,\n\nThank you for these reports.",
      recipient_email: "sam@example.com",
      cc: ["a@example.com"],
      bcc: ["b@example.com"],
      extra_recipients: ["c@example.com"],
      thread_id: "1a2d40",
    },
  } as unknown as ApprovalReview

  it("puts who gets a message and its words before the rest", () => {
    const { fields, more } = shortFields(reply, t)
    expect(fields.map(({ label }) => label)).toEqual([
      "Recipient email",
      "CC",
      "BCC",
      "Extra recipients",
      "Message body",
    ])
    expect(more).toBe(true)
    // The open card still has every value.
    expect(reviewFields(reply, t)).toHaveLength(7)
  })

  it("keeps the thread when nothing else says who gets the message", () => {
    const { message_body, thread_id } = reply.arguments as Record<
      string,
      unknown
    >
    const only = { ...reply, arguments: { thread_id, message_body } }
    expect(shortFields(only, t).fields.map(({ label }) => label)).toEqual([
      "Message body",
      "Thread ID",
    ])
  })

  it("shows a described send in its own words", () => {
    const send = {
      ...flag,
      arguments: { chat_id: "991" },
      presentation: {
        provider: "gmail",
        to: ["sam@example.com"],
        subject: "Friday",
        body: "<p>Hi</p><p>See you<br>then</p>",
        bodyFormat: "html",
      },
    } as unknown as ApprovalReview
    expect(asObject(reviewFields(send, t))).toMatchObject({
      To: "sam@example.com",
      Subject: "Friday",
      Message: "Hi\nSee you\nthen",
    })
  })
})

describe("the question and who asks it", () => {
  it("names the action and its app", () => {
    expect(reviewTitle(flag, t)).toBe("Update feature flag in Backroom?")
    expect(
      reviewTitle({ toolName: "notion__delete_page", toolTitle: "" }, t)
    ).toBe("Delete page in Notion?")
    expect(
      reviewTitle({ toolName: "send_email", toolTitle: "Send an email" }, t)
    ).toBe("Send an email?")
    expect(
      reviewTitle(
        {
          toolName: "googlesuper__reply_to_thread",
          toolTitle: "Google: reply to thread",
        },
        t
      )
    ).toBe("Reply to thread in Google?")
  })

  it("prefers the agent, then the program, then the workflow", () => {
    const by = {
      agent: "Release bot",
      client: "Claude Code",
      workflow: "Nightly",
      session: "Ship it",
      endpoint: "Team router",
    }
    const named = (requestedBy: ApprovalReview["requestedBy"]) =>
      whoAsked({ ...flag, requestedBy }, t)
    expect(named(by)).toMatchObject({
      name: "Release bot",
      where: ["Ship it", "Nightly", "via Team router"],
    })
    expect(named({ ...by, agent: null }).name).toBe("Claude Code")
    expect(named({ workflow: "Nightly" })).toMatchObject({
      name: "Nightly",
      kind: "workflow",
    })
  })

  it("does not guess when nothing was recorded", () => {
    expect(whoAsked(flag, t).name).toBe("An agent")
    expect(whoAsked({ ...flag, endpointId: "e1" }, t).where).toEqual([
      "via one of your endpoints",
    ])
    expect(whoAsked({ ...flag, surface: "chat" }, t).name).toBe("Ditto")
  })

  it("lists where the call came from in the open card", () => {
    expect(
      asObject(originFields({ ...flag, requestedBy: { client: "Codex" } }, t))
    ).toEqual({ "Asked from": "Codex", Tool: "backroom__update_feature_flag" })
  })
})
