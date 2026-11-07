import { createSignal, flush } from "solid-js"
import { cleanup, fireEvent, render, screen } from "@solidjs/testing-library"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import GateUpdateNotice from "./GateUpdateNotice"

const mocks = vi.hoisted(() => ({
  state: {
    status: "idle",
    currentVersion: "3.11.1",
    needsRefresh: false,
    justUpdated: false,
  },
  applyUpdate: vi.fn(),
  applying: (() => false) as () => boolean,
  applyError: (() => undefined) as () => string | undefined,
}))
vi.mock("@/lib/updateService", () => ({
  getUpdateState: () => ({ ...mocks.state }),
  applyUpdate: mocks.applyUpdate,
  updateApplying: () => mocks.applying(),
  updateApplyError: () => mocks.applyError(),
  UPDATE_READY: "update-ready",
  UPDATE_ERROR: "update-error",
}))

const ready = (detail: Partial<typeof mocks.state>) =>
  window.dispatchEvent(
    new CustomEvent("update-ready", { detail: { ...mocks.state, ...detail } })
  )

beforeEach(() => {
  Object.assign(mocks.state, { status: "idle", needsRefresh: false })
  mocks.applying = () => false
  mocks.applyError = () => undefined
  vi.clearAllMocks()
})
afterEach(cleanup)

describe("GateUpdateNotice", () => {
  it("stays out of the way when no update is waiting", () => {
    render(() => <GateUpdateNotice />)
    expect(screen.queryByTestId("gate-update-notice")).toBeNull()
  })

  it("offers an update that was already waiting before the gate opened", () => {
    Object.assign(mocks.state, { status: "update-ready", needsRefresh: true })
    render(() => <GateUpdateNotice />)
    fireEvent.click(screen.getByRole("button", { name: "Update now" }))
    expect(mocks.applyUpdate).toHaveBeenCalledTimes(1)
  })

  it("appears when an update becomes ready while the gate is open", () => {
    render(() => <GateUpdateNotice />)
    ready({ status: "update-ready", needsRefresh: true })
    flush()
    expect(screen.getByTestId("gate-update-notice")).toBeInTheDocument()
  })

  it("appears when the running build is found to be outdated", () => {
    render(() => <GateUpdateNotice />)
    window.dispatchEvent(
      new CustomEvent("update-error", { detail: { outdated: true } })
    )
    flush()
    expect(screen.getByTestId("gate-update-notice")).toBeInTheDocument()
  })

  it("shows the update in progress and a failed one", () => {
    const [applying, setApplying] = createSignal(true)
    const [error, setError] = createSignal<string>()
    mocks.applying = applying
    mocks.applyError = error
    Object.assign(mocks.state, { status: "update-ready", needsRefresh: true })
    render(() => <GateUpdateNotice />)
    const button = screen.getByTestId("gate-update-apply")
    expect(button).toBeDisabled()
    expect(button).toHaveAttribute("aria-busy", "true")

    setApplying(false)
    setError("activation failed")
    flush()
    expect(button).not.toBeDisabled()
    expect(
      screen.getByText("The update didn’t finish. Try again.")
    ).toBeInTheDocument()
  })
})
