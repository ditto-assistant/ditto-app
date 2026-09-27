import { describe, expect, it } from "vitest"
import fixture from "./__fixtures__/secrets-contract.json"
import {
  AccessLogEntrySchema,
  BrowserLoginSchema,
  GrantSchema,
  KeyringSchema,
  RecoveryKitResponseSchema,
  SecretMetadataSchema,
  SecretsVocabularySchema,
  SetupKeyringResponseSchema,
  StatusSchema,
} from "./secrets"
import { z } from "zod"

/**
 * Validates every schema in this module against JSON captured from the REAL
 * backend handlers (pkg/api/v5/secrets_contract_fixture_test.go).
 *
 * This is the only test here that can fail for a reason the other suites
 * cannot see. Go compiles, TypeScript compiles, both unit suites pass, and the
 * feature is still broken in a browser because a field is `valueHint` on one
 * side and `value_hint` on the other, or a timestamp the client declared
 * required comes back null. Nothing but a real response body settles that.
 *
 * Regenerate with:
 *   DITTO_CONTRACT_FIXTURE_OUT=<this path> \
 *     go test -run TestGenerateSecretsContractFixture ./pkg/api/v5/
 */

const f = fixture as Record<string, unknown>

/** Parses strictly, and reports the offending path rather than a wall of Zod. */
function expectValid<T extends z.ZodType>(schema: T, key: string) {
  const result = schema.safeParse(f[key])
  if (!result.success) {
    const issues = result.error.issues
      .map((i) => `  ${i.path.join(".") || "(root)"}: ${i.message}`)
      .join("\n")
    throw new Error(`${key} does not match its schema:\n${issues}`)
  }
  return result.data
}

