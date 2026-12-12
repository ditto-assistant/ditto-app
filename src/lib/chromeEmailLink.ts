const RETURN_PAGE = "https://auth.heyditto.ai/chrome-email-sign-in.html"
const SIGN_IN_STATE = "ditto:chrome-email-sign-in-state"
const MESSAGE_TYPE = "heyditto.chrome-email-link"

type MessageListener = (
  message: unknown,
  sender: { id?: string; url?: string; frameId?: number },
  reply: (received: boolean) => void
) => void

type ChromeRuntime = {
  id: string
  onMessage: {
    addListener(listener: MessageListener): void
    removeListener(listener: MessageListener): void
  }
}

export function createChromeEmailReturnURL(): URL {
  const url = new URL(RETURN_PAGE)
  const state = crypto.randomUUID()
  sessionStorage.setItem(SIGN_IN_STATE, state)
  url.searchParams.set("state", state)
  return url
}

export function listenForChromeEmailLink(
  receive: (href: string) => boolean
): () => void {
  const runtime = (globalThis as { chrome?: { runtime?: ChromeRuntime } })
    .chrome?.runtime
  if (!runtime?.id || window.location.protocol !== "chrome-extension:") {
    return () => undefined
  }

  const listener: MessageListener = (message, sender, reply) => {
    if (
      typeof message !== "object" ||
      message === null ||
      !("type" in message) ||
      message.type !== MESSAGE_TYPE ||
      !("href" in message) ||
      typeof message.href !== "string" ||
      message.href !== sender.url ||
      sender.id !== runtime.id ||
      sender.frameId !== 0
    ) {
      return
    }
    const link = new URL(message.href)
    const state = sessionStorage.getItem(SIGN_IN_STATE)
    if (
      link.origin + link.pathname !== RETURN_PAGE ||
      !state ||
      link.searchParams.get("state") !== state ||
      !link.searchParams.has("oobCode") ||
      !receive(link.href)
    ) {
      return
    }
    sessionStorage.removeItem(SIGN_IN_STATE)
    reply(true)
  }

  runtime.onMessage.addListener(listener)
  return () => runtime.onMessage.removeListener(listener)
}
