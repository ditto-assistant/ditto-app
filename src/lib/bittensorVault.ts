import {
  type BittensorCryptoType,
  type BittensorIdentity,
  createBittensorChallenge,
} from "@/api/bittensorAuth"
import type {
  SetupWalletKeyringInput,
  WalletUnlockMode,
  WalletUnlockProof,
} from "@/api/secrets"
import {
  type BtcliShell,
  btcliShell,
  btcliSignCommand,
  desktopLocalWallet,
  DesktopWalletError,
  parsePastedSignature,
  PastedSignatureError,
  type PastedSignatureFlow,
} from "@/lib/bittensorSignIn"
import {
  connectWallets,
  connectWalletSource,
  sameWalletKey,
  signWithWallet,
  type WalletAccount,
} from "@/lib/bittensorWallet"

/**
 * Bittensor (TAO) wallet-backed vault setup & unlock helpers.
 *
 * Trust boundary (standard-tier encryption at rest, matching `setupVault` /
 * `POST /api/v5/secrets/keyring`):
 * - Ditto's memory encryption protects against database leaks rather than
 *   server compromise (the backend already holds `dek_wrapped_server` for
 *   unattended sync and semantic search). Just like a vault passphrase sent to
 *   `POST /api/v5/secrets/keyring`, an `ed25519_hkdf` signature is sent over
 *   TLS to `POST /api/v5/secrets/keyring/wallet`, verified and fed into
 *   HKDF-SHA256 ephemerally in memory, and never persisted to Postgres (only a
 *   one-way `wallet_kek_verifier` and AEAD `dek_wrapped_wallet` are stored).
 * - Your coldkey private key never leaves your wallet extension / OS keychain.
 *
 * Cryptographic safety rule:
 * - Ed25519 signRaw / localWallet.signChallenge is deterministic (RFC 8032),
 *   so after confirming determinism with two signatures the backend can derive
 *   an ephemeral KEK via HKDF-SHA256 (`ed25519_hkdf`) over a domain-separated,
 *   per-vault salt-bound derivation message.
 * - SR25519 (Schnorrkel — default for Crucible, Taostats, btcli coldkeys) uses
 *   randomized nonces in standard signRaw: signing the same message twice
 *   produces different bytes. We NEVER derive a KEK from an sr25519 signature;
 *   sr25519 coldkeys ALWAYS use single-use wallet-challenge envelope release
 *   (`wallet_challenge`).
 */
export function recommendedWalletEncryptionMode(
  cryptoType: BittensorCryptoType
): WalletUnlockMode {
  return cryptoType === "ed25519" ? "ed25519_hkdf" : "wallet_challenge"
}

export function normalizeWalletCryptoType(
  raw: string | undefined
): BittensorCryptoType | null {
  if (raw === "sr25519" || raw === "ed25519") return raw
  return null
}

/**
 * Matches a browser-wallet account against a linked sign-in identity (or bound
 * vault coldkey) by raw 32-byte public key AND exact signature scheme.
 */
export function findMatchingWalletAccount(
  accounts: WalletAccount[],
  target: { address: string; cryptoType: string }
): WalletAccount | undefined {
  return accounts.find(
    (account) =>
      account.cryptoType === target.cryptoType &&
      sameWalletKey(account.address, target.address)
  )
}

/**
 * Resolves a browser-wallet account matching `target`, connecting either a
 * chosen wallet extension or all installed extensions. Throws `wallet_mismatch`
 * when wallets connected successfully but none holds the linked coldkey.
 */
export async function connectMatchingBrowserWallet(
  target: { address: string; cryptoType: string },
  options: { source?: string } = {}
): Promise<WalletAccount> {
  const accounts = options.source
    ? await connectWalletSource(options.source)
    : await connectWallets()
  const match = findMatchingWalletAccount(accounts, target)
  if (!match) {
    throw Object.assign(
      new Error("connected wallet does not contain the linked coldkey"),
      { code: "wallet_mismatch" }
    )
  }
  return match
}

/**
 * Web/PWA: requests a `vault-setup` challenge for a linked coldkey and asks
 * the browser wallet extension (Crucible, Taostats, Talisman, SubWallet,
 * Polkadot.js, etc.) to sign it via `signRaw`.
 */
export async function signVaultSetupWithBrowserWallet(
  account: WalletAccount
): Promise<SetupWalletKeyringInput> {
  const challenge = await createBittensorChallenge({
    address: account.address,
    cryptoType: account.cryptoType,
    purpose: "vault-setup",
  })
  const signature = await signWithWallet(account, challenge.message)
  // Hard client-side guard matching the backend: never request ed25519_hkdf
  // for an sr25519 coldkey.
  const mode: WalletUnlockMode =
    account.cryptoType === "sr25519"
      ? "wallet_challenge"
      : (challenge.mode ?? recommendedWalletEncryptionMode(account.cryptoType))
  if (mode === "ed25519_hkdf") {
    // Prove determinism across two signatures before committing ed25519_hkdf
    // (ephemeral server-side HKDF over TLS, same standard-tier trust boundary
    // as passphrase submission to /api/v5/secrets/keyring). If the user
    // declines the second prompt or a browser extension hedges Ed25519, fall
    // back safely to wallet_challenge using the already-signed first proof.
    let second: string | null = null
    try {
      second = await signWithWallet(account, challenge.message)
    } catch {
      second = null
    }
    if (second !== signature) {
      return {
        challengeId: challenge.challengeId,
        signature,
        mode: "wallet_challenge",
      }
    }
    return {
      challengeId: challenge.challengeId,
      signature,
      confirmSignature: second,
      mode: "ed25519_hkdf",
    }
  }
  return {
    challengeId: challenge.challengeId,
    signature,
    mode,
  }
}

