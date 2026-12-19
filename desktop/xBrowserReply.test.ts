// @vitest-environment jsdom
import { describe, expect, it, vi } from "vitest"
import { ReplyBlocked, XBrowserReplyDriver } from "./xBrowserReply"
import type { BrowserRuntime } from "./localBrowser"

function fixture() {
  const parent = "2133977087069344236"
  const dom = (
    globalThis as unknown as {
      jsdom: { reconfigure(options: { url: string }): void }
    }
  ).jsdom
  dom.reconfigure({ url: "https://x.com/author/status/" + parent })
  document.body.innerHTML = `<nav><a data-testid="AppTabBar_Profile_Link" href="/chosen"></a>
 <button data-testid="SideNav_AccountSwitcher_Button"></button></nav>
 <main><article><a href="/author/status/${parent}"><time>Today</time></a></article>
 <section><div data-testid="UserAvatar-Container-chosen"></div>
 <div role="textbox" data-testid="tweetTextarea_0" contenteditable="true" tabindex="0"></div>
 <button data-testid="tweetButtonInline">Reply</button></section></main>`
  Object.defineProperty(window.HTMLElement.prototype, "getClientRects", {
    configurable: true,
    value: () => [{}],
  })
  const editor = document.querySelector<HTMLElement>("[role=textbox]")!
  editor.innerText = "\n"
  const sent = vi.fn(() => {
    document.body.insertAdjacentHTML(
      "beforeend",
      '<div role="alert"><a href="/chosen/status/2222">View</a></div>'
    )
  })
  document.querySelector("main button")!.addEventListener("click", sent)
  const controller = new AbortController()
  const input = {
    handle: "Chosen",
    targetPostId: parent,
    text: 'a "draft" + & 🚀',
    signal: controller.signal,
    beforeClick: vi.fn(),
  }
  const sendCdp = vi.fn(
    async (method: string, params: Record<string, unknown>) => {
      switch (method) {
        case "Target.createTarget":
          return { targetId: "new" }
        case "Target.attachToTarget":
          return { sessionId: "session" }
        case "Page.getFrameTree":
          return {
            frameTree: {
              frame: { id: "frame", url: window.location.href },
            },
          }
        case "Page.createIsolatedWorld":
          return { executionContextId: 7 }
        case "Runtime.evaluate": {
          expect(params.contextId).toBe(7)
          return {
            // oxlint-disable-next-line no-eval -- exercise the isolated page expression against the local fixture
            result: { value: window.eval(String(params.expression)) },
          }
        }
        case "Input.insertText":
          expect(document.activeElement).toBe(editor)
          editor.innerText = String(params.text)
          break
      }
    }
  )
  const runtime = {
    ensureRunning: vi.fn(),
    sendCdp,
  } as unknown as BrowserRuntime
  const driver = new XBrowserReplyDriver(() => runtime)
  return { driver, input, document, controller, editor, sent, sendCdp, dom }
}

describe("approved browser replies", () => {
  it("submits once in an isolated tab and returns the selected account's receipt", async () => {
    const { driver, input, sent, sendCdp } = fixture()
    expect(await driver.send(input)).toBe("2222")
    expect(sent).toHaveBeenCalledTimes(1)
    expect(input.beforeClick).toHaveBeenCalledTimes(1)
    expect(sendCdp).toHaveBeenCalledWith("Target.closeTarget", {
      targetId: "new",
    })
  })
  it("switches only through the matching account chooser entry", async () => {
    const { driver, document, input, sent } = fixture()
    const profile = document.querySelector("nav a")!
    profile.setAttribute("href", "/other")
    document.querySelector("nav button")!.addEventListener("click", () => {
      document.body.insertAdjacentHTML(
        "beforeend",
        '<div data-testid="HoverCard"><button data-testid="UserCell" aria-label="Switch to @chosen"></button></div>'
      )
      const choice = document.querySelector<HTMLElement>(
        '[data-testid="UserCell"]'
      )!
      choice.innerText = "Chosen\n@chosen"
      choice.onclick = () => profile.setAttribute("href", "/chosen")
    })
    expect(await driver.send(input)).toBe("2222")
    expect(sent).toHaveBeenCalledTimes(1)
  })
  it.each(["account", "post", "draft", "abort", "origin", "attachment"])(
    "blocks before dispatch for %s",
    async (reason) => {
      const {
        driver,
        input,
        document,
        controller,
        editor,
        sent,
        dom,
        sendCdp,
      } = fixture()
      if (reason === "account")
        document.querySelector<HTMLElement>("section div")!.dataset.testid =
          "UserAvatar-Container-other"
      if (reason === "post")
        document
          .querySelector("article a")!
          .setAttribute("href", "/author/status/11")
      if (reason === "draft") editor.innerText = "already present"
      if (reason === "abort") controller.abort()
      if (reason === "origin") dom.reconfigure({ url: "https://example.com/" })
      if (reason === "attachment")
        document
          .querySelector("section")!
          .insertAdjacentHTML(
            "beforeend",
            '<div data-testid="attachments"></div>'
          )
      await expect(driver.send(input)).rejects.toBeInstanceOf(ReplyBlocked)
      expect(sent).not.toHaveBeenCalled()
      expect(input.beforeClick).not.toHaveBeenCalled()
      if (reason === "abort") expect(sendCdp).not.toHaveBeenCalled()
      else
        expect(sendCdp).toHaveBeenCalledWith("Target.closeTarget", {
          targetId: "new",
        })
    }
  )
  it("keeps a lost acknowledgement uncertain without clicking twice", async () => {
    const { driver, input, controller, sent, document, sendCdp } = fixture()
    document
      .querySelector("main button")!
      .addEventListener("click", () => controller.abort())
    await expect(driver.send(input)).rejects.toThrow("uncertain")
    expect(sendCdp).not.toHaveBeenCalledWith("Target.closeTarget", {
      targetId: "new",
    })
    expect(sent).toHaveBeenCalledTimes(1)
  })
})
