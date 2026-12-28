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
import ClearSearchHistory from "./ClearSearchHistory"

const mocks = vi.hoisted(() => ({
  clear: vi.fn(),
  confirm: vi.fn(),
  success: vi.fn(),
  error: vi.fn(),
}))
vi.mock("@/api/searchHistory", () => ({ clearSearchHistory: mocks.clear }))
vi.mock("@/hooks/useConfirmationDialog", () => ({
  useConfirmationDialog: () => ({ showConfirmationDialog: mocks.confirm }),
}))
vi.mock("@/lib/toast", () => ({ toast: { success: mocks.success } }))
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
    expect(screen.getByText(/shared Spaces are not included/)).toBeVisible()
    fireEvent.click(
      screen.getByRole("button", { name: "Clear search history" })
    )
    expect(mocks.confirm).toHaveBeenCalledOnce()
    expect(dialog().variant).toBe("destructive")
    expect(dialog().content).toMatch(/Your memories stay/)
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
})
