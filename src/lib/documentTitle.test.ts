import { describe, expect, it } from "vitest"
import {
  composeDocumentTitle,
  DEFAULT_DOCUMENT_TITLE,
  shellDocumentTitle,
} from "./documentTitle"

const base = {
  headerTitle: "",
  settingsTabTitle: "",
  settingsLabel: "Settings",
} as const

describe("composeDocumentTitle", () => {
  it("joins the view names, most specific first, and ends with Ditto", () => {
    expect(composeDocumentTitle(["Connectors", "Settings"])).toBe(
      "Connectors · Settings · Ditto"
    )
  })

  it("keeps the default title when nothing names the view", () => {
    expect(composeDocumentTitle([])).toBe(DEFAULT_DOCUMENT_TITLE)
    expect(composeDocumentTitle(["", "  ", undefined, null])).toBe(
      DEFAULT_DOCUMENT_TITLE
    )
  })

  it("drops a part that repeats the one before it", () => {
    expect(composeDocumentTitle(["Settings", "Settings"])).toBe(
      "Settings · Ditto"
    )
    expect(composeDocumentTitle(["Ditto"])).toBe("Ditto")
  })
})

describe("shellDocumentTitle", () => {
  it("names a chat by its agent or thread", () => {
    expect(
      shellDocumentTitle({
        ...base,
        surface: "chat",
        headerTitle: "Marathon training",
      })
    ).toBe("Marathon training · Ditto")
  })

  it("names the Settings tab and Settings", () => {
    expect(
      shellDocumentTitle({
        ...base,
        surface: "settings",
        headerTitle: "Settings",
        settingsTabTitle: "Connectors",
      })
    ).toBe("Connectors · Settings · Ditto")
  })

  it("names the Library tab and the Library", () => {
    expect(
      shellDocumentTitle({
        ...base,
        surface: "files",
        headerTitle: "Library",
        libraryTabLabel: "Folders",
      })
    ).toBe("Folders · Library · Ditto")
  })

  it("names Memories under /files with its translated label", () => {
    expect(
      shellDocumentTitle({
        ...base,
        surface: "files",
        headerTitle: "Memories",
        memoriesLabel: "Memorias",
      })
    ).toBe("Memorias · Ditto")
  })

  it("names the open memory subject before Memories", () => {
    expect(
      shellDocumentTitle({
        ...base,
        surface: "memories",
        headerTitle: "Memories",
        subjectName: "Omar",
      })
    ).toBe("Omar · Memories · Ditto")
    expect(
      shellDocumentTitle({
        ...base,
        surface: "memories",
        headerTitle: "Memories",
      })
    ).toBe("Memories · Ditto")
  })

  it("names other surfaces by their header", () => {
    expect(
      shellDocumentTitle({ ...base, surface: "new-chat", headerTitle: "Chats" })
    ).toBe("Chats · Ditto")
  })
})
