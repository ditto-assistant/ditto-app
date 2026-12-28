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
  GraphEncryptionPanel,
  memoryEncryptionStatus,
} from "./GraphEncryptionPanel"

const [server, setServer] = createSignal<GraphEncryption | undefined>()
const [mockIdentities, setMockIdentities] = createSignal<
  Array<{
    id: string
    address: string
    publicKey: string
    cryptoType: string
    kind: string
    createdAt: string
  }>
>([])
const [mockIdentitiesError, setMockIdentitiesError] = createSignal(false)
const mocks = vi.hoisted(() => ({
  enable: vi.fn().mockResolvedValue(undefined),
  setup: vi.fn(),
  setupWallet: vi.fn(),
  verifyWallet: vi.fn().mockResolvedValue({
    unlocked: true,
    mode: "wallet_challenge",
    address: "5GrwvaEF5zXb26Fz9rcQpDWS57CtERHpNehXCPcNoHGKutQY",
    cryptoType: "sr25519",
    verifiedAt: "2026-11-29T20:00:00Z",
    graphKeyOpened: true,
  }),
  invalidate: vi.fn(),
  unseal: vi.fn(),
  confirm: vi.fn(),
  refetch: vi.fn(),
  refetchIdentities: vi.fn(),
  error: false,
  pending: false,
}))
vi.mock("@/hooks/useAuth", () => ({
  useAuth: () => ({
    user: () => ({ uid: "synthetic" }),
    accountSessions: () => [],
  }),
}))
vi.mock("@/hooks/useBittensorSignIn", () => ({
  useBittensorSignInIdentities: () => ({
    identities: mockIdentities,
    isPending: () => false,
    isError: mockIdentitiesError,
    refetch: mocks.refetchIdentities,
  }),
  useInjectedBittensorWallets: () => () => [],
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
  WalletUnlockIncompleteError: class WalletUnlockIncompleteError extends Error {},
  useSetupVault: () => ({ mutate: mocks.setup, isPending: false }),
  useSetupVaultWithWallet: () => ({
    mutate: mocks.setupWallet,
    isPending: false,
  }),
  useVerifyWalletVaultUnlock: () => ({
    mutate: mocks.verifyWallet,
    isPending: false,
  }),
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
  fireEvent.click(screen.getByRole("button", { name: "Add Space protection" }))
  flush()
}
const typePass = () => {
  fireEvent.input(screen.getByLabelText("Your passphrase"), {
    target: { value: pass },
  })
  flush()
}
const confirm = () => {
  fireEvent.click(screen.getByRole("button", { name: "Add Space protection" }))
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
  setMockIdentities([])
  setMockIdentitiesError(false)
  flush()
  mocks.error = false
  mocks.pending = false
  for (const f of [
    mocks.enable,
    mocks.setup,
    mocks.setupWallet,
    mocks.verifyWallet,
    mocks.invalidate,
    mocks.unseal,
    mocks.confirm,
    mocks.refetch,
    mocks.refetchIdentities,
  ])
    f.mockReset()
  mocks.enable.mockResolvedValue(undefined)
  mocks.verifyWallet.mockResolvedValue({
    unlocked: true,
    mode: "wallet_challenge",
    address: "5GrwvaEF5zXb26Fz9rcQpDWS57CtERHpNehXCPcNoHGKutQY",
    cryptoType: "sr25519",
    verifiedAt: "2026-11-29T20:00:00Z",
    graphKeyOpened: true,
  })
})

describe("one Memory encryption flow", async () => {
  it("keeps one setup action for the personal Space with Sovereign Memory", () => {
    setServer(graph())
    flush()
    render(() => (
      <GraphEncryptionPanel kg={() => graph().kgId} managedBySovereign />
    ))
    flush()
    expect(screen.getByRole("status")).toHaveTextContent("Standard protection")
    expect(
      screen.queryByRole("button", { name: "Add Space protection" })
    ).toBeNull()
  })
  it("starts with one plain-language action, no settings choices or automatic enrollment", async () => {
    setServer(graph())
    flush()
    mount()
    const panel = screen.getByTestId("memory-encryption-settings")
    expect(screen.getByRole("heading").textContent).toBe(
      "Cloud encryption for this Space"
    )
    expect(screen.getByRole("status")).toHaveTextContent("Standard protection")
    expect(panel).not.toHaveTextContent("Not encrypted")
    expect(screen.getAllByRole("button")).toHaveLength(1)
    expect(screen.getByRole("button").textContent).toBe("Add Space protection")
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
    render(() => (
      <details data-space-protection="">
        <summary>Space</summary>
        <GraphEncryptionPanel kg={() => KG} />
      </details>
    ))
    expect(screen.getByText("Space").closest("details")?.open).toBe(true)
    expect(screen.getByRole("status").textContent).toBe("Needs attention")
    expect(screen.queryByText(/SYNTHETIC-SENSITIVE-DETAIL/)).toBeNull()
    expect(screen.getByRole("button").textContent).toBe("Add Space protection")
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
    expect(screen.getByText(/remove this extra protection/)).toBeTruthy()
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
    expect(screen.getByRole("status").textContent).toBe("Setup incomplete")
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
      screen.queryByRole("button", { name: "Add Space protection" })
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
      screen.queryByRole("button", { name: "Add Space protection" })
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
    expect(screen.getByRole("status").textContent).toBe("Extra protection on")
    expect(
      screen
        .getByText(/See the list under "About encryption"/)
        .closest("details")
    ).toBeNull()
    // The list that the sentence points to.
    const covered = screen.getByText("Other copies not covered")
    expect(
      covered.closest("details")?.querySelector("summary")?.textContent
    ).toContain("About encryption")
    expect(
      screen.queryByRole("button", { name: "Add Space protection" })
    ).toBeNull()
  })
  it.each([undefined, null, []])(
    "points to the list only when there is one (%s)",
    (notYetProtected) => {
      setServer(
        graph({
          enrolled: true,
          subjectTextMode: "encrypted",
          embeddingMode: "encrypted",
          backfillState: "done",
          notYetProtected,
        })
      )
      flush()
      mount()
      expect(
        screen.getByText(/Some of your content isn't covered yet/)
      ).toBeTruthy()
      expect(screen.queryByText(/See the list under/)).toBeNull()
      expect(screen.queryByText("Other copies not covered")).toBeNull()
    }
  )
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

  it("offers TAO wallet setup for linked coldkey users and allows switching to passphrase", async () => {
    setMockIdentities([
      {
        id: "tao-1",
        address: "5GrwvaEF5zXb26Fz9rcQpDWS57CtERHpNehXCPcNoHGKutQY",
        publicKey: `0x${"11".repeat(32)}`,
        cryptoType: "sr25519",
        kind: "sign-in",
        createdAt: "2026-11-29T00:00:00Z",
      },
    ])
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
    expect(screen.getByTestId("wallet-vault-setup-card")).toBeTruthy()
    expect(screen.getByTestId("wallet-vault-mode-badge").textContent).toContain(
      "SR25519 wallet challenge"
    )
    // User can still switch to passphrase setup if they prefer.
    fireEvent.click(screen.getByTestId("wallet-vault-switch-passphrase"))
    flush()
    expect(screen.getByLabelText("Choose a passphrase")).toBeTruthy()
  })

  it("keeps the passphrase recovery kit mounted if wallet identities arrive mid-setup", async () => {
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
    await setupVault()
    expect(screen.getByTestId("secrets-recovery-code")).toBeTruthy()
    // Simulate late async arrival of Bittensor sign-in identities.
    setMockIdentities([
      {
        id: "tao-late",
        address: "5GrwvaEF5zXb26Fz9rcQpDWS57CtERHpNehXCPcNoHGKutQY",
        publicKey: `0x${"11".repeat(32)}`,
        cryptoType: "sr25519",
        kind: "sign-in",
        createdAt: "2026-11-29T00:00:00Z",
      },
    ])
    flush()
    // Recovery kit must still be on screen — never unmounted by late identities.
    expect(screen.getByTestId("secrets-recovery-code")).toBeTruthy()
    expect(screen.queryByTestId("wallet-vault-setup-card")).toBeNull()
  })

  it("shows TAO wallet unlock status and verify action on an encrypted wallet-backed graph", async () => {
    setServer(
      graph({
        enrolled: true,
        subjectTextMode: "encrypted",
        embeddingMode: "encrypted",
        backfillState: "done",
        walletUnlockMode: "wallet_challenge",
        walletAddress: "5GrwvaEF5zXb26Fz9rcQpDWS57CtERHpNehXCPcNoHGKutQY",
        walletCryptoType: "sr25519",
      })
    )
    flush()
    mount()
    const statusBox = screen.getByTestId("memory-encryption-wallet-status")
    expect(statusBox.textContent).toContain("Protected by TAO wallet")
    expect(statusBox.textContent).toContain("SR25519 wallet challenge")
    fireEvent.click(screen.getByTestId("memory-encryption-verify-wallet-open"))
    flush()
    expect(
      screen.getByTestId("memory-encryption-verify-wallet-prompt")
    ).toBeTruthy()
  })

  it("resets preferPassphrase when switching graphs so the next graph defaults back to wallet setup", async () => {
    const [kg, setKg] = createSignal(KG)
    setMockIdentities([
      {
        id: "tao-1",
        address: "5GrwvaEF5zXb26Fz9rcQpDWS57CtERHpNehXCPcNoHGKutQY",
        publicKey: `0x${"11".repeat(32)}`,
        cryptoType: "sr25519",
        kind: "sign-in",
        createdAt: "2026-11-29T00:00:00Z",
      },
    ])
    setServer(
      graph({
        kgId: KG,
        vaultConfigured: false,
        canEnableEncryption: false,
        enableBlockedReason: "vault_not_configured",
      })
    )
    flush()
    mount(kg)
    begin()
    fireEvent.click(screen.getByTestId("wallet-vault-switch-passphrase"))
    flush()
    expect(screen.getByLabelText("Choose a passphrase")).toBeTruthy()

    const KG2 = "user_memories_other"
    setKg(KG2)
    setServer(
      graph({
        kgId: KG2,
        vaultConfigured: false,
        canEnableEncryption: false,
        enableBlockedReason: "vault_not_configured",
      })
    )
    flush()
    begin()
    expect(screen.getByTestId("wallet-vault-setup-card")).toBeTruthy()
  })

  it("shows a retry alert when checking linked TAO wallets fails", async () => {
    setMockIdentitiesError(true)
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
    const alert = screen.getByTestId("memory-encryption-wallet-load-error")
    expect(alert.textContent).toContain(
      "Couldn't check your linked TAO wallets."
    )
    fireEvent.click(screen.getByRole("button", { name: "Try again" }))
    expect(mocks.refetchIdentities).toHaveBeenCalledOnce()
  })
})
