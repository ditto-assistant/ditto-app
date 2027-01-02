import type { ProfileIdentity } from "@/api/profileIdentities"
import { btcliSignCommand, parsePastedSignature } from "@/lib/bittensorSignIn"
import {
  connectWallets,
  listInjectedWallets,
  sameWalletKey,
  signWithWallet,
  utf8ToHex,
} from "@/lib/bittensorWallet"

/**
 * Signing the message that proves an address on a profile (DITTO-5341), in a
 * browser wallet or somewhere else with the signature pasted back. Nothing
 * here asks for a private key, and a pasted one is not sent.
 */

export type ProfileWalletErrorCode =
  | "profile_wallet_missing"
  | "profile_wallet_other_address"
  | "profile_wallet_declined"
  | "profile_signature_unreadable"
  | "profile_secret_pasted"

export class ProfileWalletError extends Error {
  readonly code: ProfileWalletErrorCode
  constructor(code: ProfileWalletErrorCode) {
    super(code)
    this.name = "ProfileWalletError"
    this.code = code
  }
}

export type WalletProof = {
  signature: string
  cryptoType?: "sr25519" | "ed25519"
}

type EthereumProvider = {
  request(args: { method: string; params?: unknown[] }): Promise<unknown>
}
type SolanaProvider = {
  connect(): Promise<{ publicKey?: { toString(): string } } | undefined>
  publicKey?: { toString(): string } | null
  signMessage?(
    message: Uint8Array,
    display?: string
  ): Promise<{ signature: Uint8Array }>
}
type WalletWindow = {
  ethereum?: EthereumProvider
  solana?: SolanaProvider
  phantom?: { solana?: SolanaProvider }
}

const walletWindow = () => window as unknown as WalletWindow
const solanaProvider = () =>
  walletWindow().phantom?.solana ?? walletWindow().solana

export const isBittensorKind = (kind: string) =>
  kind === "bittensor_hotkey" || kind === "bittensor_coldkey"

/** Whether this browser has a wallet that can sign for the kind of address. */
export function browserWalletAvailable(kind: string): boolean {
  if (isBittensorKind(kind)) return listInjectedWallets().length > 0
  if (kind === "ethereum")
    return typeof walletWindow().ethereum?.request === "function"
  if (kind === "solana")
    return typeof solanaProvider()?.signMessage === "function"
  return false
}

const hex = (bytes: Uint8Array) =>
  Array.from(bytes, (b) => b.toString(16).padStart(2, "0")).join("")

async function signWithEthereum(
  address: string,
  message: string
): Promise<WalletProof> {
  const provider = walletWindow().ethereum
  if (!provider) throw new ProfileWalletError("profile_wallet_missing")
  let accounts: unknown
  try {
    accounts = await provider.request({ method: "eth_requestAccounts" })
  } catch {
    throw new ProfileWalletError("profile_wallet_declined")
  }
  const mine =
    Array.isArray(accounts) &&
    accounts.some(
      (a) => typeof a === "string" && a.toLowerCase() === address.toLowerCase()
    )
  if (!mine) throw new ProfileWalletError("profile_wallet_other_address")
  try {
    const signature = await provider.request({
      method: "personal_sign",
      params: [utf8ToHex(message), address],
    })
    return { signature: String(signature) }
  } catch {
    throw new ProfileWalletError("profile_wallet_declined")
  }
}

async function signWithSolana(
  address: string,
  message: string
): Promise<WalletProof> {
  const provider = solanaProvider()
  if (!provider?.signMessage)
    throw new ProfileWalletError("profile_wallet_missing")
  let connected: string | undefined
  try {
    const result = await provider.connect()
    connected = (result?.publicKey ?? provider.publicKey)?.toString()
  } catch {
    throw new ProfileWalletError("profile_wallet_declined")
  }
  if (connected !== address)
    throw new ProfileWalletError("profile_wallet_other_address")
  try {
    const { signature } = await provider.signMessage(
      new TextEncoder().encode(message),
      "utf8"
    )
    return { signature: hex(signature) }
  } catch {
    throw new ProfileWalletError("profile_wallet_declined")
  }
}

/** Asks the browser wallet that holds the address to sign the message. */
export async function signInBrowserWallet(
  entry: Pick<ProfileIdentity, "kind" | "value">,
  message: string
): Promise<WalletProof> {
  if (entry.kind === "ethereum") return signWithEthereum(entry.value, message)
  if (entry.kind === "solana") return signWithSolana(entry.value, message)
  const account = (await connectWallets()).find((a) =>
    sameWalletKey(a.address, entry.value)
  )
  if (!account) throw new ProfileWalletError("profile_wallet_other_address")
  return {
    signature: await signWithWallet(account, message),
    cryptoType: account.cryptoType,
  }
}

/** The btcli command that signs with the coldkey or the hotkey. */
export function profileSignCommand(kind: string, message: string): string {
  const command = btcliSignCommand(message)
  return kind === "bittensor_hotkey"
    ? command.replace("wallet sign ", "wallet sign --use-hotkey ")
    : command
}

const BASE58 = "123456789ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz"

function decodeBase58(text: string): Uint8Array | null {
  let value = 0n
  for (const char of text) {
    const digit = BASE58.indexOf(char)
    if (digit < 0) return null
    value = value * 58n + BigInt(digit)
  }
  const bytes: number[] = []
  for (; value > 0n; value >>= 8n) bytes.unshift(Number(value & 255n))
  const zeros = text.length - text.replace(/^1+/, "").length
  return new Uint8Array([...new Array<number>(zeros).fill(0), ...bytes])
}

/**
 * Finds the signature in what somebody pasted, such as a tool's whole output.
 * Only the signature is ever sent. Words (a seed phrase) and a Solana secret
 * key, which is as long as a signature, are refused here.
 */
export function readPastedSignature(
  entry: Pick<ProfileIdentity, "kind" | "value">,
  pasted: string
): string {
  const text = pasted.trim()
  if (/^(?:[a-z]{3,8}\s+){11,23}[a-z]{3,8}$/i.test(text))
    throw new ProfileWalletError("profile_secret_pasted")
  let found: string | null | undefined
  if (isBittensorKind(entry.kind)) {
    found = parsePastedSignature(text)
  } else if (entry.kind === "ethereum") {
    found = text.match(/(?:0x)?[0-9a-fA-F]{130}(?![0-9a-fA-F])/)?.[0]
  } else {
    found = text.match(/(?<![0-9a-fA-F])[0-9a-fA-F]{128}(?![0-9a-fA-F])/)?.[0]
    for (const word of found ? [] : (text.match(/[1-9A-Za-z]{80,90}/g) ?? [])) {
      const bytes = decodeBase58(word)
      if (bytes?.length !== 64) continue
      // A secret key is the seed and then the public key.
      const address = decodeBase58(entry.value)
      if (address && hex(bytes.subarray(32)) === hex(address))
        throw new ProfileWalletError("profile_secret_pasted")
      found = word
      break
    }
  }
  if (!found) throw new ProfileWalletError("profile_signature_unreadable")
  return found
}
