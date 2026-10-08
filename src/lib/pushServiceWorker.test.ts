import { readFileSync } from "node:fs"
import { resolve } from "node:path"
import { beforeEach, describe, expect, it, vi } from "vitest"

// Vitest runs from the repository root.
const source = readFileSync(resolve("public/push-sw.js"), "utf8")

const CHROME =
  "Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/140.0 Safari/537.36"
const IOS =
  "Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.0 Mobile/15E148 Safari/604.1"

type Handler = (event: any) => void

function loadWorker(userAgent: string, windows: any[] = []) {
  const handlers = new Map<string, Handler>()
  const worker = {
    navigator: {
      userAgent,
      setAppBadge: vi.fn(async () => undefined),
      clearAppBadge: vi.fn(async () => undefined),
    },
    location: { origin: "https://app.heyditto.ai" },
    registration: { showNotification: vi.fn(async () => undefined) },
    clients: {
      matchAll: vi.fn(async () => windows),
      openWindow: vi.fn(async (_url: string) => undefined),
    },
    addEventListener: (type: string, handler: Handler) =>
      handlers.set(type, handler),
  }
  new Function("self", source)(worker)
  const dispatch = async (type: string, event: object) => {
    let pending: Promise<unknown> = Promise.resolve()
    handlers.get(type)!({
      ...event,
      waitUntil: (promise: Promise<unknown>) => {
        pending = promise
      },
    })
    await pending
  }
  return { worker, dispatch }
}

const fcmPush = (payload: object) => ({
  data: { json: () => payload },
})

const payload = {
  notification: { title: "Task failed", body: "Needs attention" },
  data: { notificationId: "n-1", href: "/tasks?job=job-1", unreadCount: "3" },
}

describe("web push service worker", () => {
  beforeEach(() => vi.clearAllMocks())

  it("shows an FCM push as a notification tagged with its inbox id", async () => {
    const { worker, dispatch } = loadWorker(CHROME)
    await dispatch("push", fcmPush(payload))
    expect(worker.registration.showNotification).toHaveBeenCalledWith(
      "Task failed",
      expect.objectContaining({
        body: "Needs attention",
        tag: "n-1",
        data: {
          id: "n-1",
          title: "Task failed",
          body: "Needs attention",
          data: payload.data,
        },
      })
    )
    expect(worker.navigator.setAppBadge).toHaveBeenCalledWith(3)
  })

  it("leaves the alert to the focused window outside WebKit", async () => {
    const focused = { focused: true, visibilityState: "visible" }
    const { worker, dispatch } = loadWorker(CHROME, [focused])
    await dispatch("push", fcmPush(payload))
    expect(worker.registration.showNotification).not.toHaveBeenCalled()
  })

  it("always shows on WebKit, which revokes silent push subscriptions", async () => {
    const focused = { focused: true, visibilityState: "visible" }
    const { worker, dispatch } = loadWorker(IOS, [focused])
    await dispatch("push", fcmPush(payload))
    expect(worker.registration.showNotification).toHaveBeenCalledTimes(1)
  })

  it("hands a tap to an open window so it routes in place", async () => {
    const client = {
      url: "https://app.heyditto.ai/chat",
      focus: vi.fn(async () => undefined),
      postMessage: vi.fn(),
    }
    const { worker, dispatch } = loadWorker(CHROME, [client])
    const notification = { close: vi.fn(), data: { id: "n-1", data: {} } }
    await dispatch("notificationclick", { notification })
    expect(notification.close).toHaveBeenCalled()
    expect(client.focus).toHaveBeenCalled()
    expect(client.postMessage).toHaveBeenCalledWith({
      type: "ditto:web-push-click",
      tap: notification.data,
    })
    expect(worker.clients.openWindow).not.toHaveBeenCalled()
  })

  it("opens the app with the tap in the URL when no window is open", async () => {
    const { worker, dispatch } = loadWorker(CHROME)
    const tap = { id: "n-1", data: { href: "/tasks" } }
    await dispatch("notificationclick", {
      notification: { close: vi.fn(), data: tap },
    })
    const opened = new URL(worker.clients.openWindow.mock.calls[0][0])
    expect(opened.origin).toBe("https://app.heyditto.ai")
    expect(JSON.parse(opened.searchParams.get("ditto_push")!)).toEqual(tap)
  })
})
