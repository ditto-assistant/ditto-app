// @vitest-environment jsdom
// @vitest-environment-options {"url":"https://messages.google.com/web/"}
import type { WebContents } from "electron"
import { afterEach, expect, it, vi } from "vitest"
import { probeMessagesPage } from "./googleMessagesWebPage"

function fixture(path = "/web/u/0/conversations/42") {
  history.replaceState(null, "", path)
  document.body.innerHTML = `<mws-conversations-list>
  <a href="${path}"><span class="conversation-name">Example</span><span>Preview</span></a>
  <a href="https://example.org/web/conversations/74">Untrusted</a>
  </mws-conversations-list>
  <mws-messages-list data-conversation-id="42">
    <mws-message-wrapper class="incoming" data-message-id="9">
      <time datetime="2026-01-02T00:00:00Z"></time>
      <mws-text-message-part><span class="text-msg-content">Synthetic</span></mws-text-message-part>
    </mws-message-wrapper>
  </mws-messages-list>`
  const execute = vi.fn((world: number, [{ code }]: { code: string }[]) => {
    expect(world).toBe(997)
    // oxlint-disable-next-line no-eval -- exercise only the adapter's own script on synthetic markup
    return (0, eval)(code)
  })
  const contents = {
    getURL: () => location.href,
    mainFrame: {},
    isDestroyed: () => false,
    executeJavaScriptInIsolatedWorld: execute,
  }
  return { contents: contents as unknown as WebContents, execute }
}
afterEach(() => {
  vi.useRealTimers()
  document.body.replaceChildren()
})
it.each(["/web/conversations/42", "/web/u/1/conversations/42"])(
  "reads only requested fields at %s",
  async (path) => {
    const { contents } = fixture(path)
    expect(await probeMessagesPage(contents, { op: "status" })).toEqual({
      connected: true,
    })
    expect(await probeMessagesPage(contents, { op: "conversations" })).toEqual([
      {
        id: "42",
        title: "Example",
        kind: "direct",
        archived: false,
        pairingMethod: "web",
        readOnly: false,
      },
    ])
    expect(
      await probeMessagesPage(contents, { op: "messages", id: "42", limit: 1 })
    ).toMatchObject([
      {
        id: "9",
        channelId: "42",
        content: "Synthetic",
        author: { isSelf: false },
      },
    ])
  }
)
it("rejects an old pane even when the URL already switched", async () => {
  vi.useFakeTimers()
  const { contents } = fixture()
  document
    .querySelector("mws-messages-list")!
    .setAttribute("data-conversation-id", "41")
  const result = expect(
    probeMessagesPage(contents, { op: "messages", id: "42", limit: 1 })
  ).rejects.toThrow("verify")
  await vi.runAllTimersAsync()
  await result
})
it("does not evaluate on an account page or with arbitrary input", async () => {
  const { contents, execute } = fixture()
  await expect(
    probeMessagesPage(contents, { op: "messages", id: "42';", limit: 1 })
  ).rejects.toThrow("verify")
  contents.getURL = () => "https://accounts.google.com/web/"
  expect(await probeMessagesPage(contents, { op: "status" })).toEqual({
    connected: false,
  })
  expect(execute).not.toHaveBeenCalled()
})
it("fails closed when pairing is interrupted or the route is unknown", async () => {
  const { contents } = fixture()
  document.body.insertAdjacentHTML("beforeend", '<div role="dialog"></div>')
  expect(await probeMessagesPage(contents, { op: "status" })).toEqual({
    connected: false,
  })
  fixture("/web/welcome")
  expect(await probeMessagesPage(contents, { op: "status" })).toEqual({
    connected: false,
  })
})
it("selects by ID with duplicate names and preserves message direction", async () => {
  const { contents } = fixture()
  document
    .querySelector("mws-conversations-list")!
    .insertAdjacentHTML(
      "beforeend",
      '<a href="/web/u/0/conversations/43"><span class="conversation-name">Example</span></a>'
    )
  document
    .querySelector("mws-messages-list")!
    .insertAdjacentHTML(
      "beforeend",
      '<mws-message-wrapper class="outgoing" data-message-id="10"><time datetime="2026-01-02T01:00:00Z"></time><mws-text-message-part><span class="text-msg-content">Response</span></mws-text-message-part></mws-message-wrapper><textarea>Draft</textarea>'
    )
  expect(
    await probeMessagesPage(contents, { op: "conversations" })
  ).toMatchObject([{ id: "42" }, { id: "43" }])
  expect(
    await probeMessagesPage(contents, { op: "messages", id: "42", limit: 5 })
  ).toMatchObject([{ author: { isSelf: false } }, { author: { isSelf: true } }])
  expect(document.querySelector("textarea")!.value).toBe("Draft")
})
it("refuses duplicate panes and cross-account navigation", async () => {
  const { contents } = fixture()
  const pane = document.querySelector("mws-messages-list")!
  pane.after(pane.cloneNode(true))
  const read = () =>
    probeMessagesPage(contents, { op: "messages", id: "42", limit: 1 })
  await expect(read()).rejects.toThrow("verify")
  pane.remove()
  const result = read()
  history.replaceState(null, "", "/web/u/2/conversations/42")
  await expect(result).rejects.toThrow("verify")
})

