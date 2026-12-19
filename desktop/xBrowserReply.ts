import type { BrowserRuntime } from "./localBrowser"

export interface BrowserReply {
  handle: string
  targetPostId: string
  text: string
  signal: AbortSignal
  beforeClick: () => void
}

export class ReplyBlocked extends Error {}

// Runs only in a fresh isolated world in the main frame. Keep this function
// self-contained. Never inspect page state beyond the rendered controls.
export function replyStep(
  step: string,
  handle: string,
  parent: string,
  text: string
): string {
  if (location.origin !== "https://x.com") return "wrong-origin"
  const one = (selector: string, root: ParentNode = document) => {
    const nodes = Array.from(
      root.querySelectorAll<HTMLElement>(selector)
    ).filter((el) => el.getClientRects().length)
    return nodes.length === 1 ? nodes[0] : undefined
  }
  if (step === "receipt") {
    const path = one('[role="alert"] a[href*="/status/"]')?.getAttribute("href")
    const match = path?.match(/^\/([\w]{1,15})\/status\/([1-9]\d{0,19})$/)
    return match && match[1].toLowerCase() === handle && match[2] !== parent
      ? match[2]
      : "wait"
  }
  if (
    location.pathname.startsWith("/i/flow/") ||
    one('[data-testid="loginButton"]')
  )
    return "login"
  const active = one('a[data-testid="AppTabBar_Profile_Link"]')
    ?.getAttribute("href")
    ?.toLowerCase()
  if (!active) return "wait"
  if (step === "switch") {
    const choices = Array.from(
      document.querySelectorAll<HTMLButtonElement>(
        '[data-testid="HoverCard"] button[data-testid="UserCell"]'
      )
    ).filter(
      (el) =>
        el.getClientRects().length &&
        el.getAttribute("aria-label")?.toLowerCase() ===
          "switch to @" + handle &&
        el.innerText
          .toLowerCase()
          .split("\n")
          .includes("@" + handle)
    )
    if (choices.length !== 1) return "wait"
    choices[0].click()
    return "switched"
  }
  if (active !== "/" + handle) {
    if (step === "profile") {
      const menu = one('button[data-testid="SideNav_AccountSwitcher_Button"]')
      if (!menu) return "wait"
      menu.click()
      return "choose"
    }
    return step === "verify" ? "wait" : "wrong-account"
  }
  if (step === "verify" || step === "profile") return "ready"
  const route = location.pathname.match(/^\/(?:i\/web|\w+)\/status\/(\d+)\/?$/)
  if (route?.[1] !== parent)
    return step === "focus" && location.pathname === "/home"
      ? "wait"
      : "wrong-post"
  const editor = one(
    'main [data-testid="tweetTextarea_0"][role="textbox"][contenteditable="true"]'
  )
  const button = one('main button[data-testid="tweetButtonInline"]')
  if (!editor || !button) return "wait"
  let scope = editor.parentElement
  while (scope && !scope.contains(button)) scope = scope.parentElement
  while (
    scope &&
    !scope.querySelector('[data-testid^="UserAvatar-Container-"]')
  )
    scope = scope.parentElement
  if (!scope || scope.querySelector("article") || one('[role="dialog"]'))
    return "blocked"
  const avatar = one('[data-testid^="UserAvatar-Container-"]', scope)
  if (
    avatar?.dataset.testid?.toLowerCase() !==
    "useravatar-container-" + handle
  )
    return "wrong-account"
  const posts = Array.from(document.querySelectorAll("main article")).filter(
    (el) =>
      el.compareDocumentPosition(editor) & Node.DOCUMENT_POSITION_FOLLOWING
  )
  const link = posts.at(-1)?.querySelector("a:has(time)")?.getAttribute("href")
  if (link?.match(/^\/\w+\/status\/(\d+)$/)?.[1] !== parent) return "wrong-post"
  if (
    scope.querySelector(
      '[data-testid="attachments"], [data-testid="pollCreator"], [data-testid="mediaPreview"]'
    )
  )
    return "blocked"
  if (step === "focus") {
    if (editor.innerText.trim()) return "existing-draft"
    editor.focus()
    return document.activeElement === editor ? "ready" : "blocked"
  }
  if (
    editor.innerText.replace(/\r\n/g, "\n") !== text ||
    button.hasAttribute("disabled") ||
    button.getAttribute("aria-disabled") === "true"
  )
    return "wait"
  if (document.querySelector('[role="alert"] a[href*="/status/"]'))
    return "blocked"
  if (step === "check") return "ready"
  if (step !== "send") return "blocked"
  button.click()
  return "clicked"
}

export class XBrowserReplyDriver {
  private queue = Promise.resolve()
  constructor(private readonly runtime: () => BrowserRuntime | undefined) {}

  // X's account switcher affects the entire browser profile.
  send(input: BrowserReply): Promise<string> {
    const result = this.queue.then(() => this.run(input))
    this.queue = result.then(
      () => undefined,
      () => undefined
    )
    return result
  }

