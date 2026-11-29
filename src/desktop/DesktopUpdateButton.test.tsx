import { fireEvent, render, screen, waitFor } from "@solidjs/testing-library"
import { afterEach, describe, expect, it, vi } from "vitest"
import type { DittoDesktopUpdateSnapshot } from "@/types/desktop"
import { DesktopUpdateButton } from "./DesktopUpdateButton"
import { CHECK_RESULT_MS, presentUpdate } from "./desktopUpdate"

const base: DittoDesktopUpdateSnapshot = {
  kind: "idle",
  version: null,
  currentVersion: "3.30.0",
  percent: null,
  manual: false,
  failed: null,
  checkedAt: null,
  seq: 0,
}
let seq = 0
const at = (patch: Partial<DittoDesktopUpdateSnapshot>) => ({
  ...base,
  seq: ++seq,
  ...patch,
})

function fakeShell(initial: DittoDesktopUpdateSnapshot) {
  let push: (value: unknown) => void = () => {}
  const api = {
    state: vi.fn(async () => initial),
    check: vi.fn(async () => initial),
    download: vi.fn(async () =>
      at({ kind: "downloading", version: "3.31.0", percent: 0 })
    ),
    install: vi.fn(async () => initial),
    onState: vi.fn((callback: (value: unknown) => void) => {
      push = callback
      return () => {
        push = () => {}
      }
    }),
  }
  window.dittoDesktop = {
    updates: api,
  } as unknown as typeof window.dittoDesktop
  return { api, push: (value: unknown) => push(value) }
}

afterEach(() => {
  delete (window as { dittoDesktop?: unknown }).dittoDesktop
})

describe("presentUpdate", () => {
  it("stays hidden for quiet background states", () => {
    expect(presentUpdate(at({ kind: "idle" }), 0)).toBeNull()
    expect(presentUpdate(at({ kind: "checking" }), 0)).toBeNull()
    expect(presentUpdate(at({ kind: "current", checkedAt: 0 }), 0)).toBeNull()
    expect(
      presentUpdate(at({ kind: "error", failed: "check", checkedAt: 0 }), 0)
    ).toBeNull()
  })

  it("shows a manual check's answer only briefly", () => {
    const current = at({ kind: "current", manual: true, checkedAt: 1000 })
    expect(presentUpdate(current, 1000)?.inline).toBe("current")
    expect(presentUpdate(current, 1000 + CHECK_RESULT_MS)).toBeNull()
  })

  it("keeps an update to take, and a failed download, on screen", () => {
    expect(
      presentUpdate(at({ kind: "available", version: "3.31.0" }), 0)?.action
    ).toBe("download")
    expect(presentUpdate(at({ kind: "ready" }), 9e12)?.action).toBe("restart")
    expect(
      presentUpdate(at({ kind: "error", failed: "download" }), 9e12)
    ).toEqual({ icon: "warning", action: "download", inline: null })
  })
})

describe("DesktopUpdateButton", () => {
  it("renders nothing in a shell without the updates bridge", () => {
    const { container } = render(() => <DesktopUpdateButton />)
    expect(container.innerHTML).toBe("")
  })

  it("subscribes before asking, then stays hidden while there is no update", async () => {
    const shell = fakeShell(at({ kind: "current" }))
    const { container } = render(() => <DesktopUpdateButton />)
    // Both happen while the button sets up.
    expect(shell.api.state).toHaveBeenCalledOnce()
    await Promise.resolve()
    expect(shell.api.onState.mock.invocationCallOrder[0]).toBeLessThan(
      shell.api.state.mock.invocationCallOrder[0]
    )
    expect(container.querySelector(".desktop-update")).toBeNull()
  })

  it("downloads on press, fills the ring, then offers a restart", async () => {
    const shell = fakeShell(at({ kind: "available", version: "3.31.0" }))
    render(() => <DesktopUpdateButton />)
    const button = await screen.findByRole("button", {
      name: "Update to Ditto 3.31.0",
    })
    fireEvent.click(button)
    expect(shell.api.download).toHaveBeenCalledOnce()

    shell.push(at({ kind: "downloading", version: "3.31.0", percent: 40 }))
    const downloading = await screen.findByRole("button", {
      name: "Downloading Ditto 3.31.0 · 40%",
    })
    const fill = downloading.querySelector(".desktop-update__ring-fill")!
    const circumference = 2 * Math.PI * 14
    expect(Number(fill.getAttribute("stroke-dashoffset"))).toBeCloseTo(
      circumference * 0.6
    )

    shell.push(at({ kind: "ready", version: "3.31.0" }))
    fireEvent.click(
      await screen.findByRole("button", {
        name: "Restart to update to Ditto 3.31.0",
      })
    )
    // Nothing restarts until the person confirms.
    expect(shell.api.install).not.toHaveBeenCalled()
    fireEvent.click(await screen.findByRole("button", { name: "Restart now" }))
    expect(shell.api.install).toHaveBeenCalledOnce()
  })

  it("answers a manual check with a capsule that fades", async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true })
    try {
      const shell = fakeShell(at({ kind: "idle" }))
      render(() => <DesktopUpdateButton />)
      expect(shell.api.state).toHaveBeenCalled()
      shell.push(at({ kind: "checking", manual: true }))
      await screen.findByRole("button", { name: "Checking for updates…" })
      shell.push(at({ kind: "current", manual: true, checkedAt: Date.now() }))
      expect(await screen.findByText("Up to date")).toBeTruthy()
      await vi.advanceTimersByTimeAsync(CHECK_RESULT_MS + 100)
      await waitFor(() => expect(screen.queryByText("Up to date")).toBeNull())
    } finally {
      vi.useRealTimers()
    }
  })

  it("says so when the restart does not start", async () => {
    const shell = fakeShell(at({ kind: "ready", version: "3.31.0" }))
    shell.api.install.mockRejectedValueOnce(new Error("Restart failed"))
    render(() => <DesktopUpdateButton />)
    fireEvent.click(
      await screen.findByRole("button", {
        name: "Restart to update to Ditto 3.31.0",
      })
    )
    fireEvent.click(await screen.findByRole("button", { name: "Restart now" }))
    expect((await screen.findByRole("alert")).textContent).toContain(
      "Couldn't restart Ditto"
    )
    expect(shell.api.install).toHaveBeenCalledOnce()
  })

  it("ignores malformed shell messages", async () => {
    const shell = fakeShell(at({ kind: "available", version: "3.31.0" }))
    render(() => <DesktopUpdateButton />)
    await screen.findByRole("button", { name: "Update to Ditto 3.31.0" })
    shell.push({ kind: "explode" })
    shell.push(null)
    expect(
      screen.getByRole("button", { name: "Update to Ditto 3.31.0" })
    ).toBeTruthy()
  })
})
