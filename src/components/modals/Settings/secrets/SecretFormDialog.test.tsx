import { createSignal, flush } from "solid-js"
import {
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
} from "@solidjs/testing-library"
import { parseDittoErrorResponse } from "@/lib/fetchDittoAPI"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import SecretFormDialog, { widensSecretAccess } from "./SecretFormDialog"

const mutations = vi.hoisted(() => ({ put: vi.fn(), patch: vi.fn() }))
const feedback = vi.hoisted(() => ({
  send: vi.fn(),
  notify: vi.fn(),
  copy: vi.fn(),
}))

vi.mock("@/lib/errors", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/errors")>()),
  sendErrorFeedback: feedback.send,
  notifyError: feedback.notify,
}))

vi.mock("@/lib/clipboard", () => ({ copyTextToClipboard: feedback.copy }))
const flags = vi.hoisted(() => ({
  discord: true,
  read: undefined as (() => boolean) | undefined,
}))

vi.mock("@/hooks/useFeatures", () => ({
  useFeature: (key: string) => () =>
    key === "discord" && (flags.read?.() ?? flags.discord),
}))

vi.mock("@/hooks/useSecrets", () => ({
  usePutSecret: () => ({ mutate: mutations.put, isPending: false }),
  usePatchSecret: () => ({ mutate: mutations.patch, isPending: false }),
  useSecretsVocabulary: () => ({ isPending: true, isSuccess: false }),
}))

const projectList = vi.hoisted(() => ({
  read: (): { name: string; projectDir: string }[] => [],
}))

vi.mock("@/hooks/useAgentArtifacts", () => ({
  useRecentProjects: (options: { enabled: () => boolean }) => ({
    isSuccess: true,
    isRefetchError: false,
    get data() {
      return options.enabled() ? projectList.read() : []
    },
  }),
}))

