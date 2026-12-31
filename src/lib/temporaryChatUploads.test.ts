import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"

const deleteMock = vi.fn()
vi.mock("@/api/temporaryUploads", () => ({
  deleteTemporaryUploads: (...args: unknown[]) => deleteMock(...args),
}))

const {
  discardTemporaryUploads,
  endAllTemporaryChatSessions,
  endTemporaryChatSession,
  markTemporaryChatTabLiveForTests,
  pendingTemporaryUploadsForTests,
  resetTemporaryChatTabForTests,
  startTemporaryChatHeartbeat,
} = await import("./temporaryChatUploads")
const {
  beginTemporaryChatTurn,
  clearTemporaryChats,
  createTemporaryChat,
  findTemporaryChat,
  hydrateTemporaryChats,
  recordTemporaryChatUploads,
  removeTemporaryChat,
  resetTemporaryChatsForTests,
  sweepExpiredTemporaryChats,
} = await import("./temporaryChats")

const KEY = "user-1/attachments/temporary/zebra.png"

/** A chat whose one turn sent an image and a Markdown file. */
function chatWithUploads(): string {
  const chat = createTemporaryChat()
  beginTemporaryChatTurn(chat.id, [
    { type: "text", content: "what is this?" },
    { type: "image", content: `https://content/${KEY}?sig` },
    {
      type: "text/markdown",
      content: "https://content/user-1/attachments/temporary/n.md?sig",
      originalFilename: "n.md",
    },
  ])
  recordTemporaryChatUploads(chat.id, [
    KEY,
    "user-1/attachments/temporary/n.md",
  ])
  return chat.id
}

