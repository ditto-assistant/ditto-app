import {
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
} from "@solidjs/testing-library"
import { createSignal, flush } from "solid-js"
import { afterEach, expect, it, vi } from "vitest"
import TelegramCreate from "./TelegramCreate"
import type { Keyring, SecretMetadata } from "@/api/secrets"
const put = vi.hoisted(() => vi.fn())
vi.mock("@/api/secrets", () => ({ putSecret: put }))
vi.mock("./secrets/WalletUnlockPrompt", () => ({ default: () => null }))
afterEach(() => {
  cleanup()
  vi.restoreAllMocks()
  put.mockReset()
})
const field = (label: string) =>
  screen.getByLabelText(label) as HTMLInputElement
const fill = (label: string, value: string) =>
  fireEvent.input(field(label), { target: { value } })
const click = (label: string) => {
  fireEvent.click(screen.getByText(label))
  flush()
}
const draft = {
  name: "ALPHABOT",
  note: "Telegram group Q&A",
  project: "telegram-0123456789abcdef",
  mode: "new",
}
function setup(existing = false) {
  const [visible, show] = createSignal(true)
  const [suggestions, change] = createSignal(draft)
  const saved = vi.fn()
  let focus!: () => void
  render(() => (
    <TelegramCreate
      draft={suggestions()}
      kg="company"
      agent="agent"
      vault={{ configured: true } as Keyring}
      secrets={
        existing
          ? [{ name: draft.name, scope: draft.project } as SecretMetadata]
          : []
      }
      visible={visible()}
      ready
      close={() => show(false)}
      expose={(fn) => {
        focus = fn
      }}
      saved={saved}
    />
  ))
  flush()
  return {
    saved,
    change,
    reopen: () => {
      show(true)
      flush()
      focus()
    },
  }
}
it("retains credentials and metadata through late updates, escape and collapse until explicit discard", async () => {
  const { change, reopen } = setup()
  const token = field("Bot token")
  expect(document.activeElement).not.toBe(token)
  fill("Bot token", "synthetic")
  fill("Vault passphrase", "fixture")
  fill("Name", "custom_bot")
  fill("Note", "Custom")
  change({ ...draft, name: "LATE" })
  flush()
  fireEvent.keyDown(token, { key: "Escape" })
  flush()
  reopen()
  await waitFor(() => expect(document.activeElement).toBe(token))
  click("Collapse")
  reopen()
  const ask = vi.spyOn(window, "confirm").mockReturnValue(false)
  click("Discard")
  expect(field("Bot token")).toBe(token)
  expect(token.value).toBe("synthetic")
  expect(field("Vault passphrase").value).toBe("fixture")
  expect(field("Note").value).toBe("Custom")
  expect(field("Name").value).toBe("CUSTOM_BOT")
  expect(field("Name")).toHaveAttribute("autocomplete", "off")
  ask.mockReturnValue(true)
  click("Discard")
  reopen()
  expect(token.value).toBe("")
  expect(field("Vault passphrase").value).toBe("")
  expect(field("Name").value).toBe("CUSTOM_BOT")
})
it("allocates a separate name, checks on explicit save and clears both controls", async () => {
  const { saved } = setup(true)
  expect(field("Name").value).toBe("ALPHABOT_2")
  fill("Bot token", "synthetic")
  fill("Vault passphrase", "fixture")
  put.mockResolvedValue({ ok: { providerAccount: { id: "2" } } })
  expect(put).not.toHaveBeenCalled()
  click("Verify and save")
  await waitFor(() => expect(saved).toHaveBeenCalledOnce())
  expect(put).toHaveBeenCalledWith(
    expect.objectContaining({
      createOnly: true,
      name: "ALPHABOT_2",
      scope: draft.project,
      description: draft.note,
    })
  )
  expect(field("Bot token").value).toBe("")
  expect(field("Vault passphrase").value).toBe("")
})

it("keeps the form open during verification and clears credentials even if identity is delayed", async () => {
  let finish!: (value: unknown) => void
  put.mockReturnValue(
    new Promise((resolve) => {
      finish = resolve
    })
  )
  const { saved } = setup()
  fill("Bot token", "fixture")
  fill("Vault passphrase", "fixture")
  click("Verify and save")
  fireEvent.keyDown(field("Bot token"), { key: "Escape" })
  flush()
  expect(field("Bot token")).toBeVisible()
  finish({ ok: { name: "ALPHABOT" } })
  await waitFor(() => expect(saved).toHaveBeenCalledOnce())
  expect(field("Bot token").value).toBe("")
  expect(field("Vault passphrase").value).toBe("")
})
