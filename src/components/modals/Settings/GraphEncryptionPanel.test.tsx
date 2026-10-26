/// <reference lib="dom" />
import { cleanup, fireEvent, render, screen } from "@solidjs/testing-library"
import { createSignal } from "solid-js"
import { afterEach, describe, expect, it, vi } from "vitest"
import type { GraphEncryption } from "@/api/memoryEncryption"
import {
  GraphEncryptionPanel,
  memoryEncryptionStatus,
} from "./GraphEncryptionPanel"

const [server, setServer] = createSignal<GraphEncryption | undefined>()
const mocks = vi.hoisted(() => ({
  enable: vi.fn(),
  setup: vi.fn(),
  invalidate: vi.fn(),
  unseal: vi.fn(),
  confirm: vi.fn(),
  refetch: vi.fn(),
  error: false,
  pending: false,
}))
vi.mock("@/hooks/useMemoryEncryption", () => ({
  useGraphEncryption: () => ({
    get isSuccess() {
      return !!server()
    },
    get data() {
      return server()
    },
    get isError() {
      return mocks.error
    },
    refetch: mocks.refetch,
  }),
  useEnableGraphEncryption: () => ({
    mutate: mocks.enable,
    get isPending() {
      return mocks.pending
    },
  }),
  useInvalidateGraphEncryption: () => mocks.invalidate,
  useUnsealGraph: () => ({ mutate: mocks.unseal, isPending: false }),
}))
vi.mock("@/hooks/useSecrets", () => ({
  useSetupVault: () => ({ mutate: mocks.setup, isPending: false }),
}))
vi.mock("@/hooks/useConfirmationDialog", () => ({
  useConfirmationDialog: () => ({ showConfirmationDialog: mocks.confirm }),
}))
const KG = "user_memories_qa"
const pass = "correct horse battery staple"
function graph(overrides: Partial<GraphEncryption> = {}): GraphEncryption {
  return {
    kgId: KG,
    enrolled: false,
    tier: "standard",
    subjectTextMode: "plaintext",
    embeddingMode: "plaintext",
    backfillState: "",
    backfillError: "",
    exhaustiveRescoreCap: 10000,
    memoryCount: 10453,
    unencryptedMemories: 0,
    vaultConfigured: true,
    canEnrol: true,
    enrolBlockedReason: "",
    canManage: false,
    unifiedEncryptionAvailable: true,
    canEnableEncryption: true,
    enableBlockedReason: "",
    privateSearchIndexAvailable: true,
    sealedTierAvailable: false,
    lexicalSearchDisabled: false,
    notYetProtected: ["Other connector copies"],
    ...overrides,
  }
}
const mount = (kg: () => string = () => KG) =>
  render(() => <GraphEncryptionPanel kg={kg} />)
const begin = () =>
  fireEvent.click(screen.getByRole("button", { name: "Encrypt my memories" }))
const typePass = () =>
  fireEvent.input(screen.getByLabelText("Your passphrase"), {
    target: { value: pass },
  })
const confirm = () =>
  fireEvent.click(screen.getByRole("button", { name: "Encrypt my memories" }))
function setupVault() {
  mocks.setup.mockImplementation(
    (
      submitted: string,
      options: {
        onSuccess: (
          response: { recoveryCode: string },
          submitted: string
        ) => void
      }
    ) =>
      options.onSuccess({ recoveryCode: "SYNTHETIC-RECOVERY-CODE" }, submitted)
  )
  fireEvent.input(screen.getByLabelText("Choose a passphrase"), {
    target: { value: pass },
  })
  fireEvent.input(screen.getByLabelText("Confirm passphrase"), {
    target: { value: pass },
  })
  fireEvent.click(screen.getByRole("button", { name: "Continue" }))
}
const saveKit = () => {
  fireEvent.click(screen.getByTestId("secrets-recovery-ack"))
  fireEvent.click(screen.getByTestId("secrets-recovery-loss-ack"))
  fireEvent.click(screen.getByRole("button", { name: "Continue" }))
}
afterEach(() => {
  cleanup()
  setServer(undefined)
  mocks.error = false
  mocks.pending = false
  for (const f of [
    mocks.enable,
    mocks.setup,
    mocks.invalidate,
    mocks.unseal,
    mocks.confirm,
    mocks.refetch,
  ])
    f.mockReset()
})