/**
 * Web/PWA: requests a single-use `vault-unlock` challenge and asks the browser
 * wallet extension to sign it via `signRaw`.
 */
export async function signVaultUnlockWithBrowserWallet(
  account: WalletAccount
): Promise<WalletUnlockProof> {
  const challenge = await createBittensorChallenge({
    address: account.address,
    cryptoType: account.cryptoType,
    purpose: "vault-unlock",
  })
  const signature = await signWithWallet(account, challenge.message)
  return {
    challengeId: challenge.challengeId,
    signature,
  }
}

/**
 * Returns the Ditto Desktop local OS-keychain Ed25519 address when it matches
 * the target coldkey, or null when not running on Desktop / not matching.
 */
export async function matchingDesktopLocalWalletAddress(
  target: Pick<BittensorIdentity, "address" | "cryptoType">
): Promise<string | null> {
  if (target.cryptoType !== "ed25519") return null
  const local = desktopLocalWallet()
  if (!local) return null
  try {
    const res = await local.address()
    if (!res.ok) return null
    return sameWalletKey(res.value, target.address) ? res.value : null
  } catch {
    return null
  }
}

/**
 * Ditto Desktop local Ed25519 key: signs the derivation message TWICE silently
 * to cryptographically verify determinism before committing `ed25519_hkdf`. If
 * a future signer ever hedges Ed25519 signatures, falls back safely to
 * `wallet_challenge` rather than risking lockout.
 */
export async function signVaultSetupWithDesktopLocalWallet(): Promise<SetupWalletKeyringInput> {
  const local = desktopLocalWallet()
  if (!local) throw new DesktopWalletError("absent")
  const address = await local.address()
  if (!address.ok) throw new DesktopWalletError(address.code)
  const challenge = await createBittensorChallenge({
    address: address.value,
    cryptoType: "ed25519",
    purpose: "vault-setup",
  })
  const first = await local.signChallenge(challenge.message)
  if (!first.ok) throw new DesktopWalletError(first.code)
  let secondValue: string | null = null
  try {
    const second = await local.signChallenge(challenge.message)
    if (second.ok) secondValue = second.value
  } catch {
    secondValue = null
  }
  if (secondValue !== first.value) {
    return {
      challengeId: challenge.challengeId,
      signature: first.value,
      mode: "wallet_challenge",
    }
  }
  return {
    challengeId: challenge.challengeId,
    signature: first.value,
    confirmSignature: secondValue,
    mode: "ed25519_hkdf",
  }
}

/** Ditto Desktop local Ed25519 key: signs a `vault-unlock` challenge. */
export async function signVaultUnlockWithDesktopLocalWallet(): Promise<WalletUnlockProof> {
  const local = desktopLocalWallet()
  if (!local) throw new DesktopWalletError("absent")
  const address = await local.address()
  if (!address.ok) throw new DesktopWalletError(address.code)
  const challenge = await createBittensorChallenge({
    address: address.value,
    cryptoType: "ed25519",
    purpose: "vault-unlock",
  })
  const signed = await local.signChallenge(challenge.message)
  if (!signed.ok) throw new DesktopWalletError(signed.code)
  return {
    challengeId: challenge.challengeId,
    signature: signed.value,
  }
}

export type BtcliVaultFlow = PastedSignatureFlow & {
  mode: WalletUnlockMode
}

/** Desktop / CLI fallback: generates a `btcli wallet sign` command for vault setup or unlock. */
export async function startBtcliVaultFlow(input: {
  address: string
  cryptoType: BittensorCryptoType
  purpose: "vault-setup" | "vault-unlock"
  shell?: BtcliShell
}): Promise<BtcliVaultFlow> {
  const challenge = await createBittensorChallenge({
    address: input.address.trim(),
    cryptoType: input.cryptoType,
    purpose: input.purpose,
  })
  const shell = input.shell ?? btcliShell()
  // btcli copy/paste collects a single signature, so vault setup always commits
  // wallet_challenge rather than ed25519_hkdf (which requires a two-signature
  // determinism proof on the backend).
  const mode: WalletUnlockMode =
    input.purpose === "vault-setup" || input.cryptoType === "sr25519"
      ? "wallet_challenge"
      : (challenge.mode ?? recommendedWalletEncryptionMode(input.cryptoType))
  return {
    ...challenge,
    shell,
    command: btcliSignCommand(challenge.message, shell),
    mode,
  }
}

export function parseBtcliVaultSignature(pasted: string): string {
  const signature = parsePastedSignature(pasted)
  if (!signature) throw new PastedSignatureError()
  return signature
}
