import { describe, expect, it, vi } from "vitest"
import type { z } from "zod"
import { ToolApprovalSchema } from "@/api/chatToolApprovals"
import { listDecidableToolApprovals } from "@/api/toolApprovals"
import {
  approvedOnCardOnly,
  rememberToolApprovalAnswer,
  toolApprovalAnswer,
  visibleToolHost,
  visibleToolText,
} from "./toolApprovalNotices"

const api = vi.hoisted(() => ({ get: vi.fn() }))
vi.mock("@/lib/fetchDittoAPI", async (original) => ({
  ...(await original<typeof import("@/lib/fetchDittoAPI")>()),
  fetchDittoAPIOrThrow: api.get,
}))

const char = (code: number) => String.fromCodePoint(code)

describe("why an approved call did not run", () => {
  it("reads the reason from the server's row", () => {
    const row = {
      id: "a",
      status: "pending",
      toolName: "notes__create_note",
      note: "server sentence",
      noteCode: "tool_approval_tool_address_changed",
      toolHost: "notes.example",
      toolDescription: "Create a note",
    }
    expect(ToolApprovalSchema.parse(row)).toMatchObject(row)
    // An older server sends none of them, and a wrong type never hides a card.
    const { note: _n, noteCode: _c, toolHost: _h, ...older } = row
    expect(ToolApprovalSchema.parse(older).noteCode).toBeUndefined()
    expect(
      ToolApprovalSchema.parse({ ...row, noteCode: 7, toolHost: null })
    ).toMatchObject({ id: "a", noteCode: undefined, toolHost: null })
  })

  it("reads the same reason from the notifications' list", async () => {
    const approval = {
      id: "a",
      status: "pending",
      toolName: "notes__create_note",
      note: "server sentence",
      noteCode: "tool_approval_tool_changed",
    }
    api.get.mockImplementation(async (_url: unknown, schema: z.ZodType) =>
      schema.parse({
        approvals: [approval, { ...approval, id: "b", noteCode: 7 }],
      })
    )
    const [reopened, unreadable] = await listDecidableToolApprovals()
    expect(reopened).toMatchObject(approval)
    expect(unreadable).toMatchObject({ id: "b", noteCode: undefined })
  })

  it("allows a call away from its card only while its tool is the same", () => {
    const after = (code?: string, noteCode?: string) => {
      rememberToolApprovalAnswer("u", "card", code)
      return approvedOnCardOnly("u", "card", { status: "pending", noteCode })
    }
    expect(after()).toBe(false)
    expect(after("some_other_error")).toBe(false)
    expect(after("tool_approval_tool_unchecked")).toBe(false)
    expect(after("tool_approval_tool_reconnect")).toBe(false)
    for (const code of [
      "tool_approval_tool_changed",
      "tool_approval_tool_address_changed",
      "tool_approval_tool_options_changed",
      "tool_approval_check_again",
      "tool_approval_tool_keeps_changing",
    ])
      expect(after(code)).toBe(true)
    // What the server keeps on the card counts, whatever was answered last.
    expect(
      after("tool_approval_tool_unchecked", "tool_approval_tool_changed")
    ).toBe(true)
    expect(after(undefined, "a_later_code")).toBe(true)
    rememberToolApprovalAnswer("u", "card", undefined)
  })

  it("removes characters nobody can see and keeps line breaks", () => {
    const hidden = [0x202e, 0x2066, 0x200b, 0x200f, 0xfeff, 0x3164, 0xe0041, 0]
    for (const code of hidden)
      expect(visibleToolText(`a${char(code)}b`)).toBe("ab")
    expect(visibleToolText("one\r\ntwo\tthree\n")).toBe("one\ntwo\tthree")
    expect(visibleToolText(`one${char(0x2028)}two`)).toBe("one\ntwo")
    expect(visibleToolText("メモを作成 🗒")).toBe("メモを作成 🗒")
    expect(visibleToolText(undefined)).toBe("")
  })

  it("shows a host in the form it is reached at", () => {
    expect(visibleToolHost("Notes.Example")).toBe("notes.example")
    expect(visibleToolHost("bücher.example")).toBe("xn--bcher-kva.example")
    expect(visibleToolHost(" notes\n.example ")).toBe("notes.example")
    expect(visibleToolHost("::1")).toBe("[::1]")
    expect(visibleToolHost("192.0.2.1")).toBe("192.0.2.1")
    expect(visibleToolHost("not a host é %")).toMatch(/^[\x21-\x7e]+$/)
    expect(visibleToolHost("")).toBe("")
  })

  it("keeps a limited number of answers, the latest ones", () => {
    const code = "tool_approval_tool_unchecked"
    for (let i = 0; i <= 200; i++)
      rememberToolApprovalAnswer("u", `card-${i}`, code)
    expect(toolApprovalAnswer("u", "card-0")).toBeUndefined()
    expect(toolApprovalAnswer("u", "card-1")?.code).toBe(code)
    expect(toolApprovalAnswer("u", "card-200")?.code).toBe(code)
    expect(toolApprovalAnswer("someone-else", "card-200")).toBeUndefined()
  })
})
