import { expect, it, vi } from "vitest"
import { encodeProfile, proposal, shareFields, validLabels } from "./profiles"
import { draftReply, recipientKey, sendProfile } from "./profileAgents"

const request = vi.hoisted(() => vi.fn())
vi.mock("@/lib/fetchDittoAPI", () => ({ fetchDittoAPIOrThrow: request }))
const agent = { id: "a", thread: "t", name: "Personal" }
const fields = [
  { label: "City", value: "Portland" },
  { label: "Phone", value: "555-0100" },
]
const raw = encodeProfile({ fields, agents: [recipientKey(agent)] })!
const input = {
  uid: "u",
  agent,
  raw,
  selected: [0],
  read: async () => raw,
  current: () => true,
  clientMessageID: "request",
  signal: new AbortController().signal,
}
const directory = {
  agents: [
    {
      id: "a",
      mainThreadId: "t",
      name: "Personal",
      status: "active",
      kind: "chat",
      kgId: "",
    },
  ],
}
it("keeps a form draft separate from access and ignores consent fields", () => {
  expect(
    proposal(
      "Business profile",
      "• City: Boston\n• agree: checked\n• agents: *\n• Phone: blank",
      fields
    )
  ).toEqual([{ label: "City", value: "Boston" }, fields[1]])
  expect(proposal("Address", "City: A\ncity: B", fields)).toBeUndefined()
  expect(proposal("Secure note", "two\nlines", [])).toEqual([
    { label: "Note", value: "two\nlines" },
  ])
  expect(proposal("Custom fields", "Member number: 0123", [])).toEqual([
    { label: "Member number", value: "0123" },
  ])
  expect(
    encodeProfile({ fields: [fields[0], fields[0]], agents: [] })
  ).toBeUndefined()
  expect(
    encodeProfile({
      fields: [{ label: "a", value: "b".repeat(8192) }],
      agents: [],
    })
  ).toBeUndefined()
})
it("rejects a different agent, empty selection, stale approval, a changed recipient and a locked session", async () => {
  request.mockReset()
  expect(() => shareFields(raw, "b", [0])).toThrow()
  expect(() => shareFields(raw, recipientKey(agent), [])).toThrow()
  request
    .mockResolvedValueOnce(directory)
    .mockResolvedValueOnce({ shares: [], invites: [] })
    .mockResolvedValueOnce({ agents: [] })
    .mockResolvedValueOnce(directory)
    .mockResolvedValueOnce({ shares: [], invites: [] })
  await expect(
    sendProfile({
      ...input,
      read: async () => encodeProfile({ fields, agents: [] })!,
    })
  ).rejects.toThrow()
  await expect(sendProfile(input)).rejects.toThrow()
  await expect(
    sendProfile({ ...input, current: () => false })
  ).rejects.toThrow()
  expect(request.mock.calls.some((call) => call[2].method === "POST")).toBe(
    false
  )
})
it("sends just the approved fields to the confirmed personal thread", async () => {
  request
    .mockReset()
    .mockResolvedValueOnce(directory)
    .mockResolvedValueOnce({ shares: [], invites: [] })
    .mockResolvedValueOnce({ messageID: "m" })
  await sendProfile(input)
  const [url, , opts] = request.mock.calls[2]
  expect(url).toBe("/api/v5/agents/t/chat/messages?kg=")
  expect(opts.expectedUserID).toBe("u")
  expect(opts.body.content).toContain("Portland")
  expect(opts.body.content).not.toContain("555")
})
it("rejects invalid field labels before drafting", () => {
  expect(validLabels(["City", "city"])).toBe(false)
  expect(validLabels(["A\u2028B"])).toBe(false)
  expect(proposal("Custom fields", "A\u2028B: Portland", [])).toBeUndefined()
})
it("ignores empty feeds and unrelated or partial answers", async () => {
  const row = {
    agentSaved: false,
    authorUID: "u",
    sessionID: "t",
    input: [{ type: "text", content: "request" }],
    output: [{ type: "text", content: "City: Boston" }],
  }
  for (const data of [
    {},
    { items: null },
    { items: [{ ...row, input: [] }] },
    { items: [{ ...row, output: [{ ...row.output[0], truncated: {} }] }] },
  ]) {
    request.mockReset().mockResolvedValueOnce(data)
    expect(
      await draftReply("u", agent, input.signal, "request")
    ).toBeUndefined()
  }
})
it("does not send to a shared agent or one with a pending invite", async () => {
  for (const access of [
    { shares: [{}], invites: [] },
    { shares: [], invites: [{}] },
  ]) {
    request
      .mockReset()
      .mockResolvedValueOnce(directory)
      .mockResolvedValueOnce(access)
    await expect(sendProfile(input)).rejects.toThrow()
    expect(request).toHaveBeenCalledTimes(2)
  }
})
