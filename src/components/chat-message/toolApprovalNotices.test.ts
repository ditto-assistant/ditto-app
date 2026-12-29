import { describe, expect, it, vi } from "vitest"
import type { z } from "zod"
import { ToolApprovalSchema } from "@/api/chatToolApprovals"
import { listDecidableToolApprovals } from "@/api/toolApprovals"
import {
  toolApprovalRefusal,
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
      shownMark: "mark",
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
      shownMark: "mark",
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

  it("tells a closed card, another tool and a failed check apart", () => {
    const t = (text: string) => text
    const kinds = (code?: string) => {
      const refusal = toolApprovalRefusal(t, code)
      return refusal && [refusal.closed, refusal.toolChanged]
    }
    for (const code of [
      "tool_approval_tool_changed",
      "tool_approval_tool_address_changed",
      "tool_approval_tool_options_changed",
      "tool_approval_check_again",
    ])
      expect(kinds(code)).toEqual([false, true])
    for (const code of [
      "tool_approval_tool_unchecked",
      "tool_approval_tool_reconnect",
      "tool_approval_tool_owner_reconnect",
      "tool_approval_not_started",
    ])
      expect(kinds(code)).toEqual([false, false])
    expect(kinds("tool_approval_tool_keeps_changing")).toEqual([true, false])
    expect(kinds("tool_approval_outcome_unknown")).toEqual([true, false])
    expect(kinds("some_other_error")).toBeUndefined()
    expect(kinds()).toBeUndefined()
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
})
