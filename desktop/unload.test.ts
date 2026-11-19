import { EventEmitter } from "node:events"
import type { App, BrowserWindow } from "electron"
import { describe, expect, it, vi } from "vitest"
import {
  installDesktopQuitDrain,
  installDesktopUnloadConfirmation,
} from "./unload"

const veto = () => ({ preventDefault: vi.fn() })
function signal() {
  let resolve!: () => void
  const promise = new Promise<void>((done) => {
    resolve = done
  })
  return { promise, resolve }
}
const windowFixture = () => {
  const window = Object.assign(new EventEmitter(), {
    webContents: new EventEmitter(),
    isDestroyed: vi.fn(() => false),
  })
  return { window, native: window as unknown as BrowserWindow }
}

describe("desktop guarded unload", () => {
  it.each([0, 1, -1])(
    "allows leaving only after explicit Leave (%s)",
    (choice) => {
      const { window, native } = windowFixture()
      const confirm = vi.fn(() => choice)
      installDesktopUnloadConfirmation(native, confirm)
      const event = veto()
      window.webContents.emit("will-prevent-unload", event)
      expect(confirm).toHaveBeenCalledWith(
        native,
        expect.objectContaining({
          buttons: ["Stay", "Leave"],
          defaultId: 0,
          cancelId: 0,
        })
      )
      // Electron's preventDefault here overrides the renderer's unload veto.
      expect(event.preventDefault).toHaveBeenCalledTimes(choice === 1 ? 1 : 0)
    }
  )

  it("leaves clean window closes alone", () => {
    const { window, native } = windowFixture()
    const confirm = vi.fn()
    installDesktopUnloadConfirmation(native, confirm)
    window.emit("close", veto())
    expect(confirm).not.toHaveBeenCalled()
  })

  it("does not prompt a destroyed window", () => {
    const { window, native } = windowFixture()
    const confirm = vi.fn()
    installDesktopUnloadConfirmation(native, confirm)
    window.isDestroyed.mockReturnValue(true)
    window.webContents.emit("will-prevent-unload", veto())
    expect(confirm).not.toHaveBeenCalled()
  })
})

describe("desktop quit draining", () => {
  const fixture = (hasRuntime = true) => {
    const quit = signal()
    const app = Object.assign(new EventEmitter(), { quit: vi.fn(quit.resolve) })
    let resolve!: () => void
    const pending = new Promise<void>((done) => {
      resolve = done
    })
    const options = {
      hasRuntime: vi.fn(() => hasRuntime),
      onStart: vi.fn(),
      drain: vi.fn(() => pending),
      onError: vi.fn(),
    }
    installDesktopQuitDrain(app as unknown as Pick<App, "on" | "quit">, options)
    return { app, options, resolve, quit }
  }

  it("keeps work alive through a canceled quit, then drains once after windows allow it", async () => {
    const { app, options, resolve, quit } = fixture()
    // A guarded window can cancel quit between before-quit and will-quit.
    app.emit("before-quit", veto())
    const { window, native } = windowFixture()
    installDesktopUnloadConfirmation(native, () => 0)
    window.webContents.emit("will-prevent-unload", veto())
    expect(options.onStart).not.toHaveBeenCalled()
    expect(options.drain).not.toHaveBeenCalled()
    const event = veto()
    app.emit("will-quit", event)
    options.hasRuntime.mockReturnValue(false)
    const repeated = veto()
    app.emit("will-quit", repeated)
    expect(repeated.preventDefault).toHaveBeenCalledOnce()
    expect(event.preventDefault).toHaveBeenCalledOnce()
    expect(options.drain).toHaveBeenCalledOnce()
    expect(options.onStart).toHaveBeenCalledOnce()
    expect(app.quit).not.toHaveBeenCalled()
    resolve()
    await quit.promise
    expect(app.quit).toHaveBeenCalledOnce()
    const finalQuit = veto()
    app.emit("will-quit", finalQuit)
    expect(finalQuit.preventDefault).not.toHaveBeenCalled()
  })

  it("does not defer quitting when there is no runtime", () => {
    const { app, options } = fixture(false)
    const event = veto()
    app.emit("will-quit", event)
    expect(event.preventDefault).not.toHaveBeenCalled()
    expect(options.onStart).not.toHaveBeenCalled()
  })

  it("waits for every service when shutdowns finish in different orders", async () => {
    const app = Object.assign(new EventEmitter(), { quit: vi.fn() })
    let exited = false
    let calls = 0
    const retried = signal(),
      done = signal()
    app.quit.mockImplementation(() => {
      const event = veto()
      app.emit("will-quit", event)
      exited = event.preventDefault.mock.calls.length === 0
      if (++calls === 2) retried.resolve()
      if (exited) done.resolve()
    })
    const finish: (() => void)[] = []
    const close = [0, 1].map(() => {
      let running = true
      const pending = new Promise<void>((resolve) => finish.push(resolve))
      const drain = vi.fn(() => pending)
      installDesktopQuitDrain(app as unknown as Pick<App, "on" | "quit">, {
        hasRuntime: () => running,
        onStart: () => {
          running = false
        },
        drain,
        onError: vi.fn(),
      })
      return drain
    })
    app.quit()
    expect(exited).toBe(false)
    finish[0]()
    await retried.promise
    expect(exited).toBe(false)
    finish[1]()
    await done.promise
    expect(exited).toBe(true)
    for (const drain of close) expect(drain).toHaveBeenCalledOnce()
  })

  it("reports a drain failure and still completes quitting", async () => {
    const quit = signal()
    const app = Object.assign(new EventEmitter(), { quit: vi.fn(quit.resolve) })
    const failure = new Error("drain failed")
    const report = vi.fn()
    installDesktopQuitDrain(app as unknown as Pick<App, "on" | "quit">, {
      hasRuntime: () => true,
      onStart: vi.fn(),
      drain: () => Promise.reject(failure),
      onError: report,
    })
    app.emit("will-quit", veto())
    await quit.promise
    expect(app.quit).toHaveBeenCalledOnce()
    expect(report).toHaveBeenCalledWith(failure)
  })
})
