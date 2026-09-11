import { z } from "zod"
import { fetchDittoAPI } from "@/lib/fetchDittoAPI"
import { Result } from "@/types/common"

/**
 * Client for the per-user secrets vault (backend
 * docs/roadmap/2026-08-per-user-secrets.md).
 *
 * THIS IS A SUBSET of `v2`'s src/api/secrets.ts — only what vault SETUP needs,
 * because memory encryption cannot be enrolled without a vault and `main` had
 * no way to create one. Names, shapes and paths match `v2` exactly so the two
 * converge without conflict; grow this file by copying from `v2`, not by
 * writing new variants.
 *
 * The rule that shapes the module, from the backend's design: anything that
 * reads or writes ciphertext takes the passphrase in the request body. There is
 * no ambient unlocked state on the HTTP surface, so a stolen session token alone
 * cannot plant or read a credential. The passphrase is passed per-call and
 * never persisted client-side.
 */

// --- Keyring ----------------------------------------------------------------

export const KeyringSchema = z.object({
  configured: z.boolean(),
  /** False when the vault is sealed: no server wrapping, so no 3am workflow. */
  unattendedAvailable: z.boolean(),
  rotatedAt: z.string().optional().nullable(),
  envTag: z.string().optional(),
})
export type Keyring = z.infer<typeof KeyringSchema>

export const SetupKeyringResponseSchema = z.object({
  recoveryCode: z.string(),
  keyring: KeyringSchema,
})
export type SetupKeyringResponse = z.infer<typeof SetupKeyringResponseSchema>

export function getKeyring(): Promise<Result<Keyring>> {
  return fetchDittoAPI("/api/v5/secrets/keyring", KeyringSchema)
}

/**
 * First-time vault setup. The returned recovery code is shown EXACTLY once and
 * is unrecoverable after the response is discarded, so the caller must put it
 * in front of the user before navigating away.
 */
export function setupKeyring(
  passphrase: string
): Promise<Result<SetupKeyringResponse>> {
  return fetchDittoAPI("/api/v5/secrets/keyring", SetupKeyringResponseSchema, {
    method: "POST",
    body: { passphrase },
  })
}
