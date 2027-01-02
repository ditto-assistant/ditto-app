import "@/test/webLocks"
import "@heyditto/sovereign-memory/testing/nodeWebCrypto"
import "fake-indexeddb/auto"
/// <reference lib="dom" />
import {
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
} from "@solidjs/testing-library"
import { QueryClient, QueryClientProvider } from "@tanstack/solid-query"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import { randomBytes, toB64, toHex } from "@heyditto/sovereign-memory/bytes"
import { createBrowserDeviceStore } from "@heyditto/sovereign-memory/opfsStore"
import { pushMemories, unlockRoot } from "@heyditto/sovereign-memory/vault"
import { createMemoryRelay } from "@/test/memoryRelay"
import SovereignRestoreForm from "./SovereignRestoreForm"
import SovereignVaultSetupCard from "./SovereignVaultSetupCard"

const uid = "card-user"
const kg = `user_memories_${uid}`
const relayRef = vi.hoisted(() => ({
  current: null as null | ReturnType<
    typeof import("@/test/memoryRelay").createMemoryRelay
  >,
}))
const passkeyMock = vi.hoisted(() => ({
  prf: null as Uint8Array<ArrayBuffer> | null,
  calls: 0,
  noPrf: false,
}))

vi.mock("@/lib/fetchDittoAPI", async () => {
  const { routeSovereignRequest: route } = await import("@/test/memoryRelay")
  return {
    fetchDittoAPIOrThrow: (
      url: string,
      schema: { parse: (v: unknown) => unknown },
      options?: { method?: string; body?: unknown }
    ) => route(relayRef.current!.transport, url, schema, options),
  }
})
vi.mock("@/hooks/useAuth", () => ({
  useAuth: () => ({
    isLoading: () => false,
    user: () => ({ uid, email: "card@example.test" }),
  }),
}))
// A PRF-capable authenticator: jsdom has no WebAuthn, so the passkey module
// returns what a real authenticator would (credential id, salt, PRF output).
vi.mock("@heyditto/sovereign-memory/passkey", async () => {
  const bytes = await import("@heyditto/sovereign-memory/bytes")
  return {
    passkeyVaultAvailable: () => true,
    setupVaultPasskey: async () => {
      passkeyMock.calls += 1
      if (passkeyMock.noPrf) {
        const { PasskeyPrfError } = await import("@/lib/webauthn")
        throw new PasskeyPrfError("prf_unavailable")
      }
      passkeyMock.prf = bytes.randomBytes(32)
      return {
        credentialId: bytes.toB64(bytes.randomBytes(16)),
        salt: bytes.randomBytes(32),
        rpId: "localhost",
        prfOutput: bytes.copyBytes(passkeyMock.prf),
      }
    },
  }
})
// The kit's QR/PDF rendering has its own tests; show the code it was given.
vi.mock("@/components/modals/Settings/secrets/RecoveryKit", () => ({
  default: (props: { code: string }) => (
    <p data-testid="mock-recovery-kit">{props.code}</p>
  ),
}))

const FORBIDDEN_COPY = /end[\s-]*to[\s-]*end|\bE2EE?\b/i

function mount(ui: () => import("@solidjs/web").JSX.Element) {
  const client = new QueryClient({
    defaultOptions: { queries: { retry: false }, mutations: { retry: false } },
  })
  return render(() => (
    <QueryClientProvider client={client}>{ui()}</QueryClientProvider>
  ))
}

beforeEach(() => {
  relayRef.current = createMemoryRelay(uid)
  passkeyMock.prf = null
  passkeyMock.calls = 0
  passkeyMock.noPrf = false
})

afterEach(async () => {
  cleanup()
  await createBrowserDeviceStore().wipe(uid)
})

