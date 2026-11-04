import { flush } from "solid-js"
import { cleanup, fireEvent, render, screen } from "@solidjs/testing-library"
import { toast } from "@/lib/toast"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import SecretFormDialog, { widensSecretAccess } from "./SecretFormDialog"

const mutations = vi.hoisted(() => ({ put: vi.fn(), patch: vi.fn() }))
const flags = vi.hoisted(() => ({ discord: true }))

vi.mock("@/hooks/useFeatures", () => ({
  useFeature: (key: string) => () => key === "discord" && flags.discord,
}))

vi.mock("@/hooks/useSecrets", () => ({
  usePutSecret: () => ({ mutate: mutations.put, isPending: false }),
  usePatchSecret: () => ({ mutate: mutations.patch, isPending: false }),
  useSecretsVocabulary: () => ({ isPending: true, isSuccess: false }),
}))

beforeEach(() => {
  vi.clearAllMocks()
  flags.discord = true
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

describe("Discord bot credentials", () => {
  // Shaped like a bot token (id.timestamp.hmac); not a real one.
  const TOKEN =
    "MTAwMDAwMDAwMDAwMDAwMDAw.GsYnth.synthetic-hmac-part-for-tests-xx"

  const openDiscordForm = () => {
    render(() => <SecretFormDialog open onClose={vi.fn()} />)
    flush()
    fireEvent.click(screen.getByRole("button", { name: /Discord bot/ }))
    flush()
    fireEvent.input(screen.getByLabelText("Name"), {
      target: { value: "subnet_bot" },
    })
    fireEvent.input(screen.getByLabelText("Vault passphrase"), {
      target: { value: "synthetic-test-passphrase" },
    })
    flush()
  }

  it("is a choice inside the same add form, with no policy fields", () => {
    openDiscordForm()
    expect(screen.getByRole("button", { name: /Discord bot/ })).toHaveAttribute(
      "aria-pressed",
      "true"
    )
    // The provider pins tier, access mode, surfaces and destinations.
    expect(screen.queryByText("Who can open it")).toBeNull()
    expect(screen.queryByText("When Ditto may use it")).toBeNull()
    expect(screen.queryByLabelText("Allowed destinations")).toBeNull()
    // The token is masked, not a plain textarea.
    expect(screen.getByLabelText("Bot token")).toHaveAttribute(
      "type",
      "password"
    )
  })

  it("sends a normalized token with the discord provider and nothing else", () => {
    openDiscordForm()
    fireEvent.input(screen.getByLabelText("Bot token"), {
      target: { value: `  Bot ${TOKEN}\n` },
    })
    flush()
    const form = screen.getByLabelText("Bot token").closest("form")
    if (!form) throw new Error("no form")
    fireEvent.submit(form)
    flush()
    expect(mutations.put).toHaveBeenCalledExactlyOnceWith({
      passphrase: "synthetic-test-passphrase",
      name: "SUBNET_BOT",
      scope: "",
      value: TOKEN,
      description: "",
      provider: "discord",
    })
  })

  it("rejects a malformed token locally without echoing it", () => {
    openDiscordForm()
    const pasted = "my-client-secret-0123456789"
    fireEvent.input(screen.getByLabelText("Bot token"), {
      target: { value: pasted },
    })
    flush()
    const form = screen.getByLabelText("Bot token").closest("form")
    if (!form) throw new Error("no form")
    fireEvent.submit(form)
    flush()
    expect(mutations.put).not.toHaveBeenCalled()
    expect(toast.error).toHaveBeenCalledWith(
      expect.stringContaining("doesn't look like a Discord bot token")
    )
    const shown = vi.mocked(toast.error).mock.calls.flat().join(" ")
    expect(shown).not.toContain(pasted)
  })

  it("opens a stored bot credential as a rotation with the name locked", () => {
    render(() => (
      <SecretFormDialog
        open
        onClose={vi.fn()}
        secret={{
          scope: "",
          name: "SUBNET_BOT",
          tier: "standard",
          kind: "opaque",
          accessMode: "always",
          allowedHosts: ["discord.com"],
          allowedSurfaces: ["chat_platform"],
          createdAt: "2026-11-04T00:00:00Z",
          updatedAt: "2026-11-04T00:00:00Z",
          provider: "discord",
          providerAccount: { id: "1", label: "SubnetBot" },
        }}
      />
    ))
    flush()
    expect(screen.getByText("Rotate bot token")).toBeInTheDocument()
    expect(screen.getByLabelText("Name")).toBeDisabled()
    expect(screen.queryByRole("button", { name: /Discord bot/ })).toBeNull()
    fireEvent.input(screen.getByLabelText("Bot token"), {
      target: { value: TOKEN },
    })
    fireEvent.input(screen.getByLabelText("Vault passphrase"), {
      target: { value: "synthetic-test-passphrase" },
    })
    flush()
    const form = screen.getByLabelText("Bot token").closest("form")
    if (!form) throw new Error("no form")
    fireEvent.submit(form)
    flush()
    expect(mutations.put).toHaveBeenCalledWith(
      expect.objectContaining({
        name: "SUBNET_BOT",
        value: TOKEN,
        provider: "discord",
      })
    )
    expect(mutations.patch).not.toHaveBeenCalled()
  })
})

describe("Discord bot type behind the discord flag", () => {
  it("offers no type picker when the discord flag is off", () => {
    flags.discord = false
    render(() => <SecretFormDialog open onClose={vi.fn()} />)
    flush()
    expect(screen.queryByRole("button", { name: /Discord bot/ })).toBeNull()
    expect(screen.queryByText("Type")).toBeNull()
    expect(screen.getByLabelText("Name")).toBeInTheDocument()
  })
})
