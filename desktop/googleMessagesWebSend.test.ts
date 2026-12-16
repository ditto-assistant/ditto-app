// @vitest-environment jsdom
// @vitest-environment-options {"url":"https://messages.google.com/web/u/0/conversations/abc="}
import type { WebContents } from "electron"
import { afterEach, expect, it, vi } from "vitest"
import { sendWebText } from "./googleMessagesWebSend"
const confirm = vi.hoisted(() => vi.fn())
vi.mock("electron", () => ({ dialog: { showMessageBox: confirm } }))
function fixture() {
  document.body.innerHTML = `<mws-conversations-list><a class="selected" aria-selected="true" href="/web/u/0/conversations/abc="><span class="conversation-name">Example</span></a></mws-conversations-list>
 <mws-messages-list></mws-messages-list>
 <mws-message-compose><mws-autosize-textarea><div contenteditable="true" role="textbox"></div></mws-autosize-textarea><mws-message-send-button><button class="send-button" hidden></button><button class="send-button"></button></mws-message-send-button></mws-message-compose>`
  const field = document.querySelector("div")!
  const button = document.querySelectorAll("button")[1]
  Object.defineProperty(button, "getClientRects", { value: () => [{}] })
  Object.defineProperty(field, "getClientRects", { value: () => [{}] })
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
  const send = () => sendWebText(contents, "abc=", "hello", () => {}, before)
  return { field, button, clicked, send, before }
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
    document.querySelector("mws-messages-list")!.innerHTML =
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
    expect.objectContaining({ detail: "hello", defaultId: 0 })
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
