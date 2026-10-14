import { describe, expect, it } from "vitest"
import {
  ENCRYPTION_POLL_MS,
  encryptionPollInterval,
  type GraphEncryption,
  GraphEncryptionSchema,
} from "./memoryEncryption"

/** Exactly the keys the backend contract names (backend #2601). */
const contractBody = {
  kgId: "app_1_u1",
  enrolled: false,
  tier: "standard",
  subjectTextMode: "plaintext",
  embeddingMode: "plaintext",
  backfillState: "",
  backfillError: "",
  exhaustiveRescoreCap: 10000,
  memoryCount: 1240,
  unencryptedMemories: 0,
  vaultConfigured: false,
  canEnrol: false,
  enrolBlockedReason: "vault_not_configured",
  canManage: false,
  sealedTierAvailable: false,
  lexicalSearchDisabled: false,
  notYetProtected: [],
  sealedTierConsequences: null,
}

const REQUIRED = [
  "kgId",
  "enrolled",
  "tier",
  "subjectTextMode",
  "embeddingMode",
  "backfillState",
  "backfillError",
  "exhaustiveRescoreCap",
  "memoryCount",
  "unencryptedMemories",
  "vaultConfigured",
  "canEnrol",
  "enrolBlockedReason",
  "canManage",
  "sealedTierAvailable",
  "lexicalSearchDisabled",
] as const

describe("GraphEncryptionSchema", () => {
  it("accepts the contract's shape", () => {
    expect(GraphEncryptionSchema.safeParse(contractBody).success).toBe(true)
  })

  // The failure the old all-optional schema had: `{}` parsed as "not
  // encrypted" and rendered a live enrol button.
  it("rejects an empty body instead of reading it as not encrypted", () => {
    expect(GraphEncryptionSchema.safeParse({}).success).toBe(false)
  })

  it.each(REQUIRED)("requires %s", (key) => {
    const { [key]: _dropped, ...rest } = contractBody
    expect(GraphEncryptionSchema.safeParse(rest).success).toBe(false)
  })

  // The backend serialises kgId; the old schema read kgID and a mock that
  // mirrored the frontend hid the drift.
  it("rejects the kgID spelling", () => {
    const { kgId, ...rest } = contractBody
    expect(
      GraphEncryptionSchema.safeParse({ ...rest, kgID: kgId }).success
    ).toBe(false)
  })

  it.each([
    ["tier", "vaulted"],
    ["subjectTextMode", "hashed"],
    ["embeddingMode", "quantized"],
    ["backfillState", "paused"],
  ])("rejects an unknown %s rather than guessing", (key, value) => {
    expect(
      GraphEncryptionSchema.safeParse({ ...contractBody, [key]: value }).success
    ).toBe(false)
  })

  it("accepts the operator un-enrol state", () => {
    expect(
      GraphEncryptionSchema.safeParse({
        ...contractBody,
        enrolled: true,
        backfillState: "decrypting",
      }).success
    ).toBe(true)
  })

  // A cap of 0 would render "above 0 memories" and disable every graph.
  it("refuses a zero embedding cap", () => {
    expect(
      GraphEncryptionSchema.safeParse({
        ...contractBody,
        exhaustiveRescoreCap: 0,
      }).success
    ).toBe(false)
  })
})

describe("encryptionPollInterval", () => {
  const state = (backfillState: GraphEncryption["backfillState"]) =>
    GraphEncryptionSchema.parse({ ...contractBody, backfillState })

  it.each(["pending", "running", "decrypting"] as const)(
    "polls while %s",
    (s) => {
      expect(encryptionPollInterval(state(s))).toBe(ENCRYPTION_POLL_MS)
    }
  )

  it.each(["", "done", "failed"] as const)("stops polling at %j", (s) => {
    expect(encryptionPollInterval(state(s))).toBe(false)
  })

  it("does not poll before there is any data", () => {
    expect(encryptionPollInterval(undefined)).toBe(false)
  })
})