describe("ending a temporary chat session (DITTO-2661)", () => {
  beforeEach(() => {
    localStorage.clear()
    resetTemporaryChatTabForTests("tab-me")
    resetTemporaryChatsForTests()
    hydrateTemporaryChats("user-1")
    deleteMock.mockReset()
    deleteMock.mockResolvedValue({ deleted: 2, pending: 0 })
  })
  afterEach(() => resetTemporaryChatsForTests())

  it("deletes the session's uploads and drops their links from the transcript", async () => {
    const chatID = chatWithUploads()

    await endTemporaryChatSession(chatID)

    expect(deleteMock).toHaveBeenCalledWith(
      [KEY, "user-1/attachments/temporary/n.md"],
      { expectedUserID: "user-1", keepalive: false }
    )
    const chat = findTemporaryChat(chatID)!
    expect(chat.uploads).toEqual([])
    const message = chat.messages[0]!
    // The words stay; no link to a deleted file stays on disk or on screen.
    expect(message.input).toEqual([{ type: "text", content: "what is this?" }])
    expect(message.attachmentsRemoved).toBe(true)
    expect(
      localStorage.getItem("ditto:v2-temporary-chats:user-1")
    ).not.toContain("attachments/temporary")
    expect(pendingTemporaryUploadsForTests("user-1")).toEqual([])
  })

  it("keeps a delete that failed and retries it on the next end", async () => {
    const chatID = chatWithUploads()
    deleteMock.mockResolvedValueOnce(new Error("offline"))

    await endTemporaryChatSession(chatID)
    expect(pendingTemporaryUploadsForTests("user-1")).toHaveLength(2)

    await endAllTemporaryChatSessions()
    expect(deleteMock).toHaveBeenLastCalledWith(
      [KEY, "user-1/attachments/temporary/n.md"],
      { expectedUserID: "user-1", keepalive: false }
    )
    expect(pendingTemporaryUploadsForTests("user-1")).toEqual([])
  })

  // The server refuses more than 100 keys at once rather than drop some.
  it("sends a long list of uploads in batches the server accepts", async () => {
    const chat = createTemporaryChat()
    const keys = Array.from(
      { length: 150 },
      (_, index) => `user-1/attachments/temporary/${index}.png`
    )
    recordTemporaryChatUploads(chat.id, keys)

    await endTemporaryChatSession(chat.id)

    expect(deleteMock).toHaveBeenCalledTimes(2)
    expect(deleteMock.mock.calls[0]![0]).toHaveLength(100)
    expect(deleteMock.mock.calls[1]![0]).toHaveLength(50)
    expect(deleteMock.mock.calls[1]![0]).toEqual(keys.slice(100))
    expect(pendingTemporaryUploadsForTests("user-1")).toEqual([])
  })

  // pagehide does not wait: a later batch must not depend on an earlier
  // answer that a closing page may never receive.
  it("sends every batch before any answer arrives", () => {
    const chat = createTemporaryChat()
    recordTemporaryChatUploads(
      chat.id,
      Array.from(
        { length: 150 },
        (_, index) => `user-1/attachments/temporary/${index}.png`
      )
    )
    deleteMock.mockImplementation(() => new Promise(() => {}))

    void endAllTemporaryChatSessions({ keepalive: true })

    expect(deleteMock).toHaveBeenCalledTimes(2)
  })

  it("asks the server nothing for a chat that uploaded nothing", async () => {
    const chat = createTemporaryChat()
    beginTemporaryChatTurn(chat.id, [{ type: "text", content: "hi" }])

    await endTemporaryChatSession(chat.id)

    expect(deleteMock).not.toHaveBeenCalled()
    expect(findTemporaryChat(chat.id)!.messages[0]!.attachmentsRemoved).toBe(
      undefined
    )
  })

  // Close/reload: the page says so with a keepalive request, and whatever a
  // chat still holds when the next page loads belongs to a session that ended.
  it("ends every chat's session when the page goes away", async () => {
    const first = chatWithUploads()
    const second = chatWithUploads()

    await endAllTemporaryChatSessions({ keepalive: true })

    expect(deleteMock).toHaveBeenCalledTimes(1)
    const [keys, options] = deleteMock.mock.calls[0]!
    expect(new Set(keys as string[])).toEqual(
      new Set([KEY, "user-1/attachments/temporary/n.md"])
    )
    expect(options).toEqual({ expectedUserID: "user-1", keepalive: true })
    expect(findTemporaryChat(first)!.uploads).toEqual([])
    expect(findTemporaryChat(second)!.uploads).toEqual([])
  })

  // Every tab sees every chat. A tab ends its own sessions and abandoned
  // ones, never one another live tab is still using.
  it("leaves a session another live tab is using alone", async () => {
    const theirs = createTemporaryChat()
    recordTemporaryChatUploads(theirs.id, [KEY], "tab-other")
    markTemporaryChatTabLiveForTests("user-1", "tab-other", Date.now())
    const gone = createTemporaryChat()
    recordTemporaryChatUploads(
      gone.id,
      ["user-1/attachments/temporary/gone.png"],
      "tab-closed"
    )
    markTemporaryChatTabLiveForTests(
      "user-1",
      "tab-closed",
      Date.now() - 10 * 60 * 1000
    )
    const mine = createTemporaryChat()
    recordTemporaryChatUploads(
      mine.id,
      ["user-1/attachments/temporary/mine.png"],
      "tab-me"
    )

    await endAllTemporaryChatSessions()
    await endTemporaryChatSession(theirs.id)

    expect(findTemporaryChat(theirs.id)!.uploads).toEqual([KEY])
    expect(deleteMock).toHaveBeenCalledTimes(1)
    expect(new Set(deleteMock.mock.calls[0]![0] as string[])).toEqual(
      new Set([
        "user-1/attachments/temporary/gone.png",
        "user-1/attachments/temporary/mine.png",
      ])
    )
  })

  // A hidden tab's timers are throttled to about once a minute; a beat two
  // minutes old is a backgrounded tab, not a closed one.
  it("treats a throttled background tab as still live", async () => {
    const theirs = createTemporaryChat()
    recordTemporaryChatUploads(theirs.id, [KEY], "tab-hidden")
    markTemporaryChatTabLiveForTests(
      "user-1",
      "tab-hidden",
      Date.now() - 2 * 60 * 1000
    )

    await endAllTemporaryChatSessions()

    expect(deleteMock).not.toHaveBeenCalled()
    expect(findTemporaryChat(theirs.id)!.uploads).toEqual([KEY])
  })

  it("treats an unreadable heartbeat as a closed tab", async () => {
    const theirs = createTemporaryChat()
    recordTemporaryChatUploads(theirs.id, [KEY], "tab-corrupt")
    markTemporaryChatTabLiveForTests("user-1", "tab-corrupt", "oops")

    await endAllTemporaryChatSessions()

    expect(deleteMock).toHaveBeenCalledWith([KEY], expect.anything())
  })

  // Two tabs can use one chat: ending this tab's session takes only this
  // tab's files and turns, never those of another tab still using it.
  it("ends only this tab's uploads in a chat two live tabs used", async () => {
    markTemporaryChatTabLiveForTests("user-1", "tab-other", Date.now())
    const chat = createTemporaryChat()
    const mine = "user-1/attachments/temporary/mine.png"
    const theirs = "user-1/attachments/temporary/theirs.png"
    beginTemporaryChatTurn(
      chat.id,
      [
        { type: "text", content: "mine" },
        { type: "image", content: `https://content/${mine}?sig` },
      ],
      Date.now(),
      "tab-me"
    )
    beginTemporaryChatTurn(
      chat.id,
      [
        { type: "text", content: "theirs" },
        { type: "image", content: `https://content/${theirs}?sig` },
      ],
      Date.now(),
      "tab-other"
    )
    recordTemporaryChatUploads(chat.id, [mine], "tab-me")
    recordTemporaryChatUploads(chat.id, [theirs], "tab-other")

    await endTemporaryChatSession(chat.id)

    expect(deleteMock).toHaveBeenCalledWith([mine], expect.anything())
    const after = findTemporaryChat(chat.id)!
    expect(after.uploads).toEqual([theirs])
    expect(after.messages[0]!.attachmentsRemoved).toBe(true)
    expect(after.messages[1]!.input.map((part) => part.type)).toEqual([
      "text",
      "image",
    ])
  })

  // Each tab writes only its own heartbeat, so one tab stopping (or beating)
  // can never erase another's.
  it("leaves another tab's heartbeat alone when this tab stops", async () => {
    markTemporaryChatTabLiveForTests("user-1", "tab-other", Date.now())
    const stop = startTemporaryChatHeartbeat("user-1")
    stop()
    const theirs = createTemporaryChat()
    recordTemporaryChatUploads(theirs.id, [KEY], "tab-other")

    await endAllTemporaryChatSessions()

    expect(findTemporaryChat(theirs.id)!.uploads).toEqual([KEY])
  })

  // A chat deleted from the list, cleared, or expired never gets a session
  // end of its own; its files must not wait for the server TTL.
  it("deletes the uploads of a chat removed outright", () => {
    const keys = [KEY, "user-1/attachments/temporary/n.md"]
    const ways: Array<[string, (chatID: string) => void]> = [
      ["deleted", (chatID) => removeTemporaryChat(chatID)],
      ["cleared", () => clearTemporaryChats()],
      [
        "expired",
        (chatID) =>
          sweepExpiredTemporaryChats(findTemporaryChat(chatID)!.expiresAt + 1),
      ],
    ]
    for (const [way, remove] of ways) {
      deleteMock.mockClear()
      const chatID = chatWithUploads()

      remove(chatID)

      expect(findTemporaryChat(chatID), way).toBeUndefined()
      expect(deleteMock, way).toHaveBeenCalledWith(keys, {
        expectedUserID: "user-1",
        keepalive: false,
      })
    }
  })

  // Another live tab still holds the chat in memory and ends its own
  // session later; removing the chat here must not pull its files away.
  it("leaves a live tab's uploads when a chat is removed outright", () => {
    markTemporaryChatTabLiveForTests("user-1", "tab-other", Date.now())
    const chat = createTemporaryChat()
    const mine = "user-1/attachments/temporary/mine.png"
    recordTemporaryChatUploads(chat.id, [mine], "tab-me")
    recordTemporaryChatUploads(chat.id, [KEY], "tab-other")

    removeTemporaryChat(chat.id)

    expect(deleteMock).toHaveBeenCalledTimes(1)
    expect(deleteMock).toHaveBeenCalledWith([mine], expect.anything())
  })

  // Tabs share the pending list's storage. One tab recording a pending
  // delete in the middle of another's write must not be erased by it.
  it("keeps another tab's pending delete written during this tab's", () => {
    deleteMock.mockImplementation(() => new Promise(() => {}))
    const other = "user-1/attachments/temporary/other-tab.png"
    const getItem = localStorage.getItem
    const setItem = localStorage.setItem
    let interleaved = false
    const interleave = (key: string): void => {
      if (interleaved || !key.startsWith("ditto:temporary-uploads:pending:")) {
        return
      }
      interleaved = true
      void discardTemporaryUploads([other])
    }
    localStorage.getItem = (key) => {
      const value = getItem.call(localStorage, key)
      interleave(key)
      return value
    }
    localStorage.setItem = (key, value) => {
      interleave(key)
      setItem.call(localStorage, key, value)
    }
    try {
      void discardTemporaryUploads([KEY])
    } finally {
      localStorage.getItem = getItem
      localStorage.setItem = setItem
    }

    expect(interleaved).toBe(true)
    expect(new Set(pendingTemporaryUploadsForTests("user-1"))).toEqual(
      new Set([KEY, other])
    )
  })

  it("survives a reload: stored uploads are purged when the chats load again", async () => {
    chatWithUploads()
    resetTemporaryChatsForTests()
    hydrateTemporaryChats("user-1")

    await endAllTemporaryChatSessions()

    expect(deleteMock).toHaveBeenCalledWith(
      [KEY, "user-1/attachments/temporary/n.md"],
      { expectedUserID: "user-1", keepalive: false }
    )
  })

  it("keeps the tab live marker until the last overlapping heartbeat stops", async () => {
    const stopA = startTemporaryChatHeartbeat("user-1")
    const stopB = startTemporaryChatHeartbeat("user-1")

    // Stopping handle A while handle B is still active must not erase this tab's heartbeat.
    stopA()
    expect(
      localStorage.getItem("ditto:temporary-uploads:tab-live:user-1:tab-me")
    ).not.toBeNull()

    // Calling stopA again is idempotent and must not decrement handle B's count.
    stopA()
    expect(
      localStorage.getItem("ditto:temporary-uploads:tab-live:user-1:tab-me")
    ).not.toBeNull()

    stopB()
    expect(
      localStorage.getItem("ditto:temporary-uploads:tab-live:user-1:tab-me")
    ).toBeNull()
  })
})
