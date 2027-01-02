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
 * Accounts on a profile (DITTO-5341). `profile_account_*` codes come from the
 * backend (pkg/services/profileidentity), the others from profileWallets.ts.
 */
export function profileAccountRefusal(
  code: string | undefined,
  t: TranslateFn
): Verdict | undefined {
  switch (code) {
    case "profile_account_address_invalid":
      return verdict(
        t(msg("Check the address")),
        t(
          msg(
            "It isn't a valid address for this network. Look for a missing or wrong character."
          )
        ),
        "fix_input"
      )
    case "profile_account_github_invalid":
      return verdict(
        t(msg("Check the GitHub username")),
        t(msg("Enter only the username, such as octocat.")),
        "fix_input"
      )
    case "profile_account_network_invalid":
      return verdict(
        t(msg("Name the network")),
        t(msg("Use up to 40 characters.")),
        "fix_input"
      )
    case "profile_account_duplicate":
      return verdict(
        t(msg("Already on your profile")),
        t(msg("Change or remove the entry you have.")),
        "fix_input"
      )
    case "profile_account_limit":
      return verdict(
        t(msg("Your profile is full")),
        t(msg("Remove an account before you add another.")),
        "fix_input"
      )
    case "profile_account_not_found":
      return verdict(
        t(msg("No longer on your profile")),
        t(msg("This account was removed. Refresh to see what is there now."))
      )
    case "profile_account_not_verifiable":
      return verdict(
        t(msg("Can't be verified yet")),
        t(msg("Ditto can't check signatures for this kind of address yet."))
      )
    case "profile_account_challenge_gone":
      return verdict(
        t(msg("This message no longer works")),
        t(
          msg(
            "Each message works once, for one hour. Get a new one and sign it."
          )
        ),
        "retry",
        true
      )
    case "profile_account_signature_invalid":
      return verdict(
        t(msg("The signature doesn't match")),
        t(
          msg(
            "Sign the exact message shown here with the key of this address, then paste the new signature."
          )
        ),
        "fix_input"
      )
    case "profile_account_is_hotkey":
      return verdict(
        t(msg("This key is a hotkey")),
        t(msg("Remove this entry and add the key as a Bittensor hotkey.")),
        "fix_input"
      )
    case "profile_account_chain_unavailable":
      return verdict(
        t(msg("Couldn't reach the Bittensor network")),
        t(
          msg(
            "Your signature is fine. Try again in a few minutes with the same one."
          )
        ),
        "retry",
        true
      )
    case "profile_account_github_sign_in_required":
      return verdict(
        t(msg("Sign in with GitHub first")),
        t(msg("Ditto reads your username from GitHub after you sign in.")),
        "retry",
        true
      )
    case "profile_account_github_unavailable":
      return verdict(
        t(msg("Couldn't check your GitHub account")),
        t(msg("Try again in a moment.")),
        "retry",
        true
      )
    case "profile_account_rate_limited":
      return verdict(
        t(msg("Too many changes")),
        t(msg("Wait a moment, then try again.")),
        "wait",
        true
      )
    case "profile_wallet_missing":
      return verdict(
        t(msg("No wallet found")),
        t(
          msg(
            "This browser has no wallet for this address. Sign the message elsewhere and paste the signature."
          )
        ),
        "fix_input"
      )
    case "profile_wallet_other_address":
      return verdict(
        t(msg("Your wallet has another address open")),
        t(
          msg(
            "Switch to the account of this address in your wallet, then try again."
          )
        ),
        "retry",
        true
      )
    case "profile_wallet_declined":
      return verdict(
        t(msg("Request declined in your wallet")),
        t(msg("Your wallet signed nothing. Try again when you're ready.")),
        "retry",
        true
      )
    case "profile_signature_unreadable":
      return verdict(
        t(msg("That isn't a signature")),
        t(msg("Paste the signature your wallet or btcli gave you.")),
        "fix_input"
      )
    case "profile_secret_pasted":
      return verdict(
        t(msg("That looks like a secret key")),
        t(
          msg(
            "Nothing was sent. Ditto never needs your seed phrase or private key. Paste only the signature."
          )
        ),
        "fix_input"
      )
    default:
      return undefined
  }
}
