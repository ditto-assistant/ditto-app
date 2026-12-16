import { EventEmitter } from "node:events"
import { expect, it, vi } from "vitest"
import { bindBrowserPasskeys, GOOGLE_PASSKEY_ORIGINS } from "./browserPasskeys"

const show = vi.hoisted(() => vi.fn())
vi.mock("electron", () => ({ dialog: { showMessageBox: show } }))

function fixture() {
  show.mockReset()
  const session = new EventEmitter()
  const frame = { origin: "https://accounts.google.com" }
  const webContents = Object.assign(new EventEmitter(), { mainFrame: frame })
  const win = Object.assign(new EventEmitter(), {
    webContents,
    isDestroyed: () => false,
  })
  const popups = new Set<Electron.BrowserWindow>()
  bindBrowserPasskeys(
    session as Electron.Session,
    win as unknown as Electron.BrowserWindow,
    GOOGLE_PASSKEY_ORIGINS,
    popups
  )
  function request(sender = frame) {
    const settled = Promise.withResolvers<string | undefined>()
    const done = Object.assign(vi.fn(settled.resolve), {
      result: settled.promise,
    })
    session.emit(
      "select-webauthn-account",
      {},
      {
        frame: sender,
        relyingPartyId: "google.com",
        accounts: [
          { name: "one", credentialId: "a" },
          { name: "two", credentialId: "b" },
        ],
      },
      done
    )
    return done
  }
  return { request, win, frame, session, popups }
}

it("uses only the requesting window and its exact top origin", async () => {
  const { request, win, frame } = fixture()
  show.mockResolvedValue({ response: 1 })
  const other = request({ ...frame })
  const done = request()
  expect(await other.result).toBe(undefined)
  expect(done).toHaveBeenCalledOnce()
  expect(show).not.toHaveBeenCalled()
  const chosen = request()
  expect(await chosen.result).toBe("b")
  expect(show).toHaveBeenCalledWith(
    win,
    expect.objectContaining({ buttons: ["one", "two", "Cancel"] })
  )
  frame.origin = "https://accounts.google.com.example"
  const denied = request()
  expect(await denied.result).toBe(undefined)
  expect(show).toHaveBeenCalledOnce()
})

it("cancels a pending choice on navigation and detaches on close", async () => {
  const { request, win, session } = fixture()
  const answer = Promise.withResolvers<{ response: number }>()
  show.mockReturnValue(answer.promise)
  const done = request()
  win.webContents.emit("did-start-navigation", { isMainFrame: false })
  win.webContents.emit("did-start-navigation", {
    isMainFrame: true,
    isSameDocument: true,
  })
  expect(done).not.toHaveBeenCalled()
  win.webContents.emit("did-start-navigation", { isMainFrame: true })
  expect(done).toHaveBeenCalledWith(undefined)
  const pending = request()
  win.emit("closed")
  expect(pending).toHaveBeenCalledWith(undefined)
  expect(session.listenerCount("select-webauthn-account")).toBe(0)
  answer.resolve({ response: 0 })
  await new Promise((resolve) => setImmediate(resolve))
  expect(done).toHaveBeenCalledOnce()
  expect(pending).toHaveBeenCalledOnce()
})

it("parents an allowed SSO prompt only to the registered popup", async () => {
  const { request, popups } = fixture()
  const frame = { origin: "https://accounts.google.com" }
  const popup = Object.assign(new EventEmitter(), {
    isDestroyed: () => false,
    webContents: Object.assign(new EventEmitter(), { mainFrame: frame }),
  })
  popups.add(popup as unknown as Electron.BrowserWindow)
  show.mockResolvedValue({ response: 0 })
  expect(await request(frame).result).toBe("a")
  expect(show).toHaveBeenCalledWith(popup, expect.anything())
  popups.clear()
  expect(await request(frame).result).toBeUndefined()
})
