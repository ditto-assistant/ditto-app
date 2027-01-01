import { describe, expect, it } from "vitest"
import type { TodoEvent } from "@/api/todos"
import { todoEventActor, todoEventText, todoEventTime } from "./todoEvent"

const t = (text: string, vars: Record<string, string> = {}) =>
  text.replace(/\{\{(\w+)\}\}/g, (_, key: string) => vars[key])
const event = (over: Partial<TodoEvent>): TodoEvent => ({
  at: "2026-12-24T07:39:21Z",
  field: "created",
  ...over,
})

describe("todoEventText", () => {
  it.each([
    ["created", "", "user", "Created this to-do"],
    ["created", "", "agent", "Created this to-do with an agent"],
    ["created", "", "extracted", "Found this to-do in a memory"],
    ["status", "open", "doing", "Changed status from To do to In progress"],
    ["status", "done", "dropped", "Changed status from Done to Won’t do"],
    ["priority", "3", "1", "Changed priority from Medium to Highest"],
    ["project", "LIFE-1", "WORK-4", "Changed the key from LIFE-1 to WORK-4"],
    ["due", "", "2026-12-25", "Set the due date"],
    ["due", "2026-12-25", "2026-12-26", "Changed the due date"],
    ["due", "2026-12-25", "", "Removed the due date"],
    ["parent", "", "raw-parent-id", "Added a parent to-do"],
    ["parent", "raw-parent-id", "raw-other-id", "Changed the parent to-do"],
    ["parent", "raw-parent-id", "", "Removed the parent to-do"],
    ["title", "", "", "Edited the title"],
    ["notes", "", "", "Edited the description"],
    ["title_and_notes", "", "", "Edited the title and description"],
    ["assignee", "raw-a", "raw-b", "Updated this to-do"],
  ])("%s: %s → %s", (field, from, to, text) => {
    expect(todoEventText(event({ field, from, to }), t)).toBe(text)
  })
  // Noon UTC is the same day in every zone tests run in.
  it.each([
    ["", "2026-01-09T12:00:00Z", "Set the due date to Jan 9, 2026"],
    [
      "2026-01-09T12:00:00Z",
      "2026-01-02T12:00:00Z",
      "Changed the due date from Jan 9, 2026 to Jan 2, 2026",
    ],
    ["2026-01-09T12:00:00Z", "2026-01-09T13:00:00Z", "Changed the due date"],
    ["2026-01-09T12:00:00Z", "", "Removed the due date"],
  ])("due times: %s → %s", (from, to, text) => {
    expect(todoEventText(event({ field: "due", from, to }), t)).toBe(text)
  })
  it("reads events whose empty ends the server left out", () => {
    expect(todoEventText(event({ field: "due", to: "2026-12-25" }), t)).toBe(
      "Set the due date"
    )
  })
})

describe("todoEventActor", () => {
  it("names the viewer, a member, and an actor without a name", () => {
    const actor = (over: Partial<TodoEvent>) =>
      todoEventActor(event(over), "me-uid", t)
    expect(actor({ actorUid: "me-uid", actorName: "Maya" })).toBe("You")
    expect(actor({ actorUid: "sam-uid", actorName: "Sam Lee" })).toBe("Sam Lee")
    expect(actor({ actorUid: "sam-uid" })).toBe("Someone")
    expect(actor({ actorUid: "me-uid", via: "agent" })).toBe(
      "You, with an agent"
    )
    expect(
      actor({ actorUid: "sam-uid", actorName: "Sam Lee", via: "agent" })
    ).toBe("Sam Lee, with an agent")
    expect(actor({ to: "extracted" })).toBe("Ditto")
    expect(actor({ to: "user" })).toBeUndefined()
  })
})

describe("todoEventTime", () => {
  it("leaves out seconds and refuses an unreadable date", () => {
    expect(todoEventTime("2026-12-24T07:39:21Z")).not.toContain(":21")
    expect(todoEventTime("nope")).toBeUndefined()
    expect(todoEventTime()).toBeUndefined()
  })
})
