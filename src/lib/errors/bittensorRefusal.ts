import { msg, type TranslateFn } from "@/i18n"
import type { UserFacingError } from "./userFacingError"

type Verdict = Omit<
  UserFacingError,
  "code" | "status" | "referenceId" | "technical"
>

const verdict = (
  title: string,
  message: string,
  action?: Verdict["action"],
  retryable = false
): Verdict => ({ title, message, action, retryable, reportable: false })

/**
 * Sign in with Bittensor (DITTO-2803). Backend codes come from
 * pkg/api/v5/auth_bittensor.go; `bittensor_wallet_*` come from the browser
 * wallet (bittensorWallet.ts) and the two pasted/redeem codes from
 * bittensorSignIn.ts. Copy is fixed per code and never repeats the backend's
 * or the extension's text. Keys are always called coldkeys, never hotkeys.
 */
export function bittensorRefusal(
  code: string | undefined,
  t: TranslateFn
): Verdict | undefined {
  switch (code) {
    case "bittensor_wallet_no_extension":
      return verdict(
        t(msg("No wallet found")),
        t(
          msg(
            "Install a Bittensor-compatible wallet, such as Crucible, Taostats, Talisman, SubWallet or Polkadot.js. Add your coldkey, then try again."
          )
        ),
        "fix_input"
      )
    case "bittensor_wallet_no_accounts":
      return verdict(
        t(msg("No coldkey to choose")),
        t(
          msg(
            "Your wallet didn't share a coldkey with Ditto. Add or import your coldkey in the wallet and allow Ditto to see it."
          )
        ),
        "fix_input"
      )
    case "bittensor_wallet_rejected":
      return verdict(
        t(msg("Request declined in your wallet")),
        t(msg("Your wallet signed nothing. Try again when you're ready.")),
        "retry",
        true
      )
    case "bittensor_wallet_connect_failed":
      return verdict(
        t(msg("Couldn't connect to your wallet")),
        t(
          msg(
            "Your wallet didn't respond. Unlock it, pick another wallet, or reload this page, then try again."
          )
        ),
        "retry",
        true
      )
    case "bittensor_wallet_unsupported":
    case "bittensor_wallet_bad_signature":
      return verdict(
        t(msg("This wallet can't sign in to Ditto")),
        t(
          msg(
            "It can't sign a plain message. Try Taostats, Talisman, SubWallet or Polkadot.js."
          )
        ),
        "fix_input"
      )
    case "bittensor_signature_unreadable":
    case "bittensor_signature_malformed":
      return verdict(
        t(msg("That isn't a signature")),
        t(msg("Paste the signature btcli printed, then try again.")),
        "fix_input"
      )
    case "bittensor_signature_invalid":
      return verdict(
        t(msg("The signature doesn't match")),
        t(
          msg(
            "Sign the exact message with the coldkey whose address you entered, then try again."
          )
        ),
        "fix_input"
      )
    case "bittensor_hotkey_not_allowed":
      return verdict(
        t(msg("Use your coldkey")),
        t(
          msg(
            "Ditto signs in with a coldkey. Choose your coldkey and try again."
          )
        ),
        "fix_input"
      )
    case "bittensor_address_invalid":
      return verdict(
        t(msg("Check the coldkey address")),
        t(msg("Enter the address of your coldkey. It starts with 5.")),
        "fix_input"
      )
    case "bittensor_crypto_type_unsupported":
    case "bittensor_crypto_type_mismatch":
      return verdict(
        t(msg("This key can't be used")),
        t(
          msg(
            "Sign with the same coldkey you used before, from the same wallet."
          )
        ),
        "fix_input"
      )
    case "bittensor_challenge_expired":
    case "bittensor_redeem_invalid":
    case "bittensor_approval_timeout":
      return verdict(
        t(msg("This sign-in request expired")),
        t(msg("Requests last a few minutes. Start again.")),
        "retry",
        true
      )
    case "bittensor_rate_limited":
      return verdict(
        t(msg("Too many attempts")),
        t(msg("Wait a moment, then try again.")),
        "wait",
        true
      )
    case "bittensor_signup_rate_limited":
      return verdict(
        t(msg("Too many new accounts from this network")),
        t(
          msg("Try again later, or sign in with a coldkey you've used before.")
        ),
        "wait",
        true
      )
    case "bittensor_key_in_use":
      return verdict(
        t(msg("This coldkey belongs to another account")),
        t(
          msg(
            "It's already linked to a different Ditto account. Sign in with it there, or link another coldkey."
          )
        )
      )
    // The hotkey spent Gamma before, so it has an account of its own.
    case "bittensor_hotkey_private_chats":
      return verdict(
        t(msg("This hotkey's own account has private chats")),
        t(
          msg(
            "Ditto can't move those to your account yet, so the hotkey wasn't linked. Nothing was changed, and it keeps working as before."
          )
        )
      )
    case "bittensor_key_not_sign_in":
    case "bittensor_key_registered_other_use":
      return verdict(
        t(msg("This is a payment key")),
        t(
          msg(
            "It's on an account as a payment key, so it can't sign in. Use another coldkey."
          )
        ),
        "fix_input"
      )
    case "bittensor_last_sign_in_method":
      return verdict(
        t(msg("This is your only way to sign in")),
        t(
          msg(
            "Link another coldkey or a sign-in method before removing this one."
          )
        ),
        "update_settings"
      )
    case "bittensor_wallet_bound_to_vault":
      return verdict(
        t(msg("This coldkey protects your encrypted vault")),
        t(
          msg(
            "Set a vault passphrase with your recovery kit before removing this coldkey."
          )
        ),
        "update_settings"
      )
    case "bittensor_wallet_not_linked":
      return verdict(
        t(msg("Coldkey isn't linked")),
        t(
          msg(
            "Link this coldkey to your Ditto account before using it for encryption."
          )
        ),
        "update_settings"
      )
    case "wallet_mismatch":
      return verdict(
        t(msg("Wrong coldkey")),
        t(
          msg(
            "That coldkey doesn't match the wallet protecting your encrypted vault."
          )
        ),
        "fix_input"
      )
    case "wallet_sr25519_not_deterministic":
      return verdict(
        t(msg("Use wallet-challenge unlock for SR25519")),
        t(
          msg(
            "SR25519 signatures use randomized nonces and can't derive an encryption key directly."
          )
        ),
        "fix_input"
      )
    case "wallet_non_deterministic_signature":
      return verdict(
        t(msg("Wallet signature changed")),
        t(
          msg(
            "Your wallet produced a different signature for the same derivation message. Use your recovery kit to recover access."
          )
        )
      )
    case "bittensor_link_account_mismatch":
      return verdict(
        t(msg("You switched accounts")),
        t(
          msg(
            "Sign in to the account you were linking the coldkey to, then try again."
          )
        ),
        "sign_in"
      )
    case "bittensor_identity_not_found":
      return verdict(
        t(msg("That coldkey is no longer linked")),
        t(msg("Refresh the list to see your current wallet keys."))
      )
    // Pay with TAO (chainGamma/chainCodec.ts, txWait.ts).
    // The app refused the chain endpoint it was given (not an allowlisted
    // Opentensor host, or not Finney). Trying again meets the same refusal,
    // so this is not retryable: the fix is on Ditto's side.
    case "chain_gamma_rpc_untrusted":
    case "chain_gamma_wrong_chain":
      return {
        ...verdict(
          t(msg("Paying with TAO is unavailable")),
          t(
            msg(
              "Nothing was charged. Ditto couldn't connect to the right network. Send feedback so we can fix it."
            )
          )
        ),
        reportable: true,
      }
    case "chain_gamma_unavailable":
    case "chain_gamma_chain_unavailable":
      return verdict(
        t(msg("Paying with TAO is unavailable right now")),
        t(msg("Nothing was charged. Try again in a few minutes.")),
        "retry",
        true
      )
    case "chain_gamma_mint_unavailable":
      return verdict(
        t(msg("Paying with TAO isn't available for this amount right now")),
        t(msg("Nothing was charged. Try another amount, or try later.")),
        "fix_input"
      )
    case "chain_gamma_quote_failed":
      return verdict(
        t(msg("Couldn't get a price")),
        t(msg("Nothing was charged. Check the amount and try again.")),
        "retry",
        true
      )
    case "chain_gamma_insufficient_balance":
      return verdict(
        t(msg("Insufficient TAO")),
        t(
          msg(
            "Choose another wallet or lower the amount to leave enough TAO for the network fee."
          )
        ),
        "fix_input"
      )
    case "chain_gamma_tx_failed":
    case "chain_gamma_tx_dropped":
      return verdict(
        t(msg("The payment didn't go through")),
        t(
          msg(
            "The network rejected the transaction. Check your wallet before trying again."
          )
        ),
        "retry",
        true
      )
    case "chain_gamma_no_deposit":
      return verdict(
        t(msg("Nothing left to finish")),
        t(msg("This payment key has nothing to spend. Refresh to check."))
      )
    case "chain_gamma_spend_too_small":
      return verdict(
        t(msg("Too little to finish here")),
        t(
          msg(
            "Ditto takes at least $0.10 at a time. Pay a little more to add to it."
          )
        )
      )
    case "chain_gamma_key_missing":
      return verdict(
        t(msg("This payment key isn't in this browser")),
        t(msg("Finish from the browser or btcli wallet that made the payment."))
      )
    case "chain_gamma_stake_too_low":
      return verdict(
        t(msg("Not that much $DITTO there")),
        t(
          msg(
            "Nothing was used. That validator holds less of your $DITTO than this amount. Lower it or use Max."
          )
        ),
        "fix_input"
      )
    case "chain_gamma_stake_origin_invalid":
      return verdict(
        t(msg("Pick where your $DITTO is staked")),
        t(
          msg(
            "Nothing was used. Choose one of your validators, not a payment key."
          )
        ),
        "fix_input"
      )
    case "chain_gamma_nothing_pending":
      return verdict(
        t(msg("Nothing to finish")),
        t(msg("No payment is waiting to be added. Refresh to check."))
      )
    case "chain_gamma_deposit_unreadable":
      // The mint is final: the TAO is spent. Never say "nothing was charged".
      return verdict(
        t(msg("Your payment went through")),
        t(
          msg(
            "Ditto couldn't read it yet to add your credit. Use Finish here in a few minutes."
          )
        )
      )
    case "chain_gamma_wallet_timeout":
      return verdict(
        t(msg("Your wallet didn't answer")),
        t(msg("Nothing was sent. Try again when you're ready.")),
        "retry",
        true
      )
    case "chain_gamma_tx_pending":
      // Submitted but not final in time. It may still land, so offering a
      // retry would invite a second payment.
      return verdict(
        t(msg("Your payment may still go through")),
        t(
          msg(
            "It was sent but isn't confirmed yet. Don't pay again: check back in a few minutes and use Finish if it's waiting."
          )
        )
      )
    // Lock to subscribe (lib/alphaLock.ts).
    case "alpha_lock_unavailable":
    case "alpha_lock_chain_unavailable":
      return verdict(
        t(msg("Couldn't reach the Bittensor network")),
        t(
          msg(
            "Any alpha you locked is safe in your wallet. Try again in a few minutes."
          )
        ),
        "retry",
        true
      )
    case "alpha_lock_rate_limited":
      return verdict(
        t(msg("Too many checks")),
        t(msg("Wait a moment, then check your lock again.")),
        "wait",
        true
      )
    case "alpha_lock_failed":
      return verdict(
        t(msg("Couldn't check your lock")),
        t(
          msg(
            "Any alpha you locked is safe in your wallet, and Ditto checks again on its own every 15 minutes."
          )
        ),
        "retry",
        true
      )
    case "alpha_lock_other_hotkey":
      return verdict(
        t(msg("This wallet has a lock with someone else")),
        t(
          msg(
            "Nothing was locked. A wallet can hold one lock on the subnet at a time. Use another wallet, or move that lock to Ditto first."
          )
        )
      )
    case "alpha_lock_not_enough_stake":
      return verdict(
        t(msg("Not enough staked alpha")),
        t(
          msg(
            "Nothing was locked. This wallet stakes less SN118 alpha than that amount. Lower it, or stake more first."
          )
        ),
        "fix_input"
      )
    case "alpha_lock_no_fee":
      return verdict(
        t(msg("Not enough TAO for the network fee")),
        t(
          msg(
            "Nothing was locked. Add a little TAO to this wallet, then try again."
          )
        )
      )
    case "alpha_lock_wallet_not_here":
      return verdict(
        t(msg("That wallet isn't in this browser")),
        t(
          msg(
            "Nothing was locked. Open the wallet extension that holds your linked coldkey, or use btcli."
          )
        )
      )
    case "alpha_lock_wallet_timeout":
      return verdict(
        t(msg("Your wallet didn't answer")),
        t(msg("Nothing was sent. Try again when you're ready.")),
        "retry",
        true
      )
    case "alpha_lock_tx_failed":
      return verdict(
        t(msg("The lock didn't go through")),
        t(
          msg(
            "The network refused it, so nothing was locked. Check that the wallet has a little TAO for the network fee."
          )
        ),
        "retry",
        true
      )
    case "alpha_lock_tx_pending":
      // It may still land: a second attempt would lock twice as much.
      return verdict(
        t(msg("Your lock may still go through")),
        t(
          msg(
            "It was sent but isn't confirmed yet. Don't lock again: wait a few minutes, then use Check my lock."
          )
        )
      )
    // Desktop instant start (DITTO-3077): the key on this computer.
    case "bittensor_device_wallet_unavailable":
      return verdict(
        t(msg("Instant start isn't available on this computer")),
        t(
          msg(
            "Ditto can't keep a wallet key safely here. Sign in or create an account instead."
          )
        )
      )
    case "bittensor_device_wallet_failed":
      return verdict(
        t(msg("Couldn't use this computer's wallet")),
        t(msg("Try again, or sign in or create an account instead.")),
        "retry",
        true
      )
    case "bittensor_unavailable":
      return verdict(
        t(msg("Wallet sign-in is unavailable right now")),
        t(msg("Try again in a few minutes, or use another sign-in method.")),
        "retry",
        true
      )
    // Ditto Mac Compute (/api/v5/mac-compute/*).
    case "mac_compute_unavailable":
      return verdict(
        t(msg("Mac Compute is unavailable right now")),
        t(msg("Try syncing again in a few minutes.")),
        "retry",
        true
      )
    case "mac_compute_rate_limited":
      return verdict(
        t(msg("Too many sync requests")),
        t(msg("Wait a moment, then sync Mac Compute again.")),
        "wait",
        true
      )
    case "mac_compute_consent_required":
      return verdict(
        t(msg("Mac Compute consent is required")),
        t(
          msg(
            "Confirm all four Mac Compute risk acknowledgments before enrolling this Mac."
          )
        ),
        "fix_input"
      )
    case "mac_compute_challenge_invalid":
      return verdict(
        t(msg("Attestation challenge expired")),
        t(
          msg(
            "That verification challenge expired or was already used. Re-attest to sync with a fresh challenge."
          )
        ),
        "retry",
        true
      )
    case "mac_compute_attestation_failed":
      return verdict(
        t(msg("Hardware attestation verification failed")),
        t(
          msg(
            "Ditto couldn't verify this Mac's Secure Enclave signature. Make sure the signed mac-runner sidecar is running and try re-attesting."
          )
        ),
        "retry",
        true
      )
    case "mac_compute_node_conflict":
      return verdict(
        t(msg("This Mac is linked to another account")),
        t(
          msg(
            "Revoke Mac Compute from the other Ditto account before enrolling this computer here."
          )
        )
      )
    case "mac_compute_node_not_found":
      return verdict(
        t(msg("This Mac isn't enrolled yet")),
        t(msg("Re-attest and sync to register this Mac with Ditto.")),
        "retry",
        true
      )
    case "mac_compute_node_revoked":
      return verdict(
        t(msg("This Mac Compute node was revoked")),
        t(msg("Re-attest and sync to enroll this Mac again.")),
        "update_settings"
      )
    case "mac_compute_invalid_input":
      return verdict(
        t(msg("Invalid Mac Compute settings")),
        t(msg("Check your VM slot settings and try syncing again.")),
        "fix_input"
      )
    case "mac_compute_failed":
      return {
        ...verdict(
          t(msg("Couldn't sync Ditto Mac Compute")),
          t(msg("Try syncing again in a moment.")),
          "retry",
          true
        ),
        reportable: true,
      }
    default:
      return undefined
  }
}