describe("one Memory encryption flow", () => {
  it("starts with one plain-language action, no settings choices or automatic enrollment", () => {
    setServer(graph())
    mount()
    const panel = screen.getByTestId("memory-encryption-settings")
    expect(screen.getByRole("heading").textContent).toBe(
      "Protect your memories"
    )
    expect(screen.getAllByRole("button")).toHaveLength(1)
    expect(screen.getByRole("button").textContent).toBe("Encrypt my memories")
    expect(screen.queryByRole("checkbox")).toBeNull()
    expect(screen.queryByLabelText("Your passphrase")).toBeNull()
    expect(panel.querySelector("details")?.open).toBe(false)
    const visibleCopy = [...panel.children]
      .filter((node) => node.tagName !== "DETAILS")
      .map((node) => node.textContent)
      .join(" ")
    expect(visibleCopy).not.toMatch(
      /search data|vectors|embeddings|concept|tier|vault/i
    )
    expect(mocks.enable).not.toHaveBeenCalled()
    expect(mocks.setup).not.toHaveBeenCalled()
  })
  it("does not print internal conversion errors or secrets", () => {
    setServer(
      graph({
        enrolled: true,
        backfillState: "failed",
        backfillError: "internal error with SYNTHETIC-SENSITIVE-DETAIL",
      })
    )
    mount()
    expect(screen.getByRole("status").textContent).toBe("Needs attention")
    expect(screen.queryByText(/SYNTHETIC-SENSITIVE-DETAIL/)).toBeNull()
    expect(screen.getByRole("button").textContent).toBe("Encrypt my memories")
  })
  it("directs a sealed Memory to background-access recovery rather than retry", () => {
    setServer(
      graph({ enrolled: true, tier: "sealed", canEnableEncryption: false })
    )
    mount()
    expect(
      screen.getByText(
        "This Memory is sealed. Its owner can restore background access under About encryption."
      )
    ).toBeTruthy()
    expect(screen.queryByText(/Encryption needs another try/)).toBeNull()
  })
  it("keeps first-time Memory setup free of vault terminology", () => {
    setServer(
      graph({
        vaultConfigured: false,
        canEnableEncryption: false,
        enableBlockedReason: "vault_not_configured",
      })
    )
    mount()
    begin()
    expect(screen.getByText("Create your passphrase")).toBeTruthy()
    expect(screen.queryByText("Set up your secrets vault")).toBeNull()
    expect(screen.getByRole("button", { name: "Continue" })).toBeTruthy()
    expect(mocks.setup).not.toHaveBeenCalled()
  })
  it("has one action and submits only the atomic endpoint, including above 10,000 memories", () => {
    setServer(graph())
    mount()
    expect(screen.queryByLabelText("Your passphrase")).toBeNull()
    expect(screen.queryByText("Hide search data too")).toBeNull()
    begin()
    typePass()
    expect(
      screen.getByLabelText("Your passphrase").getAttribute("autocomplete")
    ).toBe("current-password")
    expect(screen.getByText(/Keyword search will be unavailable/)).toBeTruthy()
    expect(screen.getByText(/Encryption can't be turned off/)).toBeTruthy()
    confirm()
    expect(mocks.enable).toHaveBeenCalledTimes(1)
    expect(mocks.enable.mock.calls[0][0]).toEqual({
      kgID: KG,
      passphrase: pass,
    })
    expect(mocks.confirm).not.toHaveBeenCalled()
    mocks.enable.mock.calls[0][1].onSettled()
    expect(
      (screen.getByLabelText("Your passphrase") as HTMLInputElement).value
    ).toBe("")
  })
  it("upgrades partial encryption using the same action and existing passphrase", () => {
    setServer(graph({ enrolled: true, backfillState: "done" }))
    mount()
    expect(screen.getByRole("status").textContent).toBe("Not fully encrypted")
    begin()
    typePass()
    confirm()
    expect(mocks.enable.mock.calls[0][0]).toEqual({
      kgID: KG,
      passphrase: pass,
    })
  })
  it("does not fall back to old sequential enrollment on an old backend", () => {
    setServer(
      graph({
        unifiedEncryptionAvailable: undefined,
        canEnableEncryption: undefined,
      })
    )
    mount()
    expect(
      screen.queryByRole("button", { name: "Encrypt my memories" })
    ).toBeNull()
    expect(screen.getByText(/updated encryption backend/)).toBeTruthy()
    expect(mocks.enable).not.toHaveBeenCalled()
  })
  it.each([
    "feature_disabled",
    "private_search_unavailable",
    "shared_graph",
    "company_graph",
    "not_owner",
  ])("does not offer setup or encryption when blocked by %s", (reason) => {
    setServer(
      graph({
        canEnableEncryption: false,
        enableBlockedReason: reason,
        vaultConfigured: false,
      })
    )
    mount()
    expect(
      screen.queryByRole("button", { name: "Encrypt my memories" })
    ).toBeNull()
    expect(screen.queryByLabelText("Choose a passphrase")).toBeNull()
  })
  it("starts first-time setup only after Encrypt and continues only after saving the kit", () => {
    setServer(
      graph({
        vaultConfigured: false,
        canEnableEncryption: false,
        enableBlockedReason: "vault_not_configured",
      })
    )
    mount()
    expect(screen.queryByLabelText("Choose a passphrase")).toBeNull()
    begin()
    setupVault()
    expect(mocks.enable).not.toHaveBeenCalled()
    expect(screen.queryByRole("button", { name: "Cancel" })).toBeNull()
    // A server refetch must not throw away the only recovery code.
    setServer(graph())
    expect(screen.getByTestId("secrets-recovery-code")).toBeTruthy()
    saveKit()
    expect(mocks.enable.mock.calls[0][0]).toEqual({
      kgID: KG,
      passphrase: pass,
    })
    expect(screen.queryByLabelText("Choose a passphrase")).toBeNull()
  })
  it("clears consent/passphrase when the selected Memory changes", () => {
    const [kg, setKG] = createSignal(KG)
    setServer(graph())
    mount(kg)
    begin()
    typePass()
    setKG("another-memory")
    setServer(graph({ kgId: "another-memory" }))
    expect(screen.queryByLabelText("Your passphrase")).toBeNull()
    begin()
    expect(
      (screen.getByLabelText("Your passphrase") as HTMLInputElement).value
    ).toBe("")
    expect(mocks.enable).not.toHaveBeenCalled()
  })
  it("keeps the recovery kit through a Memory switch but never encrypts the new Memory", () => {
    const [kg, setKG] = createSignal(KG)
    setServer(
      graph({
        vaultConfigured: false,
        canEnableEncryption: false,
        enableBlockedReason: "vault_not_configured",
      })
    )
    mount(kg)
    begin()
    setupVault()
    setKG("another-memory")
    setServer(graph({ kgId: "another-memory" }))
    expect(screen.getByTestId("secrets-recovery-code")).toBeTruthy()
    saveKit()
    expect(mocks.enable).not.toHaveBeenCalled()
    expect(screen.queryByTestId("secrets-recovery-code")).toBeNull()
  })
  it("keeps an in-flight setup mounted across a Memory switch so the only kit is not lost", () => {
    const [kg, setKG] = createSignal(KG)
    setServer(
      graph({
        vaultConfigured: false,
        canEnableEncryption: false,
        enableBlockedReason: "vault_not_configured",
      })
    )
    mount(kg)
    begin()
    fireEvent.input(screen.getByLabelText("Choose a passphrase"), {
      target: { value: pass },
    })
    fireEvent.input(screen.getByLabelText("Confirm passphrase"), {
      target: { value: pass },
    })
    fireEvent.click(screen.getByRole("button", { name: "Continue" }))
    const options = mocks.setup.mock.calls[0][1]
    expect(screen.queryByRole("button", { name: "Cancel" })).toBeNull()
    setKG("another-memory")
    setServer(graph({ kgId: "another-memory" }))
    options.onSuccess({ recoveryCode: "SYNTHETIC-RECOVERY-CODE" }, pass)
    expect(screen.getByTestId("secrets-recovery-code")).toBeTruthy()
    saveKit()
    expect(mocks.enable).not.toHaveBeenCalled()
  })
  it("provides an error retry without claiming Not encrypted", () => {
    mocks.error = true
    mount()
    expect(screen.queryByRole("status")).toBeNull()
    fireEvent.click(screen.getByRole("button", { name: "Try again" }))
    expect(mocks.refetch).toHaveBeenCalledOnce()
  })
})

describe("truthful completion", () => {
  it.each(["pending", "running", "failed", "", "decrypting"] as const)(
    "never calls %s fully encrypted",
    (backfillState) => {
      expect(
        memoryEncryptionStatus(
          graph({
            enrolled: true,
            subjectTextMode: "encrypted",
            embeddingMode: "encrypted",
            backfillState,
          })
        )
      ).not.toBe("done")
    }
  )
  it("requires both modes, completed conversion and zero remaining memories", () => {
    const complete = graph({
      enrolled: true,
      subjectTextMode: "encrypted",
      embeddingMode: "encrypted",
      backfillState: "done",
    })
    expect(memoryEncryptionStatus(complete)).toBe("done")
    expect(
      memoryEncryptionStatus({ ...complete, unencryptedMemories: 1 })
    ).toBe("attention")
    expect(
      memoryEncryptionStatus({ ...complete, embeddingMode: "plaintext" })
    ).toBe("partial")
    expect(memoryEncryptionStatus({ ...complete, tier: "sealed" })).toBe(
      "attention"
    )
    setServer(complete)
    mount()
    expect(screen.getByRole("status").textContent).toBe("Encrypted")
    expect(
      screen.queryByRole("button", { name: "Encrypt my memories" })
    ).toBeNull()
  })
  it("offers an authenticated retry on a parked conversion", () => {
    setServer(
      graph({
        enrolled: true,
        subjectTextMode: "encrypted",
        embeddingMode: "encrypted",
        backfillState: "failed",
      })
    )
    mount()
    begin()
    typePass()
    confirm()
    expect(mocks.enable).toHaveBeenCalledOnce()
  })
})
