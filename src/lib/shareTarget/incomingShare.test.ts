import { flush } from "solid-js"
import { afterEach, describe, expect, it } from "vitest"
import {
  dismissIncomingShare,
  enqueueIncomingShare,
  handOffSharedAttachments,
  type IncomingShare,
  incomingShares,
  incomingShareText,
  normalizeSharedFields,
  resetIncomingSharesForTest,
  sharedAttachmentHandoff,
  takeSharedAttachments,
} from "./incomingShare"

const share = (overrides: Partial<IncomingShare> = {}): IncomingShare => ({
  id: "share-1",
  source: "android",
  files: [],
  skippedFiles: 0,
  ...overrides,
})

afterEach(() => resetIncomingSharesForTest())

describe("incomingShareText", () => {
  it("keeps a page title and its link once each", () => {
    expect(
      incomingShareText({
        title: "Ditto launch",
        url: "https://heyditto.ai/blog/launch",
      })
    ).toBe("Ditto launch\nhttps://heyditto.ai/blog/launch")
  })

  it("does not repeat a link or title the text already contains", () => {
    expect(
      incomingShareText({
        title: "Ditto launch",
        text: "Ditto launch https://heyditto.ai/blog/launch",
        url: "https://heyditto.ai/blog/launch",
      })
    ).toBe("Ditto launch https://heyditto.ai/blog/launch")
  })

  it("is empty for a files-only share", () => {
    expect(incomingShareText({})).toBe("")
  })
})

describe("normalizeSharedFields", () => {
  it("moves a bare link out of the text field (Chrome on Android)", () => {
    expect(
      normalizeSharedFields({ text: " https://example.com/a ", url: "" })
    ).toEqual({
      title: undefined,
      text: undefined,
      url: "https://example.com/a",
    })
  })

  it("leaves prose that contains a link as text", () => {
    expect(
      normalizeSharedFields({ text: "read this https://example.com/a" })
    ).toEqual({
      title: undefined,
      text: "read this https://example.com/a",
      url: undefined,
    })
  })
})

describe("incoming share queue", () => {
  it("queues each share once and drops empty shares", () => {
    enqueueIncomingShare(share({ text: "hello" }))
    enqueueIncomingShare(share({ text: "hello" }))
    enqueueIncomingShare(share({ id: "empty" }))
    flush()
    expect(incomingShares().map((item) => item.id)).toEqual(["share-1"])
    dismissIncomingShare("share-1")
    flush()
    expect(incomingShares()).toEqual([])
  })
})

describe("shared attachment handoff", () => {
  it("gives its files to exactly one taker", () => {
    const file = new File(["x"], "photo.png", { type: "image/png" })
    handOffSharedAttachments("uid-1", "thread-1", [file])
    flush()
    const seq = sharedAttachmentHandoff()!.seq
    expect(takeSharedAttachments(seq)?.files).toEqual([file])
    // A second composer reacting in the same flush must not get them too.
    expect(takeSharedAttachments(seq)).toBeNull()
    flush()
    expect(sharedAttachmentHandoff()).toBeNull()
  })

  it("ignores a stale sequence once a newer handoff replaced it", () => {
    handOffSharedAttachments("uid-1", "thread-1", [new File(["a"], "a.txt")])
    flush()
    const stale = sharedAttachmentHandoff()!.seq
    handOffSharedAttachments("uid-1", "thread-2", [new File(["b"], "b.txt")])
    flush()
    expect(takeSharedAttachments(stale)).toBeNull()
    expect(sharedAttachmentHandoff()?.draftThreadId).toBe("thread-2")
  })

  it("does nothing without files", () => {
    handOffSharedAttachments("uid-1", "thread-1", [])
    flush()
    expect(sharedAttachmentHandoff()).toBeNull()
  })
})