  private async run(input: BrowserReply): Promise<string> {
    const { targetPostId: parent, signal, text } = input
    const handle = input.handle.toLowerCase()
    if (
      !/^\w{1,15}$/.test(handle) ||
      !/^[1-9]\d{0,19}$/.test(parent) ||
      !text.trim()
    )
      throw new ReplyBlocked("Invalid X reply.")
    const runtime = this.runtime()
    if (!runtime?.sendCdp)
      throw new ReplyBlocked(
        "Enable browser control in Ditto Desktop and sign in to X in Ditto Browser."
      )
    const check = () => {
      if (signal.aborted || this.runtime() !== runtime)
        throw new ReplyBlocked("X reply stopped before sending.")
    }
    const url = "https://x.com/i/web/status/" + parent
    check()
    await runtime.ensureRunning()
    check()
    const { targetId } = (await runtime.sendCdp("Target.createTarget", {
      url,
    })) as { targetId: string }
    if (!targetId) throw new ReplyBlocked("Could not open the X post.")
    let sessionId: string | undefined
    let clicked = false
    let confirmed = false
    try {
      sessionId = (
        (await runtime.sendCdp("Target.attachToTarget", {
          targetId,
          flatten: true,
        })) as { sessionId: string }
      ).sessionId
      if (!sessionId) throw new ReplyBlocked("Could not connect to the X tab.")
      const command = async (
        method: string,
        params: Record<string, unknown> = {}
      ) => {
        check()
        return runtime.sendCdp!(method, params, { sessionId, timeoutMs: 5000 })
      }
      const evaluate = async (step: string) => {
        const tree = (await command("Page.getFrameTree")) as {
          frameTree: { frame: { id: string; url: string } }
        }
        const frame = tree.frameTree.frame
        if (frame.url === "about:blank") return "wait"
        if (new URL(frame.url).origin !== "https://x.com") return "wrong-origin"
        const { executionContextId } = (await command(
          "Page.createIsolatedWorld",
          { frameId: frame.id, worldName: "ditto-x-reply" }
        )) as { executionContextId: number }
        if (!executionContextId)
          throw new ReplyBlocked("Could not verify the X tab.")
        const args = JSON.stringify([
          step,
          handle,
          parent,
          step === "send" || step === "check" ? text : "",
        ])
        if (step === "send") {
          check()
          input.beforeClick()
          clicked = true
        }
        const response = (await command("Runtime.evaluate", {
          contextId: executionContextId,
          expression: "(" + replyStep.toString() + ")(..." + args + ")",
          returnByValue: true,
        })) as { result?: { value?: string }; exceptionDetails?: unknown }
        if (response.exceptionDetails || !response.result?.value)
          throw new Error("No UI result")
        return response.result.value
      }
      const wait = async (step: string) => {
        const deadline = Date.now() + (step === "switch" ? 3500 : 15000)
        do {
          let value: string
          try {
            value = await evaluate(step)
          } catch (error) {
            // Navigation during sign-in state changes can destroy the document.
            // Only retry read-only probes, never a click or text insertion.
            if (
              !["verify", "focus", "receipt", "check"].includes(step) ||
              !(error instanceof Error) ||
              !/execution context was destroyed|cannot find context|frame with given id/i.test(
                error.message
              )
            )
              throw error
            value = "wait"
          }
          if (value === "login")
            throw new ReplyBlocked(
              "Sign in to X in Ditto Browser before replying."
            )
          if (value !== "wait") return value
          await new Promise((resolve) => setTimeout(resolve, 300))
        } while (Date.now() < deadline)
        return "timeout"
      }
      const profile = await wait("profile")
      if (profile === "choose") {
        if (
          (await wait("switch")) !== "switched" ||
          (await wait("verify")) !== "ready"
        )
          throw new ReplyBlocked(
            "Select @" + handle + " on X in Ditto Browser before replying."
          )
        await command("Page.navigate", { url })
      } else if (profile !== "ready")
        throw new ReplyBlocked(
          "Could not verify the active X profile in Ditto Browser."
        )
      const focus = await wait("focus")
      if (focus !== "ready")
        throw new ReplyBlocked(
          "Could not verify the X reply editor for @" +
            handle +
            " (" +
            focus +
            ")."
        )
      await command("Input.insertText", { text })
      if ((await wait("check")) !== "ready")
        throw new ReplyBlocked(
          "X did not show the approved text, sender and post together."
        )
      // Never poll or replay the mutation. A transport failure after this
      // point may have posted, so the ledger must remain uncertain.
      if ((await evaluate("send")) !== "clicked") {
        clicked = false
        throw new ReplyBlocked("The X reply changed before sending.")
      }
      const receipt = await wait("receipt")
      if (!/^[1-9]\d{0,19}$/.test(receipt) || receipt === parent)
        throw new Error("Missing receipt")
      confirmed = true
      return receipt
    } catch (error) {
      if (clicked) throw new Error("X reply outcome is uncertain.")
      if (error instanceof ReplyBlocked) throw error
      throw new ReplyBlocked(
        "Could not prepare the reply in Ditto Browser. Check X and the selected account."
      )
    } finally {
      if (sessionId)
        await runtime
          .sendCdp("Target.detachFromTarget", { sessionId })
          .catch(() => {})
      // Retain this dedicated tab only for a possible send without a receipt.
      if (!clicked || confirmed)
        await runtime
          .sendCdp("Target.closeTarget", { targetId })
          .catch(() => {})
    }
  }
}
