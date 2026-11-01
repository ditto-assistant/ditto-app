import { flush } from "solid-js"
/// <reference lib="dom" />
import {
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
} from "@solidjs/testing-library"
import { createSignal } from "solid-js"
import { afterEach, describe, expect, it, vi } from "vitest"
import type { GraphEncryption } from "@/api/memoryEncryption"
import {
  encryptionProgress,
  GraphEncryptionPanel,
  memoryEncryptionStatus,
} from "./GraphEncryptionPanel"

const [server, setServer] = createSignal<GraphEncryption | undefined>()
const mocks = vi.hoisted(() => ({
  enable: vi.fn().mockResolvedValue(undefined),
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
const begin = () => {
  fireEvent.click(screen.getByRole("button", { name: "Encrypt my memories" }))
  flush()
}
const typePass = () => {
  fireEvent.input(screen.getByLabelText("Your passphrase"), {
    target: { value: pass },
  })
  flush()
}
const confirm = () => {
  fireEvent.click(screen.getByRole("button", { name: "Encrypt my memories" }))
  flush()
}
async function setupVault() {
  mocks.setup.mockResolvedValue({ recoveryCode: "SYNTHETIC-RECOVERY-CODE" })
  fireEvent.input(screen.getByLabelText("Choose a passphrase"), {
    target: { value: pass },
  })
  flush()
  fireEvent.input(screen.getByLabelText("Confirm passphrase"), {
    target: { value: pass },
  })
  flush()
  fireEvent.click(screen.getByRole("button", { name: "Continue" }))
  await Promise.resolve()
  flush()
}
const saveKit = () => {
  fireEvent.click(screen.getByTestId("secrets-recovery-ack"))
  flush()
  fireEvent.click(screen.getByTestId("secrets-recovery-loss-ack"))
  flush()
  fireEvent.click(screen.getByRole("button", { name: "Continue" }))
  flush()
}
afterEach(() => {
  cleanup()
  setServer(undefined)
  flush()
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
  mocks.enable.mockResolvedValue(undefined)
})

describe("one Memory encryption flow", async () => {
  it("starts with one plain-language action, no settings choices or automatic enrollment", async () => {
    setServer(graph())
    flush()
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
  it("does not print internal conversion errors or secrets", async () => {
    setServer(
      graph({
        enrolled: true,
        backfillState: "failed",
        backfillError: "internal error with SYNTHETIC-SENSITIVE-DETAIL",
      })
    )
    flush()
    mount()
    expect(screen.getByRole("status").textContent).toBe("Needs attention")
    expect(screen.queryByText(/SYNTHETIC-SENSITIVE-DETAIL/)).toBeNull()
    expect(screen.getByRole("button").textContent).toBe("Encrypt my memories")
  })
  it("directs a sealed Memory to background-access recovery rather than retry", async () => {
    setServer(
      graph({ enrolled: true, tier: "sealed", canEnableEncryption: false })
    )
    flush()
    mount()
    expect(
      screen.getByText(
        "This Memory is sealed. Its owner can restore background access under About encryption."
      )
    ).toBeTruthy()
    expect(screen.queryByText(/Encryption needs another try/)).toBeNull()
  })
  it("keeps first-time Memory setup free of vault terminology", async () => {
    setServer(
      graph({
        vaultConfigured: false,
        canEnableEncryption: false,
        enableBlockedReason: "vault_not_configured",
      })
    )
    flush()
    mount()
    begin()
    expect(screen.getByText("Create your passphrase")).toBeTruthy()
    expect(screen.queryByText("Set up your secrets vault")).toBeNull()
    expect(screen.getByRole("button", { name: "Continue" })).toBeTruthy()
    expect(mocks.setup).not.toHaveBeenCalled()
  })
  it("has one action and submits only the atomic endpoint, including above 10,000 memories", async () => {
    setServer(graph())
    flush()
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
    await mocks.enable.mock.results[0].value
    await Promise.resolve()
    flush()
    await waitFor(() =>
      expect(screen.queryByLabelText("Your passphrase")).toBeNull()
    )
    begin()
    expect(
      (screen.getByLabelText("Your passphrase") as HTMLInputElement).value
    ).toBe("")
  })
  it("upgrades partial encryption using the same action and existing passphrase", async () => {
    setServer(graph({ enrolled: true, backfillState: "done" }))
    flush()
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
  it("does not fall back to old sequential enrollment on an old backend", async () => {
    setServer(
      graph({
        unifiedEncryptionAvailable: undefined,
        canEnableEncryption: undefined,
      })
    )
    flush()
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
    flush()
    mount()
    expect(
      screen.queryByRole("button", { name: "Encrypt my memories" })
    ).toBeNull()
    expect(screen.queryByLabelText("Choose a passphrase")).toBeNull()
  })
  it("starts first-time setup only after Encrypt and continues only after saving the kit", async () => {
    setServer(
      graph({
        vaultConfigured: false,
        canEnableEncryption: false,
        enableBlockedReason: "vault_not_configured",
      })
    )
    flush()
    mount()
    expect(screen.queryByLabelText("Choose a passphrase")).toBeNull()
    begin()
    await setupVault()
    expect(mocks.enable).not.toHaveBeenCalled()
    expect(screen.queryByRole("button", { name: "Cancel" })).toBeNull()
    // A server refetch must not throw away the only recovery code.
    setServer(graph())
    flush()
    expect(screen.getByTestId("secrets-recovery-code")).toBeTruthy()
    saveKit()
    expect(mocks.enable.mock.calls[0][0]).toEqual({
      kgID: KG,
      passphrase: pass,
    })
    expect(screen.queryByLabelText("Choose a passphrase")).toBeNull()
  })
  it("clears consent/passphrase when the selected Memory changes", async () => {
    const [kg, setKG] = createSignal(KG)
    setServer(graph())
    flush()
    mount(kg)
    begin()
    typePass()
    setKG("another-memory")
    flush()
    setServer(graph({ kgId: "another-memory" }))
    flush()
    expect(screen.queryByLabelText("Your passphrase")).toBeNull()
    begin()
    expect(
      (screen.getByLabelText("Your passphrase") as HTMLInputElement).value
    ).toBe("")
    expect(mocks.enable).not.toHaveBeenCalled()
  })
  it("keeps the recovery kit through a Memory switch but never encrypts the new Memory", async () => {
    const [kg, setKG] = createSignal(KG)
    setServer(
      graph({
        vaultConfigured: false,
        canEnableEncryption: false,
        enableBlockedReason: "vault_not_configured",
      })
    )
    flush()
    mount(kg)
    begin()
    await setupVault()
    setKG("another-memory")
    flush()
    setServer(graph({ kgId: "another-memory" }))
    flush()
    expect(screen.getByTestId("secrets-recovery-code")).toBeTruthy()
    saveKit()
    expect(mocks.enable).not.toHaveBeenCalled()
    expect(screen.queryByTestId("secrets-recovery-code")).toBeNull()
  })
  it("keeps an in-flight setup mounted across a Memory switch so the only kit is not lost", async () => {
    let finish!: (value: { recoveryCode: string }) => void
    mocks.setup.mockImplementation(
      () =>
        new Promise((resolve) => {
          finish = resolve
        })
    )
    const [kg, setKG] = createSignal(KG)
    setServer(
      graph({
        vaultConfigured: false,
        canEnableEncryption: false,
        enableBlockedReason: "vault_not_configured",
      })
    )
    flush()
    mount(kg)
    begin()
    fireEvent.input(screen.getByLabelText("Choose a passphrase"), {
      target: { value: pass },
    })
    flush()
    fireEvent.input(screen.getByLabelText("Confirm passphrase"), {
      target: { value: pass },
    })
    flush()
    fireEvent.click(screen.getByRole("button", { name: "Continue" }))
    flush()
    // Resolve setup only after switching Memories.
    expect(screen.queryByRole("button", { name: "Cancel" })).toBeNull()
    setKG("another-memory")
    flush()
    setServer(graph({ kgId: "another-memory" }))
    flush()
    finish({ recoveryCode: "SYNTHETIC-RECOVERY-CODE" })
    await Promise.resolve()
    flush()
    expect(screen.getByTestId("secrets-recovery-code")).toBeTruthy()
    saveKit()
    expect(mocks.enable).not.toHaveBeenCalled()
  })
  it("provides an error retry without claiming Not encrypted", async () => {
    mocks.error = true
    mount()
    expect(screen.queryByRole("status")).toBeNull()
    fireEvent.click(screen.getByRole("button", { name: "Try again" }))
    flush()
    expect(mocks.refetch).toHaveBeenCalledOnce()
  })
})

describe("truthful completion", async () => {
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
  it("requires both modes, completed conversion and zero remaining memories", async () => {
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
    flush()
    mount()
    expect(screen.getByRole("status").textContent).toBe("Encrypted")
    expect(
      screen.queryByRole("button", { name: "Encrypt my memories" })
    ).toBeNull()
  })
  it("offers an authenticated retry on a parked conversion", async () => {
    setServer(
      graph({
        enrolled: true,
        subjectTextMode: "encrypted",
        embeddingMode: "encrypted",
        backfillState: "failed",
      })
    )
    flush()
    mount()
    begin()
    typePass()
    confirm()
    expect(mocks.enable).toHaveBeenCalledOnce()
  })
})

describe("conversion progress", () => {
  const converting = (
    conversionProgress?: GraphEncryption["conversionProgress"],
    backfillState: GraphEncryption["backfillState"] = "running"
  ) =>
    graph({
      enrolled: true,
      subjectTextMode: "encrypted",
      embeddingMode: "encrypted",
      backfillState,
      unencryptedMemories: 6,
      conversionProgress,
    })
  const bar = () =>
    screen.getByRole("progressbar", { name: "Encryption progress" })

  it("shows both phases from the server's counts", () => {
    setServer(
      converting({
        memoriesTotal: 10,
        memoriesEncrypted: 4,
        searchDataTotal: 8,
        searchDataEncrypted: 0,
      })
    )
    flush()
    mount()
    expect(bar().getAttribute("aria-valuenow")).toBe("22")
    expect(screen.getByText(/Saved memories: 4 of 10/)).toBeTruthy()
    expect(screen.getByText(/Search data: 0 of 8/)).toBeTruthy()
    expect(
      screen.getByText(
        "You can keep using Ditto while we encrypt your memories."
      )
    ).toBeTruthy()
    expect(screen.getByRole("status").textContent).toBe("Encrypting…")
  })

  it("never shows 100% before the server records done", () => {
    const all = {
      memoriesTotal: 10,
      memoriesEncrypted: 10,
      searchDataTotal: 8,
      searchDataEncrypted: 8,
    }
    expect(encryptionProgress(converting(all))).toMatchObject({
      percent: 99,
      verifying: true,
    })
    setServer(converting(all))
    flush()
    mount()
    expect(bar().getAttribute("aria-valuenow")).toBe("99")
    expect(
      screen.getByText("Checking that everything is protected…")
    ).toBeTruthy()
    expect(screen.getByRole("status").textContent).toBe("Encrypting…")
  })

  it("is indeterminate when nothing is measurable", () => {
    // An older backend sends no counts: keep its remaining-memories line.
    setServer(converting(undefined))
    flush()
    mount()
    expect(bar().hasAttribute("aria-valuenow")).toBe(false)
    expect(
      document.getElementById(bar().getAttribute("aria-describedby") ?? "")
        ?.textContent
    ).toBe("6 memories remaining.")
    cleanup()
    const empty = {
      memoriesTotal: 0,
      memoriesEncrypted: 0,
      searchDataTotal: 0,
      searchDataEncrypted: 0,
    }
    expect(encryptionProgress(converting(empty)).percent).toBeNull()
  })

  it("omits a search-data phase the graph does not have", () => {
    expect(
      encryptionProgress(
        converting({
          memoriesTotal: 3,
          memoriesEncrypted: 1,
          searchDataTotal: 0,
          searchDataEncrypted: 0,
        })
      )
    ).toEqual({
      percent: 33,
      memories: { done: 1, total: 3 },
      searchData: undefined,
      verifying: false,
    })
  })

  it("drops the bar on completion and on failure", () => {
    setServer(converting(undefined, "done"))
    flush()
    mount()
    expect(screen.queryByRole("progressbar")).toBeNull()
    cleanup()
    setServer(converting(undefined, "failed"))
    flush()
    mount()
    expect(screen.queryByRole("progressbar")).toBeNull()
    expect(screen.getByRole("status").textContent).toBe("Needs attention")
  })
})
