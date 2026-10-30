import { flush } from "solid-js"
import { fireEvent, render, screen, waitFor } from "@solidjs/testing-library"
import { afterEach, describe, expect, it, vi } from "vitest"

import { ModalId, ModalProvider, useModal } from "./useModal"

const mocks = vi.hoisted(() => ({ applyUpdate: vi.fn() }))
vi.mock("@/lib/updateService", () => ({
  applyUpdate: mocks.applyUpdate,
  updateApplying: () => false,
  updateApplyError: () => undefined,
}))
vi.mock("@/lib/haptics", () => ({
  HapticPattern: { Medium: "medium" },
  triggerHaptic: vi.fn(),
}))

function OpenPanel() {
  const modal = useModal()
  return (
    <button onClick={modal.createOpenHandler(ModalId.feedback)}>
      Open panel
    </button>
  )
}

describe("modal load failure drawer", () => {
  afterEach(() => vi.restoreAllMocks())

  it("retries the failed panel through the shared drawer without closing its request", async () => {
    vi.spyOn(console, "error").mockImplementation(() => {})
    let shouldFail = true
    render(() => (
      <ModalProvider
        registry={{
          [ModalId.feedback]: {
            component: () => {
              if (shouldFail) throw new Error("chunk unavailable")
              return <div>Panel loaded</div>
            },
          },
        }}
      >
        <OpenPanel />
      </ModalProvider>
    ))
    fireEvent.click(screen.getByRole("button", { name: "Open panel" }))
    const drawer = await screen.findByRole("dialog", {
      name: "Couldn’t open this panel",
    })
    flush()
    expect(drawer).toHaveClass("v2-top-drawer-dialog")
    flush()
    expect(drawer.closest("#v2-top-drawer-root")).not.toBeNull()
    shouldFail = false
    fireEvent.click(screen.getByRole("button", { name: "Try again" }))
    flush()
    expect(await screen.findByText("Panel loaded")).toBeInTheDocument()
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull())
  })

  it("uses the draft-preserving reload action", async () => {
    vi.spyOn(console, "error").mockImplementation(() => {})
    render(() => (
      <ModalProvider
        registry={{
          [ModalId.feedback]: {
            component: () => {
              throw new Error("chunk unavailable")
            },
          },
        }}
      >
        <OpenPanel />
      </ModalProvider>
    ))
    fireEvent.click(screen.getByRole("button", { name: "Open panel" }))
    fireEvent.click(await screen.findByRole("button", { name: "Reload Ditto" }))
    flush()
    expect(mocks.applyUpdate).toHaveBeenCalledOnce()
  })
})