describe("SovereignVaultSetupCard", () => {
  it("keeps setup closed until status confirms eligibility and lets the user retry", async () => {
    vi.spyOn(relayRef.current!.transport, "status").mockRejectedValueOnce(
      new Error("offline")
    )
    mount(() => <SovereignVaultSetupCard onSkip={() => undefined} />)
    const retry = await screen.findByTestId("sovereign-status-retry")
    expect(screen.queryByTestId("sovereign-setup-start")).toBeNull()
    expect(screen.getByTestId("sovereign-setup-skip")).toBeEnabled()
    await fireEvent.click(retry)
    expect(await screen.findByTestId("sovereign-setup-start")).toBeEnabled()
  })

  it("skips without contacting the relay", async () => {
    const onSkip = vi.fn()
    mount(() => <SovereignVaultSetupCard onSkip={onSkip} />)
    expect(
      await screen.findByText(/Skipping keeps Standard Protection/)
    ).toBeInTheDocument()
    await fireEvent.click(screen.getByTestId("sovereign-setup-skip"))
    expect(onSkip).toHaveBeenCalledOnce()
    expect(relayRef.current!.state.root).toBeNull()
    expect(relayRef.current!.state.wire).toEqual([])
  })

  it("passkey PRF + recovery PDF → enroll → fresh-device restore roundtrip", async () => {
    const onComplete = vi.fn()
    const holds: boolean[] = []
    mount(() => (
      <SovereignVaultSetupCard
        onComplete={onComplete}
        onSkip={() => undefined}
        onHoldChange={(holding) => holds.push(holding)}
      />
    ))
    await fireEvent.click(await screen.findByTestId("sovereign-setup-start"))
    // No passkey and no passphrase yet: nothing to continue with.
    expect(screen.getByTestId("sovereign-continue")).toBeDisabled()
    await fireEvent.click(screen.getByTestId("sovereign-passkey"))
    expect(
      await screen.findByTestId("sovereign-passkey-ready")
    ).toBeInTheDocument()
    await fireEvent.click(screen.getByTestId("sovereign-continue"))

    const code = (await screen.findByTestId("mock-recovery-kit")).textContent!
    expect(code).toMatch(/^ditto_rec_[0-9a-f]{64}$/)
    expect(holds.at(-1)).toBe(true)
    // Saving the recovery PDF is required before the vault is created.
    expect(screen.getByTestId("sovereign-finish")).toBeDisabled()
    expect(screen.queryByTestId("sovereign-quorum")).toBeNull()
    await fireEvent.click(screen.getByTestId("sovereign-kit-saved"))
    await fireEvent.click(screen.getByTestId("sovereign-finish"))

    expect(
      await screen.findByTestId("sovereign-setup-done")
    ).toBeInTheDocument()
    expect(onComplete).toHaveBeenCalledOnce()
    expect(holds.at(-1)).toBe(false)
    expect(document.body.textContent).not.toMatch(FORBIDDEN_COPY)

    const relay = relayRef.current!.state
    expect(relay.legacyServerWrapPresent).toBe(false)
    expect(relay.root?.wrappedPasskeyPrf).toBeTruthy()
    expect(relay.root?.wrappedRecovery).toBeTruthy()
    expect(relay.root?.wrappedPassphrase).toBeUndefined()
    const wire = relay.wire.join("\n")
    expect(wire).not.toContain(code)
    expect(wire).not.toContain(code.slice("ditto_rec_".length))
    expect(wire).not.toContain(toB64(passkeyMock.prf!))
    expect(wire).not.toContain(toHex(passkeyMock.prf!))

    // This browser now writes an encrypted memory.
    await pushMemories({
      uid,
      transport: relayRef.current!.transport,
      store: createBrowserDeviceStore(),
      kgId: kg,
      ops: [{ id: "m1", value: { text: "Seat 14A, aisle never" } }],
    })
    expect(JSON.stringify(relay.envelopes)).not.toContain("Seat 14A")

    // Disaster: every device is gone. A fresh browser restores from the PDF code.
    cleanup()
    await createBrowserDeviceStore().wipe(uid)
    mount(() => <SovereignRestoreForm />)
    await fireEvent.input(screen.getByLabelText("Recovery code"), {
      target: { value: code },
    })
    await fireEvent.click(screen.getByRole("button", { name: "Restore" }))
    expect(
      await screen.findByTestId("sovereign-restore-done")
    ).toHaveTextContent("Memories decrypted here: 1")
    const restored = await createBrowserDeviceStore().readMemories(uid)
    expect(restored.find((memory) => memory.id === "m1")?.value).toEqual({
      text: "Seat 14A, aisle never",
    })
    expect(relay.roster).toHaveLength(2)
    expect(relay.wire.join("\n")).not.toContain(code)
    expect(document.body.textContent).not.toMatch(FORBIDDEN_COPY)
  })

  it("explains a wrong recovery code without showing raw errors", async () => {
    mount(() => <SovereignVaultSetupCard onSkip={() => undefined} />)
    await fireEvent.click(await screen.findByTestId("sovereign-setup-start"))
    await fireEvent.click(screen.getByTestId("sovereign-passkey"))
    await screen.findByTestId("sovereign-passkey-ready")
    await fireEvent.click(screen.getByTestId("sovereign-continue"))
    await fireEvent.click(await screen.findByTestId("sovereign-kit-saved"))
    await fireEvent.click(screen.getByTestId("sovereign-finish"))
    await screen.findByTestId("sovereign-setup-done")
    cleanup()
    await createBrowserDeviceStore().wipe(uid)

    mount(() => <SovereignRestoreForm />)
    await fireEvent.input(screen.getByLabelText("Recovery code"), {
      target: { value: `ditto_rec_${"0".repeat(64)}` },
    })
    await fireEvent.click(screen.getByRole("button", { name: "Restore" }))
    expect(
      await screen.findByTestId("sovereign-restore-error")
    ).toHaveTextContent("That code doesn't open this vault")
    expect(screen.getByTestId("sovereign-restore-error")).not.toHaveTextContent(
      "unwrap_failed"
    )
  })

  it("releases the recovery hold when it unmounts on the kit step", async () => {
    const holds: boolean[] = []
    const view = mount(() => (
      <SovereignVaultSetupCard
        onHoldChange={(holding) => holds.push(holding)}
      />
    ))
    await fireEvent.click(await screen.findByTestId("sovereign-setup-start"))
    await fireEvent.click(screen.getByTestId("sovereign-passkey"))
    await screen.findByTestId("sovereign-passkey-ready")
    await fireEvent.click(screen.getByTestId("sovereign-continue"))
    await screen.findByTestId("mock-recovery-kit")
    expect(holds.at(-1)).toBe(true)
    view.unmount()
    expect(holds.at(-1)).toBe(false)
  })

  it("keeps the passkey usable when the card unmounts while enrolling", async () => {
    // Hold the relay's enroll call open so the card unmounts mid-flight.
    let release: () => void = () => undefined
    const gate = new Promise<void>((resolve) => (release = resolve))
    const transport = relayRef.current!.transport
    const enroll = transport.enroll
    transport.enroll = async (body) => {
      await gate
      return enroll(body)
    }
    const view = mount(() => <SovereignVaultSetupCard />)
    await fireEvent.click(await screen.findByTestId("sovereign-setup-start"))
    await fireEvent.click(screen.getByTestId("sovereign-passkey"))
    await screen.findByTestId("sovereign-passkey-ready")
    const prf = passkeyMock.prf!.slice()
    await fireEvent.click(screen.getByTestId("sovereign-continue"))
    await fireEvent.click(await screen.findByTestId("sovereign-kit-saved"))
    await fireEvent.click(screen.getByTestId("sovereign-finish"))
    view.unmount()
    release()
    await waitFor(() => expect(relayRef.current!.state.root).not.toBeNull())
    const keybag = await transport.keybag()
    await expect(
      unlockRoot(keybag, uid, { kind: "passkey_prf", prfOutput: prf })
    ).resolves.toBeTruthy()
  })

  it("does not register passkey after passkey when the authenticator has no PRF", async () => {
    passkeyMock.noPrf = true
    mount(() => <SovereignVaultSetupCard />)
    await fireEvent.click(await screen.findByTestId("sovereign-setup-start"))
    await fireEvent.click(screen.getByTestId("sovereign-passkey"))
    expect(
      await screen.findByText(
        "This passkey can't unlock a vault. Add a passphrase to continue."
      )
    ).toBeInTheDocument()
    expect(screen.getByTestId("sovereign-passkey")).toBeDisabled()
    await fireEvent.click(screen.getByTestId("sovereign-passkey"))
    expect(passkeyMock.calls).toBe(1)
    // The passphrase path still works.
    await fireEvent.input(screen.getByLabelText("Vault passphrase"), {
      target: { value: "correct horse battery staple" },
    })
    expect(screen.getByTestId("sovereign-continue")).toBeEnabled()
  })

  it("requires a 12-character passphrase when no passkey is used", async () => {
    mount(() => <SovereignVaultSetupCard />)
    await fireEvent.click(await screen.findByTestId("sovereign-setup-start"))
    const input = screen.getByLabelText("Vault passphrase")
    await fireEvent.input(input, { target: { value: "too short" } })
    expect(screen.getByTestId("sovereign-continue")).toBeDisabled()
    await fireEvent.input(input, {
      target: { value: toHex(randomBytes(8)) },
    })
    expect(screen.getByTestId("sovereign-continue")).toBeEnabled()
  })
})