describe("secrets API contract", () => {
  it("captured every endpoint the settings tab calls", () => {
    // A silently shrinking fixture would make the rest of this file pass while
    // covering nothing.
    expect(Object.keys(f).sort()).toEqual([
      "access_log",
      "browser_login_put",
      "browser_logins_list",
      "grants_list",
      "keyring_absent",
      "keyring_present",
      "keyring_recovery_kit",
      "keyring_rotate",
      "keyring_setup",
      "secret_patch",
      "secret_put",
      "secret_put_sealed",
      "secrets_list",
      "unlock",
      "vocabulary",
    ])
  })

  it("matches the vocabulary the picker is built from", () => {
    const vocab = expectValid(SecretsVocabularySchema, "vocabulary")
    // The form renders a control per surface; an empty list would silently
    // produce a picker with nothing in it.
    expect(vocab.surfaces.length).toBeGreaterThan(0)
    expect(vocab.tiers).toContain("sealed")
    expect(vocab.accessModes).toContain("always")
  })

  it("matches the replacement recovery kit", () => {
    const kit = expectValid(RecoveryKitResponseSchema, "keyring_recovery_kit")
    const setup = expectValid(SetupKeyringResponseSchema, "keyring_setup")
    expect(kit.recoveryCode).toMatch(/^ditto_rec_[0-9a-f]{64}$/)
    expect(kit.recoveryCode).not.toBe(setup.recoveryCode)
    expect(Number.isNaN(Date.parse(kit.issuedAt))).toBe(false)
  })

  // The change/recover routes answer a bare status. Parsing them as a keyring
  // turned every successful passphrase reset into a reported failure.
  it("parses the passphrase change as a status, not a keyring", () => {
    expect(expectValid(StatusSchema, "keyring_rotate").status).toBe("rotated")
    expect(KeyringSchema.safeParse(f.keyring_rotate).success).toBe(false)
  })

  it("matches the keyring in both its states", () => {
    const absent = expectValid(KeyringSchema, "keyring_absent")
    const present = expectValid(KeyringSchema, "keyring_present")
    // The tab branches on exactly this field to choose setup vs the list.
    expect(absent.configured).toBe(false)
    expect(present.configured).toBe(true)
  })

  it("matches the one-time setup response, including the recovery code", () => {
    const setup = expectValid(SetupKeyringResponseSchema, "keyring_setup")
    expect(setup.recoveryCode).toMatch(/^ditto_rec_/)
    expect(setup.keyring.configured).toBe(true)
  })

  it("matches secret metadata and never carries a value", () => {
    const secret = expectValid(SecretMetadataSchema, "secret_put")
    expect(secret.valueHint).toBeTruthy()
    // The whole design rests on this: no projection of the plaintext may reach
    // a client. A hint that contained the value would be a silent breach.
    const raw = JSON.stringify(f["secret_put"])
    expect(raw).not.toContain("sk_live_abcdef1234567890")
  })

  it("keeps lastUsedAt absent rather than sending a zero timestamp", () => {
    // A never-used secret must be distinguishable from one used at the epoch;
    // the list renders "never used" off exactly this.
    const secret = expectValid(SecretMetadataSchema, "secret_put")
    expect(secret.lastUsedAt ?? null).toBeNull()
  })

  it("matches a sealed secret", () => {
    const sealed = expectValid(SecretMetadataSchema, "secret_put_sealed")
    expect(sealed.tier).toBe("sealed")
  })

  it("matches a tightening policy edit", () => {
    const patched = expectValid(SecretMetadataSchema, "secret_patch")
    expect(patched.allowedSurfaces).toEqual(["chat"])
  })

  it("matches the secrets list", () => {
    const list = expectValid(
      z.object({ secrets: z.array(SecretMetadataSchema) }),
      "secrets_list"
    )
    expect(list.secrets.length).toBeGreaterThanOrEqual(3)
    // Browser logins arrive through this same list, discriminated by kind.
    // The list component relies on that to keep them in their own section.
    expect(list.secrets.some((s) => s.kind === "browser_login")).toBe(true)
    expect(list.secrets.some((s) => s.kind === "opaque")).toBe(true)
  })

  it("matches a browser login descriptor and never carries the credential", () => {
    const login = expectValid(BrowserLoginSchema, "browser_login_put")
    expect(login.hasTotp).toBe(true)
    expect(login.usernameHint).toBeTruthy()
    const raw = JSON.stringify(f["browser_login_put"])
    expect(raw).not.toContain("hunter-sentinel-42")
    expect(raw).not.toContain("GEZDGNBVGY3TQOJQ")
    // The redacted hint keeps the domain so two accounts on one site are
    // distinguishable, but drops the local part.
    expect(raw).not.toContain("alice@corp.example")
  })

  it("matches the browser logins list", () => {
    expectValid(
      z.object({ logins: z.array(BrowserLoginSchema) }),
      "browser_logins_list"
    )
  })

  it("matches a grant and never carries key material", () => {
    const grant = expectValid(GrantSchema, "unlock")
    expect(grant.names).toContain("STRIPE_API_KEY")
    expect(grant.sessionKind).toBe("chat_thread")
    // Both timestamps drive the expiry countdown; an unparseable one would
    // render as an empty string next to a live unlock.
    expect(Number.isNaN(Date.parse(grant.expiresAt))).toBe(false)
    expect(Number.isNaN(Date.parse(grant.grantedAt))).toBe(false)
    const raw = JSON.stringify(f["unlock"])
    expect(raw).not.toContain("dekWrapped")
  })

  it("matches the live grants list", () => {
    const grants = expectValid(
      z.object({ grants: z.array(GrantSchema) }),
      "grants_list"
    )
    expect(grants.grants.length).toBeGreaterThan(0)
  })

  it("matches the access log and records the outcomes the UI colours", () => {
    const log = expectValid(
      z.object({ entries: z.array(AccessLogEntrySchema) }),
      "access_log"
    )
    expect(log.entries.length).toBeGreaterThan(0)
    // Every outcome the log renders must be one secretsFormat knows, or the
    // badge falls back to a raw enum string in front of the user.
    const known = new Set([
      "granted",
      "denied_no_grant",
      "denied_host",
      "denied_surface",
      "denied_sealed",
      "denied_not_found",
      "failed_unlock",
      "failed_recovery",
      "passphrase_recovered",
      "recovery_kit_reissued",
    ])
    for (const entry of log.entries) {
      expect(known.has(entry.outcome)).toBe(true)
    }
  })
})
