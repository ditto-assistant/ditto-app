import { msg, type TranslateFn } from "@/i18n"
import { toUserFacingError } from "@/lib/errors"
import { SovereignCryptoError } from "@/lib/sovereign/crypto"
import { SyncError } from "@/lib/sovereign/dse1"
import { ShamirError } from "@/lib/sovereign/shamir"
import { VaultError } from "@/lib/sovereign/vault"
import { PasskeyPrfError } from "@/lib/webauthn"
import { DittoBackendError } from "@/types/errors"

/**
 * Copy for a Sovereign Memory failure, chosen from the engine's machine code.
 * Relay (HTTP) failures go through the shared `toUserFacingError` contract.
 * Raw `error.message` is never shown.
 */
export function sovereignErrorMessage(
  error: unknown,
  t: TranslateFn,
  operation: string
): string {
  if (error instanceof SovereignCryptoError) {
    switch (error.code) {
      case "unwrap_failed":
        return t(
          msg(
            "That code doesn't open this vault. Check the recovery code and try again."
          )
        )
      case "invalid_recovery_code":
        return t(
          msg(
            "That isn't a Ditto recovery code. It starts with ditto_rec_ and has 64 more characters."
          )
        )
      case "passphrase_too_short":
        return t(msg("Use at least 12 characters for your passphrase."))
      case "prf_unavailable":
        return t(
          msg(
            "This passkey can't unlock a vault. Add a passphrase to continue."
          )
        )
      default:
        return t(
          msg(
            "This browser can't run the encryption your vault needs. Try Ditto Desktop or a current browser."
          )
        )
    }
  }
  if (error instanceof PasskeyPrfError) {
    if (error.code === "already_added")
      return t(
        msg(
          "That password manager or security key already has a passkey for this vault. Choose another one."
        )
      )
    return error.code === "cancelled"
      ? t(
          msg("The passkey request was cancelled. Try again when you're ready.")
        )
      : t(
          msg(
            "This passkey can't unlock a vault. Add a passphrase to continue."
          )
        )
  }
  if (error instanceof SyncError) {
    if (error.code === "ERR_SYNC_CHAIN_GAP")
      return t(
        msg(
          "Restore stopped because some synced memories are missing. Nothing was changed. Try again later."
        )
      )
    return t(
      msg(
        "Restore stopped because the device list or a synced memory failed its signature check. Your keys stayed on this device."
      )
    )
  }
  if (error instanceof VaultError) {
    switch (error.code) {
      case "already_enrolled_here":
        return t(
          msg(
            "This device is already in your vault. Unlock it in Memories → About you."
          )
        )
      case "earlier_setup_here":
        return t(
          msg(
            "An earlier setup on this device didn't finish. Set up your vault in another browser or on another device, then add this one with your recovery PDF."
          )
        )
      case "no_tab_lock":
        return t(
          msg(
            "This browser is too old to set up your vault safely. Update it, or use the Ditto app."
          )
        )
      case "no_matching_factor":
        return t(
          msg(
            "This vault does not have a matching unlock method. Try your recovery PDF."
          )
        )
      case "keybag_mismatch":
        return t(
          msg(
            "Restore stopped because the vault on Ditto doesn't match this recovery code."
          )
        )
      case "cannot_revoke_self":
        return t(msg("You can't remove the device you're using right now."))
      case "device_revoked":
        return t(
          msg(
            "This device was removed from your vault. Restore it with your recovery PDF to use it again."
          )
        )
      case "not_enrolled_here":
        return t(
          msg(
            "This device isn't in your vault yet. Restore it with your recovery PDF first."
          )
        )
      case "rotation_incomplete":
        return t(
          msg(
            "The device was removed, but some keys weren't rotated yet. Choose Revoke again to finish."
          )
        )
      case "quorum_reseal_unavailable":
        return t(
          msg(
            "Your 24/7 enclave access can't move to new keys right now, so nothing was changed. Try again later."
          )
        )
      case "bad_connect_code":
        return t(
          msg(
            "That isn't a complete connect code. Copy all of it, from dac1_ to the end."
          )
        )
      case "unknown_space":
        return t(
          msg(
            "This device doesn't have this space's keys yet. Open Ditto on the device where you made the space, then try again."
          )
        )
      case "receipt_mismatch":
        return t(
          msg(
            "Ditto's setup confirmation didn't match what this device sent. Send feedback before relying on this vault."
          )
        )
      default:
        return t(msg("Couldn't update your vault. Try again."))
    }
  }
  if (error instanceof ShamirError) {
    return error.code === "untrusted_measure"
      ? t(
          msg(
            "The enclave build doesn't match the one this app trusts, so 24/7 access stayed off."
          )
        )
      : t(
          msg(
            "Not enough enclave brokers are reachable right now, so 24/7 access stayed off."
          )
        )
  }
  if (error instanceof DittoBackendError) {
    switch (error.payload.code) {
      case "sovereign_device_inactive":
        return t(
          msg(
            "This device was removed from your vault. Restore it with your recovery PDF to use it again."
          )
        )
      case "sovereign_recent_sign_in_required":
        return t(
          msg(
            "To protect your account, setting up your vault needs a fresh sign-in. Sign out, sign in again, then set it up within ten minutes. Nothing was changed."
          )
        )
      case "sovereign_account_leaving":
        return t(
          msg(
            "This account is being deleted or merged into another one, so a vault here would be deleted with it. Nothing was changed."
          )
        )
      case "sovereign_device_proof_required":
        return t(
          msg(
            "Only a trusted device can switch to private recall. Check that this device's clock is right, then try again. Your copy is safe."
          )
        )
      case "sovereign_legacy_wallet_challenge":
        return t(
          msg(
            "Your secrets vault unlocks with a wallet sign-in that Ditto's servers can open. Change how it unlocks, then set up your vault."
          )
        )
      case "sovereign_encrypted_content":
        return t(
          msg(
            "Your account uses Ditto's earlier encryption, which a vault can't move yet. Nothing was changed."
          )
        )
      case "sovereign_not_enrolled":
        return t(msg("Set up keys for sovereign spaces first."))
      case "sovereign_mpc_unavailable":
      case "sovereign_mpc_quorum_unavailable":
        return t(
          msg(
            "Not enough enclave brokers are reachable right now, so 24/7 access stayed off."
          )
        )
    }
  }
  return toUserFacingError(error, t, { operation }).message
}
