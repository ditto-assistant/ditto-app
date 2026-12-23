// @vitest-environment jsdom
// @vitest-environment-options {"url":"https://messages.google.com/web/u/0/conversations/abc="}
import type { WebContents } from "electron"
import { afterEach, expect, it, vi } from "vitest"
import { sendWebText } from "./googleMessagesWebSend"
const confirm = vi.hoisted(() => vi.fn())
vi.mock("electron", () => ({ dialog: { showMessageBox: confirm } }))
function fixture(inDitto = false) {
  document.body.innerHTML = `<mws-conversations-list><a class="selected" aria-selected="true" href="/web/u/0/conversations/abc="><span class="conversation-name">Example</span></a></mws-conversations-list>
 <mws-messages-list><mws-message-wrapper msg-id="baseline"></mws-message-wrapper></mws-messages-list>
 <mws-message-compose><mws-autosize-textarea><div contenteditable="true" role="textbox"></div></mws-autosize-textarea><mws-message-send-button><button class="send-button" hidden></button><button class="send-button"></button></mws-message-send-button></mws-message-compose>`
  const field = document.querySelector("div")!
  const button = document.querySelectorAll("button")[1]
  Object.defineProperty(button, "getClientRects", { value: () => [{}] })
  Object.defineProperty(field, "getClientRects", { value: () => [{}] })
  field.tabIndex = 0
  Object.defineProperty(document, "elementFromPoint", {
    configurable: true,
    value: () => button,
  })
  Object.defineProperty(document, "execCommand", {
    configurable: true,
    value: (name: string, _ui: boolean, text: string) => {
      if (name !== "insertText" || document.activeElement !== field)
        return false
      field.textContent = text
      field.dispatchEvent(new InputEvent("input", { bubbles: true }))
      return true
    },
  })
  const clicked = vi.fn()
  button.addEventListener("click", clicked)
  const contents = {
    mainFrame: {},
    isDestroyed: () => false,
    getURL: () => location.href,
    executeJavaScriptInIsolatedWorld: async (
      _: number,
      [{ code }]: { code: string }[]
    ) => {
      // oxlint-disable-next-line no-eval -- run the production isolated world script on fixture markup
      return (0, eval)(code)
    },
  } as unknown as WebContents
  confirm.mockResolvedValue({ response: 1 })
  const before = vi.fn()
  const review = vi.fn(() => button.click())
  const send = () =>
    sendWebText(
      contents,
      "abc=",
      "hello",
      () => {},
      () => {
        before()
        if (!inDitto) review()
      },
      inDitto
    )
  return { field, button, clicked, send, before, review }
}
afterEach(() => {
  vi.useRealTimers()
  document.body.replaceChildren()
})
it("sends once to the selected recipient after consent and a final grant check", async () => {
  const { field, button, clicked, send, before } = fixture()
  button.onclick = () => {
    expect(before).toHaveBeenCalledTimes(1)
    expect(field.textContent).toBe("hello")
    field.textContent = ""
    document.querySelector("mws-messages-list")!.innerHTML +=
      '<mws-message-wrapper is-outgoing="true" msg-id="new"><mws-text-message-part><span class="text-msg-content">hello</span></mws-text-message-part></mws-message-wrapper>'
  }
  expect(await send()).toMatchObject({
    id: "new",
    channelId: "abc=",
    content: "hello",
    author: { isSelf: true },
  })
  expect(clicked).toHaveBeenCalledTimes(1)
  expect(confirm).toHaveBeenCalledWith(
    expect.objectContaining({
      detail: expect.stringContaining("hello"),
      buttons: ["Cancel", "Review draft"],
      defaultId: 0,
    })
  )
})
it("preserves existing drafts, rejects media and respects cancellation", async () => {
  const { field, clicked, send } = fixture()
  confirm.mockResolvedValueOnce({ response: 0 })
  await expect(send()).rejects.toThrow("cancelled")
  field.textContent = "draft"
  await expect(send()).rejects.toThrow("not sent")
  expect(field.textContent).toBe("draft")
  field.textContent = ""
  field.after(document.createElement("mws-attachment"))
  await expect(send()).rejects.toThrow("not sent")
  expect(clicked).not.toHaveBeenCalled()
})
it("never clicks after revocation or a recipient change", async () => {
  const { field, clicked, send, before } = fixture()
  before.mockImplementationOnce(() => {
    throw new Error("revoked")
  })
  await expect(send()).rejects.toThrow("not sent")
  expect(field.textContent).toBe("")
  field.oninput = () =>
    document.querySelector("a")!.classList.remove("selected")
  await expect(send()).rejects.toThrow("not sent")
  expect(clicked).not.toHaveBeenCalled()
})
it("does not report a prior identical message as a receipt or retry automatically", async () => {
  vi.useFakeTimers()
  const { button, field, clicked, send } = fixture()
  document.querySelector("mws-messages-list")!.innerHTML =
    '<mws-message-wrapper is-outgoing="true" msg-id="old"><mws-text-message-part><span class="text-msg-content">hello</span></mws-text-message-part></mws-message-wrapper>'
  button.onclick = () => {
    field.textContent = ""
  }
  const result = expect(send()).rejects.toThrow("unknown")
  await vi.runAllTimersAsync()
  await result
  expect(clicked).toHaveBeenCalledTimes(1)
})
it("does not consume send authorization when the button stays disabled", async () => {
  vi.useFakeTimers()
  const { button, field, clicked, before, send } = fixture()
  button.disabled = true
  const result = expect(send()).rejects.toThrow("not sent")
  await vi.runAllTimersAsync()
  await result
  expect(before).not.toHaveBeenCalled()
  expect(clicked).not.toHaveBeenCalled()
  expect(field.textContent).toBe("")
})
it("waits for readiness, then verifies the outgoing row even after a reply", async () => {
  vi.useFakeTimers()
  const { button, field, clicked, before, send } = fixture()
  const list = document.querySelector("mws-messages-list")!
  list.innerHTML = '<mws-message-wrapper msg-id="old"></mws-message-wrapper>'
  button.disabled = true
  button.onclick = () => {
    field.textContent = ""
    list.insertAdjacentHTML(
      "beforeend",
      '<mws-message-wrapper is-outgoing="true" msg-id="new"><mws-text-message-part><span class="text-msg-content">hello</span></mws-text-message-part></mws-message-wrapper><mws-message-wrapper msg-id="reply"></mws-message-wrapper>'
    )
  }
  const result = send()
  await vi.advanceTimersByTimeAsync(650)
  expect(before).not.toHaveBeenCalled()
  button.disabled = false
  await vi.runAllTimersAsync()
  expect(await result).toMatchObject({ id: "new" })
  expect(clicked).toHaveBeenCalledTimes(1)
})
it("does not accept pending outgoing rows", async () => {
  vi.useFakeTimers()
  const { button, field, clicked, send } = fixture()
  button.onclick = () => {
    field.textContent = ""
    document.querySelector("mws-messages-list")!.innerHTML +=
      '<mws-message-wrapper class="pending" is-outgoing="true" msg-id="new"><mws-text-message-part><span class="text-msg-content">hello</span></mws-text-message-part></mws-message-wrapper>'
  }
  const result = expect(send()).rejects.toThrow("unknown")
  await vi.runAllTimersAsync()
  await result
  expect(clicked).toHaveBeenCalledTimes(1)
})

