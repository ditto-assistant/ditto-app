import { describe, expect, it } from "vitest"
import {
  CHATGPT_WINDOW,
  chatgptElements,
  CLAUDE_WINDOW,
  claudeElements,
  GROK_WINDOW,
  grokElements,
} from "./chatList.fixtures"
import { findChat, isOpen, readChats } from "./chatList"
import { readFields } from "./messageField"
import { keepChosen, openChatGroup, type OpenChats } from "./openChatView"

const short = (list: ReturnType<typeof readChats>) =>
  list.rows.map(({ name, section, project }) =>
    [project ? "project" : "chat", name, section].join("|")
  )

describe("reading the chats an AI app lists", () => {
  it("reads Claude's projects and chats, and which is open", () => {
    const list = readChats(claudeElements(), CLAUDE_WINDOW)
    expect(list.open).toBe("Project two")
    expect(short(list)).toEqual([
      "project|Project one|Pinned",
      "project|Project two|Pinned",
      "project|Project three|Pinned",
      "chat|Chat one|No folder",
      "chat|Chat two|No folder",
    ])
  })

  it("reads Grok Bot's bots without their messages", () => {
    const list = readChats(grokElements(), GROK_WINDOW)
    expect(list.open).toBe("Grok Bot")
    expect(short(list)).toEqual([
      "chat|Grok Bot|",
      "chat|Bot one|",
      "chat|Bot four|",
      "chat|Bot 7|",
    ])
    expect(JSON.stringify(list)).not.toContain("Preview")
  })

  it("reads ChatGPT's chats by the names people see", () => {
    const list = readChats(chatgptElements(), CHATGPT_WINDOW)
    // Not in view in the list, and not the heading of an answer.
    expect(list.open).toBe("Plan the winter trip")
    expect(short(list)).toEqual([
      "chat|Ads|Pinned",
      "chat|Posting|Pinned",
      "chat|Order the roof|garden-shed",
      "chat|Pick a paint|garden-shed",
    ])
  })

  it("finds one box to write in, not a form that is scrolled away", () => {
    for (const [elements, window] of [
      [claudeElements(), CLAUDE_WINDOW],
      [grokElements(), GROK_WINDOW],
      [chatgptElements(), CHATGPT_WINDOW],
    ] as const)
      expect(readFields(elements, window)).toHaveLength(1)
  })

  it("keeps commas in names, and names that look like the app's own", () => {
    const list = readChats(
      claudeElements((label) =>
        label
          .replace("Project one", "Paris, Rome, Running")
          .replace("Chat two", "New logo ideas")
      ),
      CLAUDE_WINDOW
    )
    expect(list.rows[0].name).toBe("Paris, Rome, Running")
    expect(list.rows[4].name).toBe("New logo ideas")
  })

  it("tells chats with one name apart by their order", () => {
    const list = readChats(
      claudeElements((label) => label.replace("Chat two", "Chat one")),
      CLAUDE_WINDOW
    )
    const [, second] = list.rows.filter((row) => row.name === "Chat one")
    expect(findChat(list, second)?.token).toBe("s1:38")
    expect(isOpen({ ...list, open: "Chat one" }, second)).toBe(false)
  })

  it("makes nothing of an app it cannot read", () => {
    const nothing = { open: "", rows: [] }
    expect(readChats(undefined, CLAUDE_WINDOW)).toEqual(nothing)
    expect(readChats([{ role: "AXWindow" }], CLAUDE_WINDOW)).toEqual(nothing)
  })
})

describe("the bar's list of conversations", () => {
  const claude = { id: "/Applications/Claude.app", name: "Claude" }
  const { open, rows } = readChats(claudeElements(), CLAUDE_WINDOW)
  const listed: OpenChats = { appId: claude.id, open, chats: rows }
  const shown = (from: OpenChats | null) =>
    openChatGroup(claude as never, "hi", [], from).map(({ rows: all }) =>
      all.map(({ key, title, kind }) => `${key} ${title} ${kind}`)
    )

  it("names the open one first and the others after it", () => {
    expect(shown(listed)).toEqual([
      ["open-chat:current Project two Claude", "open-chat:new New chat Claude"],
      [
        "open-chat:chat:0:Project one Project one Project",
        "open-chat:chat:0:Project three Project three Project",
        "open-chat:chat:0:Chat one Chat one Claude",
        "open-chat:chat:0:Chat two Chat two Claude",
      ],
    ])
  })

  it("does not use another app's list", () => {
    expect(shown({ ...listed, appId: "/Applications/Slack.app" })).toEqual(
      shown(null)
    )
    expect(shown(null)[0][0]).toContain("Current conversation")
  })
})

describe("a list that changes while a chat is chosen", () => {
  const chat = (name: string) => ({ name, section: "", project: false, nth: 0 })
  const before = { appId: "a", open: "", chats: [chat("One"), chat("Two")] }
  const after = { appId: "a", open: "One", chats: [chat("One")] }

  it("keeps the chosen one, and nothing else that is gone", () => {
    const names = (list: OpenChats) => list.chats.map(({ name }) => name)
    expect(names(keepChosen(after, before, "chat:0:Two"))).toEqual([
      "One",
      "Two",
    ])
    expect(keepChosen(after, before, "current")).toBe(after)
    expect(keepChosen(after, before, "chat:0:One")).toBe(after)
    expect(keepChosen({ ...after, appId: "b" }, before, "chat:0:Two")).toEqual({
      ...after,
      appId: "b",
    })
  })
})
