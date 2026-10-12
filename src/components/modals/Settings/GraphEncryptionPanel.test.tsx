/// <reference lib="dom" />
import { cleanup, fireEvent, render, screen } from "@solidjs/testing-library"
import { createSignal } from "solid-js"
import { afterEach, describe, expect, it, vi } from "vitest"
import type { GraphEncryption } from "@/api/memoryEncryption"
import { GraphEncryptionPanel } from "./GraphEncryptionPanel"

type ConfirmConfig = {
  title: string
  content: unknown
  confirmLabel?: string
  onConfirm?: () => void
}

// Reactive, so a test can change what the server reports while mounted.
const [serverState, setServerState] = createSignal<GraphEncryption | null>(null)

const mocks = vi.hoisted(() => ({
  isError: false,
  pending: false,
  enrol: vi.fn(),
  sealSubjects: vi.fn(),
  sealEmbeddings: vi.fn(),
  unseal: vi.fn(),
  invalidate: vi.fn(),
  confirm: vi.fn(),
  setupVault: vi.fn(),
}))

vi.mock("@/hooks/useMemoryEncryption", () => ({
  useGraphEncryption: () => ({
    get isSuccess() {
      return serverState() !== null
    },
    get isError() {
      return mocks.isError
    },
    get data() {
      return serverState() ?? undefined
    },
    refetch: vi.fn(),
  }),
  useEnrolGraphEncryption: () => ({ mutate: mocks.enrol, isPending: false }),
  useHideSearchData: () => ({
    mutate: mocks.sealSubjects,
    get isPending() {
      return mocks.pending
    },
  }),
  useSealEmbeddings: () => ({ mutate: mocks.sealEmbeddings, isPending: false }),
  useUnsealGraph: () => ({ mutate: mocks.unseal, isPending: false }),
  useInvalidateGraphEncryption: () => mocks.invalidate,
}))

vi.mock("@/hooks/useConfirmationDialog", () => ({
  useConfirmationDialog: () => ({ showConfirmationDialog: mocks.confirm }),
}))

vi.mock("@/hooks/useSecrets", () => ({
  useSetupVault: () => ({ mutate: mocks.setupVault, isPending: false }),
}))

const KG = "app_1_u1"

/** An enrolled graph its owner manages, conversion finished. */
function graph(overrides: Partial<GraphEncryption> = {}): GraphEncryption {
  return {
    kgId: KG,
    enrolled: true,
    tier: "standard",
    subjectTextMode: "plaintext",
    embeddingMode: "plaintext",
    backfillState: "done",
    backfillError: "",
    exhaustiveRescoreCap: 10000,
    memoryCount: 1200,
    unencryptedMemories: 0,
    vaultConfigured: true,
    canEnrol: false,
    enrolBlockedReason: "already_enrolled",
    canManage: true,
    sealedTierAvailable: false,
    lexicalSearchDisabled: true,
    notYetProtected: [],
    sealedTierConsequences: [],
    ...overrides,
  }
}

/** A graph the caller could enrol right now. */
function enrollable(overrides: Partial<GraphEncryption> = {}) {
  return graph({
    enrolled: false,
    backfillState: "",
    lexicalSearchDisabled: false,
    canEnrol: true,
    enrolBlockedReason: "",
    canManage: false,
    ...overrides,
  })
}

function renderPanel(kg: () => string = () => KG) {
  return render(() => <GraphEncryptionPanel kg={kg} />)
}

/** The value next to a status label, e.g. rowValue("Memories"). */
function rowValue(label: string): string {
  const dt = screen.getAllByText(label).find((el) => el.tagName === "DT")
  return dt?.nextElementSibling?.textContent?.replace(/\s+/g, " ").trim() ?? ""
}

function lastConfirm(): ConfirmConfig {
  const call = mocks.confirm.mock.calls.at(-1)
  if (!call) throw new Error("no confirmation dialog was opened")
  return call[0] as ConfirmConfig
}

function confirmText(): string {
  const { content } = lastConfirm()
  return typeof content === "string"
    ? content
    : ((content as HTMLElement).textContent ?? "")
}

function typePassphrase(value: string) {
  fireEvent.input(screen.getByLabelText("Vault passphrase"), {
    target: { value },
  })
}

