import { describe, expect, it } from "vitest"
import { ToolApprovalSchema } from "@/api/chatToolApprovals"
import {
  rememberToolApprovalAnswer,
  toolApprovalAnswer,
  toolApprovalCheck,
  visibleToolHost,
  visibleToolText,
} from "./toolApprovalNotices"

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

  it("asks for a new check only when the tool may be different", () => {
    const row = { status: "pending" }
    const after = (code: string) => {
      rememberToolApprovalAnswer("u", "card", code)
      return toolApprovalCheck("u", "card", row)
    }
    for (const code of [
      "tool_approval_tool_changed",
      "tool_approval_tool_address_changed",
      "tool_approval_tool_options_changed",
      "tool_approval_check_again",
    ])
      expect(after(code)).toEqual({ host: "", description: "" })
    for (const code of [
      "tool_approval_tool_unchecked",
      "tool_approval_tool_reconnect",
    ])
      expect(after(code)).toBeUndefined()
    // What the server keeps on the card counts, also after such an answer and
    // for a code from a later version.
    for (const noteCode of ["tool_approval_tool_changed", "a_later_code"])
      expect(
        toolApprovalCheck("u", "card", {
          ...row,
          noteCode,
          toolHost: "bücher.example",
          toolDescription: "Create a note",
        })
      ).toEqual({
        host: "xn--bcher-kva.example",
        description: "Create a note",
      })
    rememberToolApprovalAnswer("u", "card", undefined)
    expect(toolApprovalCheck("u", "card", row)).toBeUndefined()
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
    const row = { status: "pending" }
    const code = "tool_approval_tool_unchecked"
    for (let i = 0; i <= 200; i++)
      rememberToolApprovalAnswer("u", `card-${i}`, code, row)
    expect(toolApprovalAnswer("u", "card-0", row)).toBeUndefined()
    expect(toolApprovalAnswer("u", "card-1", row)).toBe(code)
    expect(toolApprovalAnswer("u", "card-200", row)).toBe(code)
    expect(toolApprovalAnswer("someone-else", "card-200", row)).toBeUndefined()
  })
})
