/// <reference lib="dom" />
import { cleanup, fireEvent, render, screen } from "@solidjs/testing-library"
import { afterEach, describe, expect, it, vi } from "vitest"
import { DittoHandleForm } from "./DittoHandleForm"

const mocks = vi.hoisted(() => ({ setHandle: vi.fn() }))

vi.mock("@/hooks/useUser", () => ({
  useSetDittoHandle: () => ({ mutate: mocks.setHandle, isPending: false }),
}))

describe("DittoHandleForm (DITTO-1766)", () => {
  afterEach(cleanup)

  it.each([20, 21])(
    "validates all %i letters pasted after @",
    async (length) => {
      render(() => <DittoHandleForm />)
      const field = screen.getByLabelText("Ditto handle") as HTMLInputElement
      const handle = "a".repeat(length)
      expect(field).not.toHaveAttribute("maxlength")
      await fireEvent.input(field, {
        target: { value: `   @${handle}` },
      })
      expect(field.value).toBe(handle)
      expect(
        screen.getByRole("button", { name: "Save handle" })
      ).toHaveProperty("disabled", length > 20)
    }
  )

  it("keeps the caret before the existing suffix after stripping @", async () => {
    render(() => <DittoHandleForm />)
    const field = screen.getByLabelText("Ditto handle") as HTMLInputElement
    field.value = "  @mayarivera"
    field.setSelectionRange(7, 7)
    await fireEvent.input(field)
    expect(field.value).toBe("mayarivera")
    expect(field.selectionStart).toBe(4)
    expect(field.selectionEnd).toBe(4)
  })

  it("shows the rule a handle breaks inline", async () => {
    render(() => <DittoHandleForm />)
    const field = screen.getByLabelText("Ditto handle") as HTMLInputElement
    // An untouched field explains the rule rather than calling it wrong.
    expect(field).not.toHaveAttribute("aria-invalid")

    await fireEvent.input(field, { target: { value: "a b" } })
    expect(field).toHaveAttribute("aria-invalid", "true")
    expect(
      document.getElementById(field.getAttribute("aria-describedby")!)
    ).toHaveTextContent("Use only letters, numbers, or underscores.")
    expect(screen.getByRole("button", { name: "Save handle" })).toBeDisabled()

    await fireEvent.input(field, { target: { value: "@someone" } })
    expect(field.value).toBe("someone")
    expect(field).not.toHaveAttribute("aria-invalid")
    expect(
      screen.getByRole("button", { name: "Save handle" })
    ).not.toBeDisabled()
  })
})