beforeEach(() => {
  vi.clearAllMocks()
  projectList.read = () => []
  flags.discord = true
  flags.read = undefined
  mutations.put.mockResolvedValue({})
  mutations.patch.mockResolvedValue({})
  feedback.copy.mockResolvedValue(true)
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
    expect(screen.getByRole("alert")).toHaveTextContent(
      "Use a name like BLOCKMACHINE_API_KEY"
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

describe("secret project", () => {
  const crm = { name: "Ditto CRM", projectDir: "ditto-crm" }
  const fill = () => {
    render(() => <SecretFormDialog open onClose={vi.fn()} />)
    flush()
    for (const [label, value] of [
      ["Name", "DITTO_API_KEY"],
      ["Value", "synthetic-value"],
      ["Vault passphrase", "synthetic-test-passphrase"],
    ]) {
      fireEvent.input(screen.getByLabelText(label!), { target: { value } })
      flush()
    }
  }
  const save = () => {
    fireEvent.submit(screen.getByLabelText("Name").closest("form")!)
    flush()
  }
  const choose = async (option: string) => {
    const trigger = screen.getByLabelText("Project")
    trigger.focus()
    fireEvent.keyDown(trigger, { key: "ArrowDown" })
    flush()
    const item = await screen.findByRole("menuitemradio", { name: option })
    item.focus()
    fireEvent.keyDown(item, { key: "Enter" })
    flush()
    await waitFor(() =>
      expect(screen.queryByRole("menuitemradio")).not.toBeInTheDocument()
    )
  }

  it("saves the folder name of the project that was picked", async () => {
    projectList.read = () => [
      crm,
      { ...crm, name: "Same folder, another agent" },
      { name: "Nested", projectDir: "apps/nested" },
    ]
    fill()
    expect(screen.getByLabelText("Project")).toHaveTextContent("All projects")
    await choose("Ditto CRM (ditto-crm)")
    await waitFor(() =>
      expect(screen.getByLabelText("Project")).toHaveTextContent("Ditto CRM")
    )
    save()
    expect(mutations.put).toHaveBeenCalledExactlyOnceWith(
      expect.objectContaining({ scope: "ditto-crm" })
    )
  })

  it("offers each folder the vault accepts once", async () => {
    projectList.read = () => [
      crm,
      { ...crm, name: "Same folder, another agent" },
      { name: "Nested", projectDir: "apps/nested" },
    ]
    fill()
    const trigger = screen.getByLabelText("Project")
    trigger.focus()
    fireEvent.keyDown(trigger, { key: "ArrowDown" })
    flush()
    const options = await screen.findAllByRole("menuitemradio")
    expect(options.map((option) => option.textContent)).toEqual([
      "All projects",
      "Ditto CRM (ditto-crm)",
      "Another project…",
    ])
  })

  it("saves for every project when none is picked", () => {
    projectList.read = () => [crm]
    fill()
    save()
    expect(mutations.put).toHaveBeenCalledExactlyOnceWith(
      expect.objectContaining({ scope: "" })
    )
  })

  it("accepts a typed project that isn't in the list, and goes back", async () => {
    projectList.read = () => [crm]
    fill()
    await choose("Another project…")
    fireEvent.input(screen.getByLabelText("Project"), {
      target: { value: "not a folder" },
    })
    flush()
    save()
    expect(mutations.put).not.toHaveBeenCalled()
    expect(screen.getByRole("alert")).toHaveTextContent("folder name")

    fireEvent.input(screen.getByLabelText("Project"), {
      target: { value: "coming-soon" },
    })
    flush()
    save()
    expect(mutations.put).toHaveBeenCalledExactlyOnceWith(
      expect.objectContaining({ scope: "coming-soon" })
    )

    fireEvent.click(screen.getByText("Choose from your projects"))
    flush()
    expect(screen.getByLabelText("Project")).toHaveTextContent("All projects")
  })

  it("keeps the field someone is typing in when the list arrives", () => {
    const [list, setList] = createSignal<(typeof crm)[]>([])
    projectList.read = list
    fill()
    const input = screen.getByLabelText("Project")
    input.focus()
    fireEvent.input(input, { target: { value: "ditto-crm" } })
    flush()
    setList([crm])
    flush()
    expect(screen.getByLabelText("Project")).toBe(input)
    expect(input).toHaveValue("ditto-crm")
    expect(input).toHaveFocus()
  })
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
    expect(screen.getByRole("alert")).toHaveTextContent(
      "doesn't look like a Discord bot token"
    )
    expect(document.body.textContent).not.toContain(pasted)
  })

  it("keeps a stored bot rotation provider even with a retained unavailable Discord entry", () => {
    flags.discord = false
    render(() => (
      <SecretFormDialog
        open
        onClose={vi.fn()}
        initialProvider="discord"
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
    expect(
      screen.queryByRole("button", { name: "Use an ordinary secret" })
    ).toBeNull()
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
  it("keeps Telegram independent of the Discord flag", () => {
    flags.discord = false
    render(() => <SecretFormDialog open onClose={vi.fn()} />)
    flush()
    expect(screen.queryByRole("button", { name: /Discord bot/ })).toBeNull()
    expect(
      screen.getByRole("button", { name: /Telegram bot/ })
    ).toBeInTheDocument()
    expect(screen.getByLabelText("Name")).toBeInTheDocument()
  })
})

/**
 * DITTO-2321: a refused save must be visible INSIDE the dialog. While the
 * modal is open the rest of the app is inert, so the hook's toast never
 * reached the person and the dialog just sat there.
 */
describe("a refused save shows why inside the dialog", () => {
  const TOKEN =
    "MTAwMDAwMDAwMDAwMDAwMDAw.GsYnth.synthetic-hmac-part-for-tests-xx"
  const REF = "req-2321-synthetic"

  // The error the API layer builds from the backend's go-kit errs body.
  const refusal = (status: number, body: Record<string, unknown>) =>
    parseDittoErrorResponse(
      {
        status,
        headers: new Headers({ "Request-Id": REF }),
      } as unknown as Response,
      JSON.stringify({ status, ref: REF, ...body })
    )

  const submitGeneric = (onClose = vi.fn()) => {
    render(() => <SecretFormDialog open onClose={onClose} />)
    flush()
    fireEvent.input(screen.getByLabelText("Name"), {
      target: { value: "BLOCKMACHINE_API_KEY" },
    })
    fireEvent.input(screen.getByLabelText("Value"), {
      target: { value: "synthetic-BlockMachine-Key-42" },
    })
    fireEvent.input(screen.getByLabelText("Vault passphrase"), {
      target: { value: "synthetic-wrong-passphrase" },
    })
    flush()
    const form = screen.getByLabelText("Name").closest("form")
    if (!form) throw new Error("no form")
    fireEvent.submit(form)
    flush()
  }

  const settle = async () => {
    await Promise.resolve()
    await Promise.resolve()
    flush()
  }

  it("names a Discord token rejection and never echoes the token", async () => {
    mutations.put.mockRejectedValue(
      refusal(422, {
        message:
          "Discord didn't accept that bot token. It may have been reset; generate a new one under Bot → Reset Token and paste it here.",
        code: "discord_token_rejected",
        action: "fix_input",
      })
    )
    const onClose = vi.fn()
    render(() => <SecretFormDialog open onClose={onClose} />)
    flush()
    fireEvent.click(screen.getByRole("button", { name: /Discord bot/ }))
    flush()
    fireEvent.input(screen.getByLabelText("Name"), {
      target: { value: "SUBNET_BOT" },
    })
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
    await settle()

    const alert = screen.getByRole("alert")
    expect(alert).toHaveTextContent(
      "Discord rejected this bot token — check it and try again."
    )
    expect(alert).toHaveTextContent(`Reference: ${REF}`)
    // The person can fix this, so there is nothing to report.
    expect(screen.queryByRole("button", { name: "Send feedback" })).toBeNull()
    // The dialog stays open with the input intact for a corrected paste.
    expect(onClose).not.toHaveBeenCalled()
    expect(document.body.textContent).not.toContain(TOKEN)
    expect(alert.innerHTML).not.toContain(TOKEN)
    // Backend text is never rendered.
    expect(alert).not.toHaveTextContent("Discord didn't accept")
  })

  it("explains a wrong passphrase instead of an access request", async () => {
    mutations.put.mockRejectedValue(
      refusal(403, {
        message: "incorrect secrets passphrase",
        code: "bad_passphrase",
      })
    )
    submitGeneric()
    await settle()
    const alert = screen.getByRole("alert")
    expect(alert).toHaveTextContent("Couldn't save the secret")
    expect(alert).toHaveTextContent(
      "That isn't your vault passphrase. Check it and try again."
    )
    expect(alert).not.toHaveTextContent("incorrect secrets passphrase")
    expect(alert).not.toHaveTextContent("Ask the owner for access")
  })

  it("offers Send feedback with the reference for an unexpected failure", async () => {
    const RAW = 'pq: relation "secrets" does not exist; org_9f2x'
    mutations.put.mockRejectedValue(refusal(500, { message: RAW, error: RAW }))
    const onClose = vi.fn()
    submitGeneric(onClose)
    await settle()
    const alert = screen.getByRole("alert")
    expect(alert).toHaveTextContent("Couldn't save the secret")
    expect(alert).toHaveTextContent(`Reference: ${REF}`)
    expect(
      screen.getByRole("button", { name: "Send feedback" })
    ).toBeInTheDocument()
    expect(document.body.textContent).not.toContain("org_9f2x")
    expect(onClose).not.toHaveBeenCalled()

    // The report is drafted in the composer behind the modal, so the dialog
    // closes to show it, and the report carries the reference.
    fireEvent.click(screen.getByRole("button", { name: "Send feedback" }))
    expect(onClose).toHaveBeenCalledOnce()
    expect(feedback.send).toHaveBeenCalledExactlyOnceWith(
      expect.objectContaining({ referenceId: REF, reportable: true }),
      expect.any(Function),
      "Settings › Secrets"
    )
  })

  it("shows a refused access edit inside the dialog", async () => {
    mutations.patch.mockRejectedValue(
      refusal(409, {
        message:
          "this secret changed while you were editing it; reload and try again",
      })
    )
    const onClose = vi.fn()
    render(() => (
      <SecretFormDialog
        open
        onClose={onClose}
        secret={{
          name: "BLOCKMACHINE_API_KEY",
          scope: "",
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
    const form = screen.getByLabelText("Name").closest("form")
    if (!form) throw new Error("no form")
    fireEvent.submit(form)
    flush()
    await settle()
    const alert = screen.getByRole("alert")
    expect(alert).toHaveTextContent("Couldn't update the secret")
    expect(alert).toHaveTextContent("Refresh and try again.")
    expect(alert).not.toHaveTextContent("while you were editing it")
    expect(onClose).not.toHaveBeenCalled()
  })

  it("says whether Copy details worked, inside the dialog", async () => {
    mutations.put.mockRejectedValue(
      refusal(403, { message: "x", code: "bad_passphrase" })
    )
    submitGeneric()
    await settle()
    feedback.copy.mockResolvedValueOnce(true)
    fireEvent.click(screen.getByRole("button", { name: "Copy details" }))
    await settle()
    expect(feedback.copy).toHaveBeenCalledWith(expect.stringContaining(REF))
    expect(screen.getByRole("status")).toHaveTextContent("Copied")
    feedback.copy.mockResolvedValueOnce(false)
    fireEvent.click(screen.getByRole("button", { name: "Copy details" }))
    await settle()
    expect(screen.getByRole("status")).toHaveTextContent("Couldn't copy")
  })

  it("files the failure in the drawer when the dialog closed mid-save", async () => {
    let reject!: (error: unknown) => void
    mutations.put.mockReturnValue(
      new Promise((_, r) => {
        reject = r
      })
    )
    const [open, setOpen] = createSignal(true)
    render(() => <SecretFormDialog open={open()} onClose={vi.fn()} />)
    flush()
    fireEvent.input(screen.getByLabelText("Name"), {
      target: { value: "BLOCKMACHINE_API_KEY" },
    })
    fireEvent.input(screen.getByLabelText("Value"), {
      target: { value: "synthetic-BlockMachine-Key-42" },
    })
    fireEvent.input(screen.getByLabelText("Vault passphrase"), {
      target: { value: "synthetic-test-passphrase" },
    })
    flush()
    const form = screen.getByLabelText("Name").closest("form")
    if (!form) throw new Error("no form")
    fireEvent.submit(form)
    flush()
    setOpen(false)
    flush()
    const error = refusal(500, { message: "secrets operation failed" })
    reject(error)
    await settle()
    expect(feedback.notify).toHaveBeenCalledExactlyOnceWith(
      error,
      expect.any(Function),
      { operation: "Couldn't save the secret", where: "Settings › Secrets" }
    )
  })

  it("keeps a reopened dialog clean when the earlier save fails late", async () => {
    let reject!: (error: unknown) => void
    mutations.put.mockReturnValue(
      new Promise((_, r) => {
        reject = r
      })
    )
    const [open, setOpen] = createSignal(true)
    render(() => <SecretFormDialog open={open()} onClose={vi.fn()} />)
    flush()
    fireEvent.input(screen.getByLabelText("Name"), {
      target: { value: "BLOCKMACHINE_API_KEY" },
    })
    fireEvent.input(screen.getByLabelText("Value"), {
      target: { value: "synthetic-BlockMachine-Key-42" },
    })
    fireEvent.input(screen.getByLabelText("Vault passphrase"), {
      target: { value: "synthetic-test-passphrase" },
    })
    flush()
    const form = screen.getByLabelText("Name").closest("form")
    if (!form) throw new Error("no form")
    fireEvent.submit(form)
    flush()
    setOpen(false)
    flush()
    setOpen(true)
    flush()
    reject(refusal(403, { message: "x", code: "bad_passphrase" }))
    await settle()
    expect(screen.queryByRole("alert")).toBeNull()
    expect(feedback.notify).toHaveBeenCalledOnce()
  })

  it("keeps a reopened dialog open when the earlier save succeeds late", async () => {
    let resolve!: (value: unknown) => void
    mutations.put.mockReturnValue(
      new Promise((r) => {
        resolve = r
      })
    )
    const onClose = vi.fn()
    const [open, setOpen] = createSignal(true)
    render(() => <SecretFormDialog open={open()} onClose={onClose} />)
    flush()
    fireEvent.input(screen.getByLabelText("Name"), {
      target: { value: "BLOCKMACHINE_API_KEY" },
    })
    fireEvent.input(screen.getByLabelText("Value"), {
      target: { value: "synthetic-BlockMachine-Key-42" },
    })
    fireEvent.input(screen.getByLabelText("Vault passphrase"), {
      target: { value: "synthetic-test-passphrase" },
    })
    flush()
    const form = screen.getByLabelText("Name").closest("form")
    if (!form) throw new Error("no form")
    fireEvent.submit(form)
    flush()
    setOpen(false)
    flush()
    setOpen(true)
    flush()
    resolve({})
    await settle()
    expect(onClose).not.toHaveBeenCalled()
  })

  it("never logs the response body of a refused save", async () => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {})
    const RAW = "echoed synthetic-BlockMachine-Key-42"
    mutations.put.mockRejectedValue(refusal(500, { message: RAW, error: RAW }))
    try {
      submitGeneric()
      await settle()
      expect(warn.mock.calls.flat().join(" ")).not.toContain(
        "synthetic-BlockMachine-Key-42"
      )
    } finally {
      warn.mockRestore()
    }
  })

  it("clears the error when the dialog is submitted again", async () => {
    mutations.put.mockRejectedValueOnce(
      refusal(403, { message: "x", code: "bad_passphrase" })
    )
    submitGeneric()
    await settle()
    expect(screen.getByRole("alert")).toBeInTheDocument()
    const form = screen.getByLabelText("Name").closest("form")
    if (!form) throw new Error("no form")
    fireEvent.submit(form)
    flush()
    expect(screen.queryByRole("alert")).toBeNull()
  })
})

describe("trusted secret form entry", () => {
  it("requires an explicit ordinary-secret choice when Discord availability is unknown", () => {
    const [enabled, setEnabled] = createSignal(false)
    flags.read = enabled
    render(() => (
      <SecretFormDialog open initialProvider="discord" onClose={vi.fn()} />
    ))
    flush()
    fireEvent.input(screen.getByLabelText("Name"), {
      target: { value: "GENERIC_KEY" },
    })
    fireEvent.input(screen.getByLabelText("Value"), {
      target: { value: "synthetic-generic-value" },
    })
    fireEvent.input(screen.getByLabelText("Vault passphrase"), {
      target: { value: "synthetic-passphrase" },
    })
    flush()
    fireEvent.submit(screen.getByLabelText("Name").closest("form")!)
    flush()
    expect(mutations.put).not.toHaveBeenCalled()
    expect(screen.getByRole("alert")).toHaveTextContent(
      "Wait for Discord setup"
    )
    expect(
      screen.getByText(/Discord bot setup isn't available right now/)
    ).toBeInTheDocument()
    fireEvent.click(
      screen.getByRole("button", { name: "Use an ordinary secret" })
    )
    flush()
    expect(screen.queryByRole("alert")).toBeNull()
    setEnabled(true)
    flush()
    expect(screen.getByLabelText("Value")).toHaveValue(
      "synthetic-generic-value"
    )
    expect(screen.queryByLabelText("Bot token")).toBeNull()
    fireEvent.submit(screen.getByLabelText("Name").closest("form")!)
    flush()
    expect(mutations.put).toHaveBeenCalledWith(
      expect.objectContaining({
        name: "GENERIC_KEY",
        value: "synthetic-generic-value",
      })
    )
  })
  it("selects a late Discord flag without clearing the entered fields", () => {
    const [enabled, setEnabled] = createSignal(false)
    flags.read = enabled
    render(() => (
      <SecretFormDialog open initialProvider="discord" onClose={vi.fn()} />
    ))
    flush()
    fireEvent.input(screen.getByLabelText("Name"), {
      target: { value: "CUSTOMER_BOT" },
    })
    fireEvent.input(screen.getByLabelText("Value"), {
      target: { value: "synthetic-token-before-flag" },
    })
    fireEvent.input(screen.getByLabelText("Vault passphrase"), {
      target: { value: "synthetic-passphrase" },
    })
    flush()
    setEnabled(true)
    flush()
    expect(screen.getByLabelText("Name")).toHaveValue("CUSTOMER_BOT")
    expect(screen.getByLabelText("Bot token")).toHaveValue(
      "synthetic-token-before-flag"
    )
    expect(screen.getByLabelText("Vault passphrase")).toHaveValue(
      "synthetic-passphrase"
    )
    expect(mutations.put).not.toHaveBeenCalled()
  })
  it("opens a Discord bot form from a trusted provider request without a value", () => {
    render(() => (
      <SecretFormDialog open initialProvider="discord" onClose={vi.fn()} />
    ))
    flush()
    expect(screen.getByRole("button", { name: "Discord bot" })).toHaveAttribute(
      "aria-pressed",
      "true"
    )
    expect(screen.getByLabelText("Bot token")).toHaveValue("")
    expect(screen.getByLabelText("Vault passphrase")).toHaveValue("")
  })

  it("replaces an ordinary secret value without changing its name, scope or access policy", async () => {
    render(() => (
      <SecretFormDialog
        open
        rotateValue
        secret={{
          name: "GENERIC_API_KEY",
          scope: "project-a",
          tier: "sealed",
          kind: "opaque",
          accessMode: "session",
          allowedHosts: ["api.example.com"],
          allowedSurfaces: ["chat"],
          createdAt: "",
          updatedAt: "",
        }}
        onClose={vi.fn()}
      />
    ))
    flush()
    expect(screen.getByLabelText("Name")).toBeDisabled()
    expect(screen.getByLabelText("Project")).toBeDisabled()
    expect(screen.queryByText("Who can open it")).toBeNull()
    expect(screen.queryByText("When Ditto may use it")).toBeNull()
    expect(screen.queryByLabelText("Allowed destinations")).toBeNull()
    fireEvent.input(screen.getByLabelText("Value"), {
      target: { value: "synthetic-replacement-key" },
    })
    fireEvent.input(screen.getByLabelText("Vault passphrase"), {
      target: { value: "synthetic-passphrase" },
    })
    flush()
    fireEvent.submit(screen.getByLabelText("Name").closest("form")!)
    flush()
    expect(mutations.put).toHaveBeenCalledWith(
      expect.objectContaining({
        name: "GENERIC_API_KEY",
        scope: "project-a",
        value: "synthetic-replacement-key",
        tier: "sealed",
        accessMode: "session",
        allowedHosts: ["api.example.com"],
        allowedSurfaces: ["chat"],
      })
    )
    expect(mutations.patch).not.toHaveBeenCalled()
  })
})

describe("Telegram bot credentials", () => {
  it("masks the token, pins provider policy and clears it on a type change", () => {
    render(() => <SecretFormDialog open onClose={vi.fn()} />)
    flush()
    fireEvent.click(screen.getByRole("button", { name: /Telegram bot/ }))
    flush()
    const token = "12345:" + "x".repeat(35)
    expect(screen.getByLabelText("Bot token")).toHaveAttribute(
      "type",
      "password"
    )
    expect(screen.queryByLabelText("Allowed destinations")).toBeNull()
    fireEvent.input(screen.getByLabelText("Bot token"), {
      target: { value: token },
    })
    fireEvent.click(screen.getByRole("button", { name: /API key or token/ }))
    flush()
    expect(screen.getByLabelText("Value")).toHaveValue("")
    fireEvent.click(screen.getByRole("button", { name: /Telegram bot/ }))
    flush()
    fireEvent.input(screen.getByLabelText("Name"), {
      target: { value: "BOT_ONE" },
    })
    fireEvent.input(screen.getByLabelText("Vault passphrase"), {
      target: { value: "synthetic-test-passphrase" },
    })
    fireEvent.input(screen.getByLabelText("Bot token"), {
      target: { value: token },
    })
    flush()
    const form = screen.getByLabelText("Bot token").closest("form")
    if (!form) throw new Error("no form")
    fireEvent.submit(form)
    flush()
    expect(mutations.put).toHaveBeenCalledExactlyOnceWith({
      name: "BOT_ONE",
      scope: "",
      value: token,
      description: "",
      provider: "telegram_bot",
      passphrase: "synthetic-test-passphrase",
    })
  })
})