afterEach(() => {
  cleanup()
  setServerState(null)
  mocks.isError = false
  mocks.pending = false
  for (const fn of [
    mocks.enrol,
    mocks.sealSubjects,
    mocks.sealEmbeddings,
    mocks.unseal,
    mocks.invalidate,
    mocks.confirm,
    mocks.setupVault,
  ]) {
    fn.mockReset()
  }
})

describe("GraphEncryptionPanel — enrolment", () => {
  it("offers enrolment when the server says this caller can, and names the cost", () => {
    setServerState(enrollable())
    renderPanel()

    const input = screen.getByLabelText("Vault passphrase")
    // Deliberate: a password manager holding the vault passphrase is the
    // likeliest defence against losing it.
    expect(input.getAttribute("autocomplete")).toBe("current-password")
    expect(
      screen.getByText(/Keyword search over this graph stops working/i)
    ).toBeTruthy()
    expect(
      screen.getByText(/Encryption can't be turned off from the app/i)
    ).toBeTruthy()
    // Losing passphrase and recovery code locks the USER out of the vault;
    // the server's wrapping keeps a standard graph readable. Say exactly that.
    const note = screen.getByText(/you can't unlock your vault again/i)
    expect(note.textContent).toMatch(/memories stay readable in Ditto/)
    expect(input.getAttribute("aria-describedby")).toBe(note.id)
    expect(screen.queryByText(/not even Ditto/i)).toBeNull()
  })

  // Enrolment cannot be undone from the app, so the passphrase submit opens
  // the confirmation dialog and nothing reaches the server until it is
  // accepted.
  it("confirms before enrolling, then enrols the graph it was confirmed for", () => {
    setServerState(enrollable())
    renderPanel()

    typePassphrase("correct horse battery")
    fireEvent.click(screen.getByRole("button", { name: "Encrypt this graph" }))

    expect(mocks.confirm).toHaveBeenCalledTimes(1)
    expect(mocks.enrol).not.toHaveBeenCalled()
    expect(confirmText()).toMatch(/Keyword search over this graph stops/)
    expect(confirmText()).toMatch(/can't be turned off from the app/)
    expect(confirmText()).toMatch(/you can't unlock your vault again/)
    expect(confirmText()).toMatch(/This graph stays readable in Ditto/)
    expect(confirmText()).not.toMatch(/not even Ditto/)

    lastConfirm().onConfirm?.()
    expect(mocks.enrol).toHaveBeenCalledWith(
      { kgID: KG, passphrase: "correct horse battery" },
      expect.anything()
    )
  })

  it("clears the passphrase after a successful enrol", () => {
    setServerState(enrollable())
    renderPanel()

    typePassphrase("correct horse battery")
    fireEvent.click(screen.getByRole("button", { name: "Encrypt this graph" }))
    lastConfirm().onConfirm?.()
    const options = mocks.enrol.mock.calls[0][1] as { onSuccess: () => void }
    options.onSuccess()

    expect(
      (screen.getByLabelText("Vault passphrase") as HTMLInputElement).value
    ).toBe("")
  })

  it("clears the passphrase when the selected graph changes", () => {
    setServerState(enrollable())
    const [kg, setKg] = createSignal(KG)
    renderPanel(kg)

    typePassphrase("typed for graph A")
    setKg("app_2_u1")

    expect(
      (screen.getByLabelText("Vault passphrase") as HTMLInputElement).value
    ).toBe("")
  })

  // Non-owners, company graphs and shared graphs get a reason and no live
  // control: a button that can only fail is worse than one that explains.
  it.each([
    ["not_owner", /Only this graph's owner/],
    ["company_graph", /Only your own personal graphs can be encrypted/],
    ["shared_graph", /Only your own personal graphs can be encrypted/],
    ["feature_disabled", /isn't available on your account/],
    ["some_future_reason", /can't be turned on for this graph right now/],
  ])("renders %s read-only with its reason", (reason, expected) => {
    setServerState(enrollable({ canEnrol: false, enrolBlockedReason: reason }))
    renderPanel()

    expect(screen.getByText(expected)).toBeTruthy()
    expect(screen.queryByLabelText("Vault passphrase")).toBeNull()
    expect(screen.queryAllByRole("button")).toHaveLength(0)
  })
})

describe("GraphEncryptionPanel — the vault prerequisite", () => {
  it("renders vault setup instead of a passphrase form the user cannot fill", () => {
    setServerState(
      enrollable({
        vaultConfigured: false,
        canEnrol: false,
        enrolBlockedReason: "vault_not_configured",
      })
    )
    renderPanel()

    expect(screen.getByText("Set up your secrets vault")).toBeTruthy()
    expect(screen.queryByLabelText("Vault passphrase")).toBeNull()
  })

  // The vault is only the answer when it is what stands in the way.
  it("does not send someone who could never enrol through vault setup", () => {
    setServerState(
      enrollable({
        vaultConfigured: false,
        canEnrol: false,
        enrolBlockedReason: "company_graph",
      })
    )
    renderPanel()

    expect(screen.queryByText("Set up your secrets vault")).toBeNull()
    expect(
      screen.getByText(/Only your own personal graphs can be encrypted/)
    ).toBeTruthy()
  })

  // The server reports the vault as configured before the user has saved the
  // recovery code. Unmounting the card then would discard the only copy.
  it("keeps the recovery code on screen after the server says the vault exists", () => {
    setServerState(
      enrollable({
        vaultConfigured: false,
        canEnrol: false,
        enrolBlockedReason: "vault_not_configured",
      })
    )
    mocks.setupVault.mockImplementation(
      (
        _p: string,
        opts?: { onSuccess?: (r: { recoveryCode: string }) => void }
      ) => opts?.onSuccess?.({ recoveryCode: "RECOVERY-CODE-1" })
    )
    renderPanel()

    const pass = "a long enough vault passphrase"
    fireEvent.input(screen.getByLabelText(/Choose a passphrase/i), {
      target: { value: pass },
    })
    fireEvent.input(screen.getByLabelText(/Confirm passphrase/i), {
      target: { value: pass },
    })
    fireEvent.click(screen.getByRole("button", { name: /Create vault/i }))
    expect(screen.getByTestId("secrets-recovery-code").textContent).toBe(
      "RECOVERY-CODE-1"
    )

    // A refetch (window focus, say) now reports the vault.
    setServerState(enrollable())
    expect(screen.getByTestId("secrets-recovery-code").textContent).toBe(
      "RECOVERY-CODE-1"
    )
    // And enrolment waits until the code has been dealt with.
    expect(screen.queryByLabelText("Vault passphrase")).toBeNull()

    fireEvent.click(screen.getByTestId("secrets-recovery-ack"))
    fireEvent.click(screen.getByTestId("secrets-recovery-loss-ack"))
    fireEvent.click(screen.getByRole("button", { name: /Continue/i }))

    expect(mocks.invalidate).toHaveBeenCalledWith(KG)
    expect(screen.queryByTestId("secrets-recovery-code")).toBeNull()
    expect(screen.getByLabelText("Vault passphrase")).toBeTruthy()
  })
})

describe("GraphEncryptionPanel — one-way controls", () => {
  it("says on each opt-in that it cannot be turned off", () => {
    setServerState(graph())
    renderPanel()

    expect(
      screen.getAllByText(/This can't be turned off from the app/i)
    ).toHaveLength(1)
  })

  it("confirms before encrypting concept names", () => {
    setServerState(graph())
    renderPanel()

    fireEvent.click(
      screen.getByRole("button", { name: "Hide search data too" })
    )
    expect(mocks.sealSubjects).not.toHaveBeenCalled()
    expect(lastConfirm().title).toMatch(/Hide search data too/)
    expect(confirmText()).toMatch(/can't be turned off from the app/)

    lastConfirm().onConfirm?.()
    expect(mocks.sealSubjects).toHaveBeenCalledWith({ kgID: KG })
  })

  it("confirms before encrypting embeddings, naming the cap and this graph's size", () => {
    setServerState(graph({ memoryCount: 4321 }))
    renderPanel()

    fireEvent.click(
      screen.getByRole("button", { name: "Hide search data too" })
    )
    expect(mocks.sealSubjects).not.toHaveBeenCalled()
    expect(confirmText()).toMatch(/10,000/)
    expect(confirmText()).toMatch(/4,321/)
    expect(confirmText()).toMatch(/can't be turned off from the app/)

    lastConfirm().onConfirm?.()
    expect(mocks.sealSubjects).toHaveBeenCalledWith({ kgID: KG })
  })

  // Above the cap this is not a slower search but no search by meaning at
  // all, permanently — so it is not offered, and the reason is announced.
  it("disables embedding encryption above the cap and says why", () => {
    setServerState(graph({ memoryCount: 20000 }))
    renderPanel()

    const button = screen.getByRole("button", { name: "Hide search data too" })
    expect(button.hasAttribute("disabled")).toBe(true)

    const reason = screen.getByText(/that extra-private search supports/i)
    expect(reason.textContent).toMatch(/20,000/)
    expect(reason.textContent).toMatch(/10,000/)
    const reasonEl = reason.closest("p")
    expect(reasonEl?.id).toBeTruthy()
    expect(button.getAttribute("aria-describedby")).toContain(reasonEl?.id)

    fireEvent.click(button)
    expect(mocks.confirm).not.toHaveBeenCalled()
  })

  it("offers embedding encryption at or below the cap", () => {
    setServerState(graph({ memoryCount: 10000 }))
    renderPanel()

    const button = screen.getByRole("button", { name: "Hide search data too" })
    expect(button.hasAttribute("disabled")).toBe(false)
    expect(screen.queryByText(/that extra-private search supports/i)).toBeNull()
  })
  it("offers private indexed search above the old cap without promising unlimited throughput", () => {
    setServerState(
      graph({ memoryCount: 10453, privateSearchIndexAvailable: true })
    )
    renderPanel()
    const button = screen.getByRole("button", { name: "Hide search data too" })
    expect(button.hasAttribute("disabled")).toBe(false)
    expect(screen.queryByText(/that extra-private search supports/i)).toBeNull()
    fireEvent.click(button)
    expect(confirmText()).toMatch(/without a memory-count cutoff/)
    expect(confirmText()).toMatch(/servers/)
    expect(confirmText()).not.toMatch(/turns off entirely/)
  })

  it("keeps the button's name while working and marks it busy", () => {
    mocks.pending = true
    setServerState(graph())
    renderPanel()

    const button = screen.getByRole("button", { name: "Hide search data too" })
    expect(button.getAttribute("aria-busy")).toBe("true")
  })

  it("shows an enrolled graph read-only to someone who cannot manage it", () => {
    setServerState(graph({ canManage: false }))
    renderPanel()

    expect(
      screen.getByText(/Only this graph's owner can change how it is stored/)
    ).toBeTruthy()
    expect(screen.queryAllByRole("button")).toHaveLength(0)
  })
})

describe("GraphEncryptionPanel — status", () => {
  it("summarizes standard search privacy without implying search data is encrypted", () => {
    setServerState(
      graph({
        privateSearchIndexAvailable: true,
        notYetProtected: ["connector history"],
      })
    )
    renderPanel()
    expect(rowValue("Search privacy")).toBe("Standard")
    expect(screen.getByText(/Search data can still/)).toBeVisible()
    expect(screen.queryByText(/Search data is encrypted too/)).toBeNull()
    expect(screen.getByText(/this isn't end-to-end encryption/)).toBeVisible()
    const details = screen.getByText("Technical details").closest("details")
    expect(details).not.toHaveAttribute("open")
    const exclusions = screen.getByText("Not covered yet").closest("details")
    expect(exclusions).not.toHaveAttribute("open")
    expect(screen.getByText(/Not every copy is covered/)).toBeVisible()
  })

  it("says not encrypted for a graph that is not", () => {
    setServerState(enrollable())
    renderPanel()

    expect(rowValue("Memories")).toBe("Not encrypted")
  })

  // Right after enrolment the old headline said "Encrypted" while the
  // existing memories were still readable.
  it("says encrypting, with what remains, while converting", () => {
    setServerState(
      graph({ backfillState: "running", unencryptedMemories: 12340 })
    )
    renderPanel()

    expect(rowValue("Memories")).toBe("Encrypting… 12,340 remaining")
  })

  it("says encrypting before the conversion has a count", () => {
    setServerState(graph({ backfillState: "pending", unencryptedMemories: 0 }))
    renderPanel()

    expect(rowValue("Memories")).toBe("Encrypting…")
  })

  it("says the conversion failed, and why", () => {
    setServerState(
      graph({
        backfillState: "failed",
        backfillError: "Ditto could not read 3 memories.",
        unencryptedMemories: 3,
      })
    )
    renderPanel()

    expect(rowValue("Memories")).toBe("Encryption failed")
    expect(screen.getByText("Ditto could not read 3 memories.")).toBeTruthy()
    expect(screen.getByText(/Contact Ditto support/)).toBeTruthy()
  })

  it("says decrypting while an operator removes encryption", () => {
    setServerState(graph({ backfillState: "decrypting" }))
    renderPanel()

    expect(rowValue("Memories")).toBe("Decrypting…")
  })

  it("says encrypted only once the conversion is done", () => {
    setServerState(graph({ backfillState: "done" }))
    renderPanel()

    expect(rowValue("Memories")).toBe("Encrypted")
  })

  it.each([
    ["pending", "Encrypting…"],
    ["running", "Encrypting…"],
    ["failed", "Encryption failed"],
    ["decrypting", "Decrypting…"],
    ["done", "Encrypted"],
  ] as const)(
    "does not overstate vector or concept protection during %s",
    (state, label) => {
      setServerState(
        graph({
          backfillState: state,
          subjectTextMode: "encrypted",
          embeddingMode: "encrypted",
          unencryptedMemories: 0,
        })
      )
      renderPanel()
      expect(rowValue("Concept names")).toBe(label)
      expect(rowValue("Embeddings")).toBe(label)
      for (const title of ["Search privacy"]) {
        const card = screen
          .getByRole("heading", { name: title })
          .closest("section")
        expect(card?.textContent).toContain(
          state === "done" ? "Extra privacy is on" : label
        )
        if (state !== "done") {
          expect(card?.textContent).not.toContain("are encrypted")
          expect(card?.querySelector(".text-emerald-600")).toBeNull()
        }
      }
      if (state === "failed") {
        expect(
          screen.getByText(/Some existing content has not finished converting/)
        ).toBeTruthy()
      }
    }
  )

  it("shows what is not covered when the server says something is not", () => {
    setServerState(graph({ notYetProtected: ["agent chat messages"] }))
    renderPanel()

    expect(screen.getByText(/Not covered yet/i)).toBeTruthy()
    expect(screen.getByText("agent chat messages")).toBeTruthy()
  })

  it("hides the not-covered block when everything is covered", () => {
    setServerState(graph())
    renderPanel()

    expect(screen.queryByText(/Not covered yet/i)).toBeNull()
  })

  // A failed load — including a response the strict schema rejects — must not
  // render as "not encrypted": that reads as a state, not a failure.
  it("reports a failed load rather than showing a default state", () => {
    mocks.isError = true
    renderPanel()

    expect(screen.getByRole("alert")).toBeTruthy()
    expect(screen.queryByText("Not encrypted")).toBeNull()
    expect(screen.queryByLabelText("Vault passphrase")).toBeNull()
  })
})

describe("GraphEncryptionPanel — the sealed tier", () => {
  // The backend refuses new seals. Nothing may offer one, even if a stale or
  // staging response still carries the old consequence list.
  it("never offers sealing", () => {
    setServerState(
      graph({
        sealedTierConsequences: [
          { id: "a", capability: "Ingest stops", detail: "No sync." },
        ],
      })
    )
    renderPanel()

    expect(screen.queryByRole("button", { name: /^Seal/i })).toBeNull()
    expect(screen.queryByText(/including Ditto's own servers/i)).toBeNull()
  })

  it("describes an already-sealed graph as a rule, not a lock", () => {
    setServerState(graph({ tier: "sealed" }))
    renderPanel()

    expect(screen.getByText("This graph is sealed")).toBeTruthy()
    expect(screen.getByText(/not a lock they can't open/)).toBeTruthy()
    expect(rowValue("Tier")).toBe("Sealed")
  })

  it("confirms before unsealing, naming what resumes", () => {
    setServerState(
      graph({
        tier: "sealed",
        sealedTierConsequences: [
          { id: "a", capability: "Ingest stops", detail: "No sync." },
        ],
      })
    )
    renderPanel()

    fireEvent.click(screen.getByRole("button", { name: "Unseal this graph" }))
    expect(mocks.unseal).not.toHaveBeenCalled()
    expect(confirmText()).toMatch(/starts reading it again/)
    expect(confirmText()).toMatch(/Ingest stops/)
    expect(confirmText()).toMatch(/can't seal this graph again/)

    lastConfirm().onConfirm?.()
    expect(mocks.unseal).toHaveBeenCalledWith({ kgID: KG })
  })

  it("does not let someone who cannot manage the graph unseal it", () => {
    setServerState(graph({ tier: "sealed", canManage: false }))
    renderPanel()

    expect(screen.queryByRole("button", { name: /Unseal/i })).toBeNull()
    expect(
      screen.getByText(/Only this graph's owner can unseal it/)
    ).toBeTruthy()
  })
})