it("in review mode never clicks Send itself or reports success when the user takes no action", async () => {
  vi.useFakeTimers()
  const { review, clicked, send } = fixture()
  review.mockImplementation(() => {})
  const result = expect(send()).rejects.toThrow("unknown")
  await vi.runAllTimersAsync()
  await result
  expect(review).toHaveBeenCalledTimes(1)
  expect(clicked).not.toHaveBeenCalled()
})
it("does not offer a send without a receipt boundary", async () => {
  vi.useFakeTimers()
  const { review, send, before } = fixture()
  document.querySelector("mws-messages-list")!.replaceChildren()
  const result = expect(send()).rejects.toThrow("not sent")
  await vi.runAllTimersAsync()
  await result
  expect(review).not.toHaveBeenCalled()
  expect(before).not.toHaveBeenCalled()
})

it("sends once inside Ditto when enabled without presenting a draft", async () => {
  confirm.mockClear()
  const { button, field, clicked, send, before, review } = fixture(true)
  button.onclick = () => {
    expect(before).toHaveBeenCalledTimes(1)
    expect(field.textContent).toBe("hello")
    field.textContent = ""
    document.querySelector("mws-messages-list")!.innerHTML +=
      '<mws-message-wrapper is-outgoing="true" msg-id="new"><mws-text-message-part><span class="text-msg-content">hello</span></mws-text-message-part></mws-message-wrapper>'
  }
  expect(await send()).toMatchObject({ id: "new" })
  expect(clicked).toHaveBeenCalledTimes(1)
  expect(confirm).not.toHaveBeenCalled()
  expect(review).not.toHaveBeenCalled()
})
it.each(["draft", "pane", "revocation", "boundary"])(
  "blocks changed %s at final submit",
  async (kind) => {
    const { field, clicked, send, before } = fixture(true)
    before.mockImplementation(() => {
      const pane = document.querySelector("mws-messages-list")!
      if (kind === "draft") field.textContent = "different"
      if (kind === "pane") pane.setAttribute("data-conversation-id", "other")
      if (kind === "revocation") throw new Error("revoked")
      if (kind === "boundary")
        pane.innerHTML +=
          '<mws-message-wrapper msg-id="other"></mws-message-wrapper>'
    })
    await expect(send()).rejects.toThrow("not sent")
    if (kind === "boundary") expect(field.textContent).toBe("")
    if (kind === "draft") expect(field.textContent).toBe("different")
    expect(clicked).not.toHaveBeenCalled()
  }
)
it("never retries an unacknowledged submission", async () => {
  vi.useFakeTimers()
  const { clicked, send } = fixture(true)
  const result = expect(send()).rejects.toThrow("unknown")
  await vi.runAllTimersAsync()
  await result
  expect(clicked).toHaveBeenCalledTimes(1)
})

