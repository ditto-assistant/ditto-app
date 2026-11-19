import { cleanup, render, screen, waitFor } from "@solidjs/testing-library"
import { createSignal, flush } from "solid-js"
import { afterEach, beforeEach, expect, it, vi } from "vitest"
import DesktopFindInPage from "./DesktopFindInPage"
import type { DittoDesktopCommand } from "@/types/desktop"
const mocks = vi.hoisted(() => ({
  user: () => ({ uid: "owner" }),
  notifyError: vi.fn(),
}))
vi.mock("@/lib/errors", () => ({ notifyError: mocks.notifyError }))
vi.mock("@/hooks/useAuth", () => ({
  useAuth: () => ({ user: () => mocks.user() }),
}))
let command: ((value: DittoDesktopCommand) => void) | undefined
let closed: (() => void) | undefined
const open = vi.fn(),
  close = vi.fn()
beforeEach(() => {
  mocks.notifyError.mockClear()
  mocks.user = () => ({ uid: "owner" })
  open.mockReset().mockResolvedValue({ ok: true })
  close.mockReset().mockResolvedValue({ ok: true })
  window.dittoDesktop = {
    platform: "electron",
    onFindClosed: (callback: () => void) => {
      closed = callback
      return () => {
        closed = undefined
      }
    },
    openFindInPage: open,
    closeFindInPage: close,
    onCommand: (callback: (value: DittoDesktopCommand) => void) => {
      command = callback
      return () => {
        command = undefined
      }
    },
  } as unknown as typeof window.dittoDesktop
})
afterEach(() => {
  cleanup()
  delete window.dittoDesktop
  command = undefined
})
it("opens page find when an editor does not consume the command", async () => {
  render(() => <DesktopFindInPage />)
  await waitFor(() => expect(command).toBeDefined())
  command!("find-in-page")
  expect(open).toHaveBeenCalledOnce()
  command!("settings")
  expect(open).toHaveBeenCalledOnce()
})
it("keeps editor-specific Find in control", async () => {
  render(() => (
    <>
      <input
        aria-label="Editor"
        onKeyDown={(event) => event.preventDefault()}
      />
      <DesktopFindInPage />
    </>
  ))
  screen.getByRole("textbox").focus()
  await waitFor(() => expect(command).toBeDefined())
  command!("find-in-page")
  expect(open).not.toHaveBeenCalled()
})
it("closes private find state on account changes and unmounts", async () => {
  const [uid, setUid] = createSignal("first")
  mocks.user = () => ({ uid: uid() })
  const view = render(() => <DesktopFindInPage />)
  flush()
  setUid("second")
  flush()
  expect(close).toHaveBeenCalledOnce()
  view.unmount()
  expect(close).toHaveBeenCalledTimes(2)
  expect(command).toBeUndefined()
})
it("leaves web and older native shells alone", () => {
  delete window.dittoDesktop
  render(() => <DesktopFindInPage />)
  expect(command).toBeUndefined()
})

it("reports native window failures instead of silently ignoring Find", async () => {
  open.mockResolvedValue({ ok: false })
  render(() => <DesktopFindInPage />)
  await waitFor(() => expect(command).toBeDefined())
  command!("find-in-page")
  await waitFor(() => expect(mocks.notifyError).toHaveBeenCalledOnce())
})

it("returns keyboard focus to the original app field", async () => {
  render(() => (
    <>
      <input aria-label="Composer" />
      <button>Other</button>
      <DesktopFindInPage />
    </>
  ))
  const input = screen.getByRole("textbox")
  input.focus()
  await waitFor(() => expect(command).toBeDefined())
  command!("find-in-page")
  screen.getByRole("button").focus()
  closed!()
  expect(input).toHaveFocus()
})