function pairedFixture() {
  const path = "/web/u/1/conversations/opaque_1="
  const { contents } = fixture(path)
  document.body.innerHTML = `<mws-conversations-list>
 <mws-conversation-list-item><a href="${path}" class="selected" aria-selected="true"><span class="conversation-name">Example</span></a></mws-conversation-list-item>
 <mws-conversation-list-item><a href="/web/u/1/conversations/opaque-2"><span class="conversation-name">Example</span></a></mws-conversation-list-item>
 <a href="/web/u/1/conversations/new">New</a></mws-conversations-list>
 <mws-messages-list>
 <mws-message-wrapper msg-id="m_1=" is-outgoing="false"><mws-text-message-part><span class="text-msg-content">First</span></mws-text-message-part></mws-message-wrapper>
 <mws-message-wrapper msg-id="m-2" is-outgoing="true" class="outgoing"><mws-text-message-part><span class="text-msg-content">Second</span></mws-text-message-part></mws-message-wrapper>
 </mws-messages-list>`
  return contents
}
it("supports opaque routes and msg-id without inventing a time", async () => {
  const contents = pairedFixture()
  expect(
    await probeMessagesPage(contents, { op: "conversations" })
  ).toMatchObject([{ id: "opaque_1=" }, { id: "opaque-2" }])
  expect(
    await probeMessagesPage(contents, {
      op: "messages",
      id: "opaque_1=",
      limit: 25,
    })
  ).toMatchObject([
    { id: "m_1=", timestamp: "", author: { isSelf: false } },
    { id: "m-2", timestamp: "", author: { isSelf: true } },
  ])
})
it("requires a unique selected link on panes without a thread identifier", async () => {
  vi.useFakeTimers()
  const contents = pairedFixture()
  document.querySelector("a.selected")!.removeAttribute("aria-selected")
  const result = expect(
    probeMessagesPage(contents, { op: "messages", id: "opaque_1=", limit: 25 })
  ).rejects.toThrow("verify")
  await vi.runAllTimersAsync()
  await result
})
it("loads only a listed thread in a fresh document before returning rows", async () => {
  const contents = pairedFixture()
  contents.loadURL = vi.fn(async (url: string) => {
    expect(url).toBe(
      "https://messages.google.com/web/u/1/conversations/opaque-2"
    )
    history.replaceState(null, "", url)
    document.body.innerHTML = `<mws-conversations-list><a href="${url}" class="selected" aria-selected="true"><span class="conversation-name">Example</span></a></mws-conversations-list>
  <mws-messages-list><mws-message-wrapper msg-id="m_3" is-outgoing="false"><mws-text-message-part><span class="text-msg-content">Third</span></mws-text-message-part></mws-message-wrapper></mws-messages-list>`
  })
  await expect(
    probeMessagesPage(contents, { op: "messages", id: "unlisted", limit: 1 })
  ).rejects.toThrow("verify")
  expect(contents.loadURL).not.toHaveBeenCalled()
  expect(
    await probeMessagesPage(contents, {
      op: "messages",
      id: "opaque-2",
      limit: 3,
    })
  ).toMatchObject([{ id: "m_3", channelId: "opaque-2", content: "Third" }])
  expect(contents.loadURL).toHaveBeenCalledTimes(1)
})

it("binds the accessible sender and local time to the visible body", async () => {
  const contents = pairedFixture()
  const parts = document.querySelectorAll("mws-text-message-part")
  parts[0].setAttribute(
    "aria-label",
    "Sam Lee said: First. Received on August 14, 2026 at 2:52 PM. End-to-end encrypted."
  )
  parts[1].setAttribute(
    "aria-label",
    "You said: Second. Sent on August 16, 2026 at 12:03 AM. Delivered."
  )
  document
    .querySelector("mws-messages-list")!
    .append(document.createElement("mws-message-wrapper"))
  expect(
    await probeMessagesPage(contents, {
      op: "messages",
      id: "opaque_1=",
      limit: 2,
    })
  ).toMatchObject([
    {
      author: { displayName: "Sam Lee" },
      timestamp: new Date(2026, 7, 14, 14, 52).toISOString(),
    },
    {
      author: { displayName: "You" },
      timestamp: new Date(2026, 7, 16, 0, 3).toISOString(),
    },
  ])
})
it("does not attribute mismatched labels or dates from the body", async () => {
  const contents = pairedFixture()
  const part = document.querySelector("mws-text-message-part")!
  part.setAttribute(
    "aria-label",
    "Other said: First. Received on August 14, 2026 at 2:52 PM."
  )
  part.querySelector("span")!.textContent =
    "First. Received on August 14, 2026 at 2:52 PM."
  expect(
    await probeMessagesPage(contents, {
      op: "messages",
      id: "opaque_1=",
      limit: 2,
    })
  ).toMatchObject([
    { author: { displayName: "Unknown sender" }, timestamp: "" },
    {},
  ])
})

it("reports a sign-out only when Google shows its welcome page", async () => {
  const { contents } = fixture()
  document.body.insertAdjacentHTML("beforeend", "<mws-welcome></mws-welcome>")
  expect(await probeMessagesPage(contents, { op: "status" })).toEqual({
    connected: false,
    signedOut: true,
  })
})
