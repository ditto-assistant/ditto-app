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

/**
 * A window client as the worker sees it. A Ditto page answers the probe on the
 * transferred port with whether it is the installed app; `answers: null` is a
 * window with no listener. Delivered taps are recorded in `taps`.
 */
function windowClient(options: {
  answers: { installed: boolean } | null
  focused?: boolean
  url?: string
}) {
  const taps: unknown[] = []
  return {
    url: options.url ?? "https://app.heyditto.ai/chat",
    focused: options.focused ?? false,
    taps,
    focus: vi.fn(async () => undefined),
    postMessage: vi.fn((message: any, transfer?: MessagePort[]) => {
      if (message.type === "ditto:web-push-probe") {
        if (options.answers) transfer?.[0]?.postMessage(options.answers)
        return
      }
      if (message.type === "ditto:web-push-click") taps.push(message.tap)
    }),
  }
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

  it("lets a workflow's newer result replace its last one, and alerts", async () => {
    const { worker, dispatch } = loadWorker(CHROME)
    await dispatch(
      "push",
      fcmPush({
        ...payload,
        data: { ...payload.data, groupKey: "workflow:r1" },
      })
    )
    expect(worker.registration.showNotification).toHaveBeenCalledWith(
      "Task failed",
      expect.objectContaining({
        tag: "workflow:r1",
        renotify: true,
        // A tap still opens this entry.
        data: expect.objectContaining({ id: "n-1" }),
      })
    )
  })

  // Chrome on Android flagged app.heyditto.ai as possible spam after a push
  // whose body was a workflow's raw result object (2026-11-30).
  it("never shows a JSON document as the notification text", async () => {
    const { worker, dispatch } = loadWorker(CHROME)
    const show = worker.registration.showNotification
    const pushBody = async (body: string) => {
      show.mockClear()
      await dispatch(
        "push",
        fcmPush({
          notification: { title: "Feedback triage finished", body },
          data: { notificationId: "n-json" },
        })
      )
      return (show.mock.calls[0] as unknown as [string, { body: string }])[1]
        .body
    }

    expect(
      await pushBody(
        '{"failed": 0, "linked": 0, "created": 2, "decided": 3, "pending": 3, "outcomes": [{"action": "create_issue", "issueUrl": "https://github.com/x/y/issues/1"}]}'
      )
    ).toBe("Created: 2 · Decided: 3 · Pending: 3 · Outcomes: 1")
    expect(await pushBody('{"count": 3, "summary": "Three new issues"}')).toBe(
      "Three new issues"
    )
    expect(await pushBody('"{\\"digest\\":\\"inside\\"}"')).toBe("inside")
    expect(await pushBody('["one", "two"]')).toBe("one; two")
    expect(await pushBody("{}")).toBe("Open Ditto to see the details.")
    const fallback = "Open Ditto to see the details."
    expect(await pushBody('{"failed": 0, "created": 2, "outc')).toBe(fallback)
    expect(await pushBody('[{"a": 1}, {"b"')).toBe(fallback)
    expect(await pushBody('{\\"failed\\": 0, \\"outc')).toBe(fallback)
    expect(await pushBody("[1, 2")).toBe(fallback)
    expect(await pushBody("[ ] review the report")).toBe(
      "[ ] review the report"
    )
    expect(await pushBody("[1] see the note")).toBe("[1] see the note")
    expect(await pushBody("[1, 2, 3] tasks still open")).toBe(
      "[1, 2, 3] tasks still open"
    )
    expect(await pushBody('["standup notes"] and links')).toBe(
      '["standup notes"] and links'
    )
    // A bracket inside a string value does not close the blob.
    expect(await pushBody('{"note": "see [1] here and')).toBe(fallback)
    expect(await pushBody('[1, "un]finished')).toBe(fallback)
    expect(await pushBody('{"failed": 0, "created": 2} summary here')).toBe(
      fallback
    )
    expect(await pushBody('{"a": 1} {"b"')).toBe(fallback)
    expect(
      await pushBody(
        JSON.stringify({ result: { summary: "Workflow finished" }, ok: true })
      )
    ).toBe("Result: Workflow finished · Ok: yes")
    expect(await pushBody('"{\\"failed\\": 0, \\"li')).toBe(fallback)
    expect(
      await pushBody(
        JSON.stringify({ detail: '{"failed": 0, "li', status: "done" })
      )
    ).toBe("Status: done")
    expect(await pushBody(JSON.stringify(['{"failed":0}', "Done"]))).toBe(
      "Failed: 0; Done"
    )
    expect(
      await pushBody(
        JSON.stringify({ summary: "{}", detail: "Build finished" })
      )
    ).toBe("Detail: Build finished")
    expect(await pushBody(JSON.stringify({ "": [1, 2], ok: true }))).toBe(
      "Ok: yes"
    )
    expect(
      await pushBody('{"detail": "{\\"failed\\":0,\\"created\\":2}"}')
    ).toBe("Detail: Created: 2")
    expect(
      await pushBody(
        JSON.stringify({
          result: JSON.stringify(JSON.stringify(JSON.stringify({ x: 1 }))),
        })
      )
    ).toBe("X: 1")
    // Nested past the depth cap: the fallback, never a RangeError.
    expect(await pushBody("[".repeat(40) + '"deep"' + "]".repeat(40))).toBe(
      "Open Ditto to see the details."
    )
    expect(await pushBody({ created: 2 } as unknown as string)).toBe(
      "Created: 2"
    )
    expect(await pushBody("{not json} at all")).toBe("{not json} at all")
    expect(await pushBody("Plain words stay.")).toBe("Plain words stay.")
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

  it("still shows something on WebKit for a push it cannot read", async () => {
    const unreadable = {
      data: {
        json: () => {
          throw new SyntaxError("Unexpected token")
        },
      },
    }
    const { worker, dispatch } = loadWorker(IOS)
    await dispatch("push", unreadable)
    await dispatch("push", { data: null })
    expect(worker.registration.showNotification).toHaveBeenCalledTimes(2)
    expect(worker.registration.showNotification).toHaveBeenCalledWith(
      "Ditto",
      expect.objectContaining({ body: "" })
    )

    // Outside WebKit an unreadable push is dropped.
    const chrome = loadWorker(CHROME)
    await chrome.dispatch("push", unreadable)
    expect(chrome.worker.registration.showNotification).not.toHaveBeenCalled()
  })

  it("hands a tap to an open window so it routes in place", async () => {
    const app = windowClient({ answers: { installed: true } })
    const { worker, dispatch } = loadWorker(CHROME, [app])
    const notification = { close: vi.fn(), data: { id: "n-1", data: {} } }
    await dispatch("notificationclick", { notification })
    expect(notification.close).toHaveBeenCalled()
    expect(app.focus).toHaveBeenCalled()
    expect(app.taps).toEqual([notification.data])
    expect(worker.clients.openWindow).not.toHaveBeenCalled()
  })

  it("prefers the installed app over a browser tab listed ahead of it", async () => {
    const tab = windowClient({ answers: { installed: false }, focused: true })
    const app = windowClient({ answers: { installed: true } })
    const { worker, dispatch } = loadWorker(CHROME, [tab, app])
    const tap = { id: "n-1", data: { href: "/tasks" } }
    await dispatch("notificationclick", {
      notification: { close: vi.fn(), data: tap },
    })
    expect(app.taps).toEqual([tap])
    expect(app.focus).toHaveBeenCalled()
    expect(tab.taps).toEqual([])
    expect(tab.focus).not.toHaveBeenCalled()
    expect(worker.clients.openWindow).not.toHaveBeenCalled()
  })

  it("routes in a browser tab when no installed app is open", async () => {
    const tab = windowClient({ answers: { installed: false } })
    const { worker, dispatch } = loadWorker(CHROME, [tab])
    const tap = { id: "n-1", data: { href: "/tasks" } }
    await dispatch("notificationclick", {
      notification: { close: vi.fn(), data: tap },
    })
    expect(tab.taps).toEqual([tap])
    expect(tab.focus).toHaveBeenCalled()
    expect(worker.clients.openWindow).not.toHaveBeenCalled()
  })

  it("still routes the tap when the window refuses focus", async () => {
    const app = windowClient({ answers: { installed: true } })
    app.focus.mockRejectedValueOnce(new Error("not allowed to focus"))
    const { dispatch } = loadWorker(CHROME, [app])
    const tap = { id: "n-1", data: { href: "/tasks" } }
    await dispatch("notificationclick", {
      notification: { close: vi.fn(), data: tap },
    })
    expect(app.taps).toEqual([tap])
  })

  it("never drops a tap on a window that cannot route it", async () => {
    // An old deploy, or a page still booting, never answers the probe.
    const silent = windowClient({ answers: null })
    const { worker, dispatch } = loadWorker(CHROME, [silent])
    const tap = { id: "n-1", data: { href: "/tasks" } }
    await dispatch("notificationclick", {
      notification: { close: vi.fn(), data: tap },
    })
    expect(silent.focus).not.toHaveBeenCalled()
    expect(silent.taps).toEqual([])
    const opened = new URL(worker.clients.openWindow.mock.calls[0][0])
    expect(JSON.parse(opened.searchParams.get("ditto_push")!)).toEqual(tap)
  })

  it("skips a silent window in favour of one that answers", async () => {
    const silent = windowClient({ answers: null, focused: true })
    const tab = windowClient({ answers: { installed: false } })
    const { worker, dispatch } = loadWorker(CHROME, [silent, tab])
    await dispatch("notificationclick", {
      notification: { close: vi.fn(), data: { id: "n-1", data: {} } },
    })
    expect(tab.taps).toHaveLength(1)
    expect(silent.focus).not.toHaveBeenCalled()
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
