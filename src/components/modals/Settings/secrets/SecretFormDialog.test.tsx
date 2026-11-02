import { flush } from "solid-js"
import { cleanup, fireEvent, render, screen } from "@solidjs/testing-library"
import { toast } from "@/lib/toast"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import SecretFormDialog, { widensSecretAccess } from "./SecretFormDialog"

const mutations = vi.hoisted(() => ({ put: vi.fn(), patch: vi.fn() }))

vi.mock("@/hooks/useSecrets", () => ({
  usePutSecret: () => ({ mutate: mutations.put, isPending: false }),
  usePatchSecret: () => ({ mutate: mutations.patch, isPending: false }),
  useSecretsVocabulary: () => ({ isPending: true, isSuccess: false }),
}))

beforeEach(() => {
  vi.clearAllMocks()
  mutations.put.mockResolvedValue({})
  mutations.patch.mockResolvedValue({})
})
afterEach(cleanup)

describe("secret name submission", () => {
  const fillForm = (name: string) => {
    render(() => <SecretFormDialog open onClose={vi.fn()} />)
    flush()
    const input = screen.getByLabelText("Name") as HTMLInputElement
    fireEvent.input(input, { target: { value: name } })
    flush()
    fireEvent.input(screen.getByLabelText("Value"), {
      target: { value: "synthetic-BlockMachine-Key-42" },
    })
    flush()
    fireEvent.input(screen.getByLabelText("Vault passphrase"), {
      target: { value: "synthetic-test-passphrase" },
    })
    flush()
    const form = input.closest("form")
    if (!form) throw new Error("The secret form did not render")
    return { input, form }
  }

  it("submits the reported mixed-case name in the backend's accepted format", () => {
    const { input, form } = fillForm("Blockmachine")
    fireEvent.submit(form)
    flush()
    expect(mutations.put).toHaveBeenCalledExactlyOnceWith(
      expect.objectContaining({
        name: "BLOCKMACHINE",
        value: "synthetic-BlockMachine-Key-42",
        passphrase: "synthetic-test-passphrase",
      })
    )
    expect(input).toHaveValue("BLOCKMACHINE")
    expect(input).toHaveAccessibleDescription(/Letters become uppercase/)
  })

  it.each([
    "https://rpc.blockmachine.io",
    "Blockmachine API key",
    "BLOCKMACHINE-KEY",
    "1BLOCKMACHINE",
    "KEY".repeat(22),
  ])("explains an invalid name without sending it: %s", (name) => {
    const { input, form } = fillForm(name)
    fireEvent.submit(form)
    flush()
    expect(mutations.put).not.toHaveBeenCalled()
    expect(mutations.patch).not.toHaveBeenCalled()
    expect(toast.error).toHaveBeenCalledWith(
      expect.stringContaining("Use a name like BLOCKMACHINE_API_KEY")
    )
    expect(input).toHaveAttribute("aria-invalid", "true")
  })

  it("keeps the displayed name uppercase when re-entering the same name", () => {
    const { input, form } = fillForm("BLOCKMACHINE_API_KEY")
    fireEvent.input(input, { target: { value: "blockmachine_api_key" } })
    flush()
    expect(input).toHaveValue("BLOCKMACHINE_API_KEY")
    fireEvent.submit(form)
    flush()
    expect(mutations.put).toHaveBeenCalledWith(
      expect.objectContaining({ name: "BLOCKMACHINE_API_KEY" })
    )
  })

  it("accepts the backend's 64-character limit", () => {
    const name = "A".repeat(64)
    const { form } = fillForm(name)
    fireEvent.submit(form)
    flush()
    expect(mutations.put).toHaveBeenCalledWith(
      expect.objectContaining({ name })
    )
  })

  it("keeps the cursor in place when editing a name", () => {
    const { input } = fillForm("BLOCKMACHINE_KEY")
    input.value = "BLOCKMACHINE_API_KEY"
    input.setSelectionRange(16, 16)
    flush()
    fireEvent.input(input)
    flush()
    expect(input.selectionStart).toBe(16)
    expect(input.selectionEnd).toBe(16)
  })

  it("maps the cursor past an expanded uppercase character", () => {
    const { input, form } = fillForm("KEY")
    input.value = "ß"
    input.setSelectionRange(1, 1)
    flush()
    fireEvent.input(input)
    flush()
    expect(input).toHaveValue("SS")
    expect(input.selectionStart).toBe(2)
    expect(input.selectionEnd).toBe(2)
    input.setRangeText("X", input.selectionStart!, input.selectionEnd!, "end")
    flush()
    fireEvent.input(input)
    flush()
    fireEvent.submit(form)
    flush()
    expect(mutations.put).toHaveBeenCalledWith(
      expect.objectContaining({ name: "SSX" })
    )
  })

  it.each(["BLOCKMACHINE_API_KEY", "Blockmachine"])(
    "preserves an existing name and scope when editing access: %s",
    (name) => {
      render(() => (
        <SecretFormDialog
          open
          onClose={vi.fn()}
          secret={{
            name,
            scope: "blockmachine",
            tier: "standard",
            kind: "opaque",
            accessMode: "ask",
            allowedHosts: [],
            allowedSurfaces: [],
            createdAt: "2026-10-02T12:00:00Z",
            updatedAt: "2026-10-02T12:00:00Z",
          }}
        />
      ))
      flush()
      const input = screen.getByLabelText("Name")
      expect(input).toBeDisabled()
      const form = input.closest("form")
      if (!form) throw new Error("The edit form did not render")
      fireEvent.submit(form)
      flush()
      expect(mutations.put).not.toHaveBeenCalled()
      expect(mutations.patch).toHaveBeenCalledExactlyOnceWith(
        expect.objectContaining({
          name,
          scope: "blockmachine",
          passphrase: undefined,
        })
      )
    }
  )
})

const unrestricted = {
  accessMode: "ask",
  allowedHosts: [],
  allowedSurfaces: [],
}

describe("widensSecretAccess", () => {
  it("treats adding restrictions to an unrestricted policy as narrowing", () => {
    expect(
      widensSecretAccess(unrestricted, {
        accessMode: "ask",
        allowedHosts: ["api.stripe.com"],
        allowedSurfaces: ["chat"],
      })
    ).toBe(false)
  })

  it("treats removing an existing restriction as widening", () => {
    expect(
      widensSecretAccess(
        {
          accessMode: "ask",
          allowedHosts: ["api.stripe.com"],
          allowedSurfaces: ["chat"],
        },
        unrestricted
      )
    ).toBe(true)
  })

  it("treats adding a destination outside an existing allowlist as widening", () => {
    expect(
      widensSecretAccess(
        {
          accessMode: "ask",
          allowedHosts: ["api.stripe.com"],
          allowedSurfaces: ["chat"],
        },
        {
          accessMode: "ask",
          allowedHosts: ["api.stripe.com", "api.example.com"],
          allowedSurfaces: ["chat"],
        }
      )
    ).toBe(true)
  })
})
