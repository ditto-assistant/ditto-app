/// <reference lib="dom" />
import {
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
} from "@solidjs/testing-library"
import { afterEach, describe, expect, it, vi } from "vitest"
import type { ConfirmationDialogConfig } from "@/hooks/useConfirmationDialog"
import { DittoHTTPError } from "@/types/errors"
import ClearSearchHistory from "./ClearSearchHistory"

const mocks = vi.hoisted(() => ({
  clear: vi.fn(),
  confirm: vi.fn(),
  success: vi.fn(),
  error: vi.fn(),
  toastError: vi.fn(),
}))
vi.mock("@/api/searchHistory", () => ({ clearSearchHistory: mocks.clear }))
vi.mock("@/hooks/useConfirmationDialog", () => ({
  useConfirmationDialog: () => ({ showConfirmationDialog: mocks.confirm }),
}))
vi.mock("@/lib/toast", () => ({
  toast: { success: mocks.success, error: mocks.toastError },
}))
vi.mock("@/lib/errors", () => ({ notifyError: mocks.error }))

const dialog = () =>
  mocks.confirm.mock.calls[0]?.[0] as ConfirmationDialogConfig

describe("ClearSearchHistory", () => {
  afterEach(() => {
    cleanup()
    vi.clearAllMocks()
  })

  it("asks first and deletes nothing until the person confirms", () => {
    render(() => <ClearSearchHistory uid="me" />)
    expect(screen.getByText(/your other Spaces are not included/)).toBeVisible()
    fireEvent.click(
      screen.getByRole("button", { name: "Clear search history" })
    )
    expect(mocks.confirm).toHaveBeenCalledOnce()
    expect(dialog().variant).toBe("destructive")
    expect(dialog().content).toMatch(/Your memories stay/)
    expect(dialog().content).toMatch(/other Spaces are not cleared/)
    expect(mocks.clear).not.toHaveBeenCalled()
  })

  it("clears the signed-in person's history after confirming", async () => {
    mocks.clear.mockResolvedValue({ ok: { deleted: 3 }, err: undefined })
    render(() => <ClearSearchHistory uid="me" />)
    fireEvent.click(
      screen.getByRole("button", { name: "Clear search history" })
    )
    await dialog().onConfirm?.()
    expect(mocks.clear).toHaveBeenCalledExactlyOnceWith("me")
    expect(mocks.success).toHaveBeenCalledWith("Search history cleared")
    expect(mocks.error).not.toHaveBeenCalled()
  })

  it("says so when clearing failed", async () => {
    mocks.clear.mockResolvedValue({ err: new Error("offline") })
    render(() => <ClearSearchHistory uid="me" />)
    fireEvent.click(
      screen.getByRole("button", { name: "Clear search history" })
    )
    await dialog().onConfirm?.()
    expect(mocks.success).not.toHaveBeenCalled()
    await waitFor(() => expect(mocks.error).toHaveBeenCalledOnce())
  })

  it("says nothing was deleted when the server is too old", async () => {
    mocks.clear.mockResolvedValue({
      err: new DittoHTTPError(404, "404 page not found"),
    })
    render(() => <ClearSearchHistory uid="me" />)
    fireEvent.click(
      screen.getByRole("button", { name: "Clear search history" })
    )
    await dialog().onConfirm?.()
    expect(mocks.toastError).toHaveBeenCalledWith(
      "Couldn't clear your search history",
      { description: expect.stringMatching(/Nothing was deleted/) }
    )
    expect(mocks.error).not.toHaveBeenCalled()
    expect(mocks.success).not.toHaveBeenCalled()
  })

  it("says why an organization's memory is refused", async () => {
    mocks.clear.mockResolvedValue({
      err: new DittoHTTPError(403, "refused", {
        payload: { code: "search_history_org_memory" },
      }),
    })
    render(() => <ClearSearchHistory uid="me" />)
    fireEvent.click(
      screen.getByRole("button", { name: "Clear search history" })
    )
    await dialog().onConfirm?.()
    expect(mocks.toastError).toHaveBeenCalledWith(
      "Couldn't clear your search history",
      { description: expect.stringMatching(/belongs to your organization/) }
    )
    expect(mocks.error).not.toHaveBeenCalled()
  })

  it("cannot be started twice while it is clearing", async () => {
    let finish = (_: unknown) => {}
    mocks.clear.mockReturnValue(new Promise((resolve) => (finish = resolve)))
    render(() => <ClearSearchHistory uid="me" />)
    const button = screen.getByRole("button", { name: "Clear search history" })
    fireEvent.click(button)
    const done = dialog().onConfirm?.()
    await waitFor(() => expect(button).toBeDisabled())
    await dialog().onConfirm?.()
    expect(mocks.clear).toHaveBeenCalledOnce()
    finish({ ok: { deleted: 0 }, err: undefined })
    await done
    await waitFor(() => expect(button).toBeEnabled())
  })
})