it("can submit with an overlapping inactive copy of Send", async () => {
  const { button, field, clicked, send } = fixture(true)
  const other = document.querySelector("button")!
  other.hidden = false
  Object.defineProperty(other, "getClientRects", { value: () => [{}] })
  button.onclick = () => {
    field.textContent = ""
    document.querySelector("mws-messages-list")!.innerHTML +=
      '<mws-message-wrapper is-outgoing="true" msg-id="accepted"><mws-text-message-part><span class="text-msg-content">hello</span></mws-text-message-part></mws-message-wrapper>'
  }
  expect(await send()).toMatchObject({ id: "accepted" })
  expect(clicked).toHaveBeenCalledTimes(1)
})
it("does not authorize two actionable send controls", async () => {
  vi.useFakeTimers()
  const { button, clicked, send, before } = fixture(true)
  const other = document.querySelector("button")!
  other.hidden = false
  Object.defineProperty(other, "getClientRects", { value: () => [{}] })
  Object.defineProperty(other, "getBoundingClientRect", {
    value: () => ({ left: 100, top: 0, width: 10, height: 10 }),
  })
  Object.defineProperty(document, "elementFromPoint", {
    configurable: true,
    value: (x: number) => (x > 90 ? other : button),
  })
  const result = expect(send()).rejects.toThrow("single available Send button")
  await vi.advanceTimersByTimeAsync(3000)
  await result
  expect(before).not.toHaveBeenCalled()
  expect(clicked).not.toHaveBeenCalled()
})
