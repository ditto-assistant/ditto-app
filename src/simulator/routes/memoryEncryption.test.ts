import { afterEach, describe, expect, it, vi } from "vitest"
import { z } from "zod"
import { GraphEncryptionSchema } from "@/api/memoryEncryption"
import { KeyringSchema, SetupKeyringResponseSchema } from "@/api/secrets"
import { fetchDittoAPI } from "../mockFetchDittoAPI"
import { resetSimulatorVault } from "./connectionsSecrets"
afterEach(() => {
  resetSimulatorVault()
  vi.unstubAllGlobals()
})
describe("encryption shares the canonical simulator vault", () => {
  it("uses setup, passphrase proof and recovery from the same state store", async () => {
    const network = vi.fn().mockRejectedValue(new Error("escaped simulator"))
    vi.stubGlobal("fetch", network)
    resetSimulatorVault()
    const path = "/api/v5/graphs/unified-test-memory/encryption"
    const passphrase = "synthetic test passphrase"
    const destroyed = await fetchDittoAPI(
      "/api/v5/secrets/keyring",
      z.object({ status: z.string() }),
      { method: "DELETE", body: { passphrase } }
    )
    expect(destroyed.err).toBeFalsy()
    const before = await fetchDittoAPI(path, GraphEncryptionSchema)
    expect(before.ok?.vaultConfigured).toBe(false)
    expect(before.ok?.canEnableEncryption).toBe(false)
    const setup = await fetchDittoAPI(
      "/api/v5/secrets/keyring",
      SetupKeyringResponseSchema,
      { method: "POST", body: { passphrase } }
    )
    expect(setup.err).toBeFalsy()
    const wrong = await fetchDittoAPI(`${path}/enable`, GraphEncryptionSchema, {
      method: "POST",
      body: { passphrase: "wrong" },
    })
    expect(wrong.err).toBeTruthy()
    expect(
      (await fetchDittoAPI(path, GraphEncryptionSchema)).ok?.enrolled
    ).toBe(false)
    const enabled = await fetchDittoAPI(
      `${path}/enable`,
      GraphEncryptionSchema,
      { method: "POST", body: { passphrase } }
    )
    expect(enabled.ok?.subjectTextMode).toBe("encrypted")
    expect(enabled.ok?.embeddingMode).toBe("encrypted")
    expect(enabled.ok?.backfillState).toBe("pending")
    for (let i = 0; i < 5; i++) await fetchDittoAPI(path, GraphEncryptionSchema)
    const done = await fetchDittoAPI(path, GraphEncryptionSchema)
    expect(done.ok?.backfillState).toBe("done")
    const recovered = await fetchDittoAPI(
      "/api/v5/secrets/keyring/recover",
      KeyringSchema,
      {
        method: "POST",
        body: {
          recoveryCode: setup.ok?.recoveryCode,
          newPassphrase: "new synthetic test passphrase",
        },
      }
    )
    expect(recovered.err).toBeFalsy()
    expect(
      (
        await fetchDittoAPI(`${path}/enable`, GraphEncryptionSchema, {
          method: "POST",
          body: { passphrase },
        })
      ).err
    ).toBeTruthy()
    expect(
      (
        await fetchDittoAPI(`${path}/enable`, GraphEncryptionSchema, {
          method: "POST",
          body: { passphrase: "new synthetic test passphrase" },
        })
      ).ok?.backfillState
    ).toBe("done")
    expect(network).not.toHaveBeenCalled()
  })
})
