import { signInWithCustomToken, type User } from "firebase/auth"
import {
  createBittensorChallenge,
  listBittensorIdentities,
  verifyBittensorChallenge,
} from "@/api/bittensorAuth"
import { ActiveAccountChangedError } from "@/lib/authCredentials"
import { desktopLocalWallet } from "@/lib/bittensorSignIn"
import {
  connectWallets,
  sameWalletKey,
  signWithWallet,
} from "@/lib/bittensorWallet"
import { getActiveAccountID, getActiveAuth } from "@/lib/firebase"

/**
 * Re-authenticates a Bittensor wallet account by signing a fresh challenge
 * with the wallet holding its linked coldkey (desktop local wallet or browser
 * extension) and verifying the minted custom token belongs to the same uid
 * before refreshing the active Firebase session.
 */
export async function reauthenticateBittensorWallet(user: User): Promise<void> {
  const auth = getActiveAuth()
  const accountID = getActiveAccountID()
  const assertStillActive = () => {
    if (
      getActiveAuth() !== auth ||
      getActiveAccountID() !== accountID ||
      auth.currentUser?.uid !== user.uid
    ) {
      throw new ActiveAccountChangedError()
    }
  }

  const identities = await listBittensorIdentities().catch(() => [])
  assertStillActive()

  let verified: { userID?: string; customToken?: string } | null = null

  const localWallet = desktopLocalWallet()
  if (localWallet) {
    try {
      const status = await localWallet.status().catch(() => null)
      if (status?.available && status.hasWallet) {
        const address = await localWallet.address()
        assertStillActive()
        const matchedIdentity = identities.find((id) =>
          sameWalletKey(id.address, address.value)
        )
        if (address.ok && (identities.length === 0 || matchedIdentity)) {
          const challenge = await createBittensorChallenge({
            address: address.value,
            cryptoType:
              matchedIdentity?.cryptoType === "sr25519" ? "sr25519" : "ed25519",
            purpose: "sign-in",
          })
          assertStillActive()
          const signature = await localWallet.signChallenge(challenge.message)
          assertStillActive()
          if (signature.ok) {
            verified = await verifyBittensorChallenge({
              challengeId: challenge.challengeId,
              signature: signature.value,
            })
          }
        }
      }
    } catch (error) {
      if (error instanceof ActiveAccountChangedError) throw error
      assertStillActive()
      verified = null
    }
  }

  if (!verified) {
    const accounts = await connectWallets()
    assertStillActive()
    const matched =
      identities.length > 0
        ? accounts.find((account) =>
            identities.some((id) => sameWalletKey(account.address, id.address))
          )
        : accounts[0]
    if (!matched) {
      throw Object.assign(
        new Error("That wallet does not contain this account's coldkey"),
        { code: "auth/user-mismatch" }
      )
    }
    const challenge = await createBittensorChallenge({
      address: matched.address,
      cryptoType: matched.cryptoType,
      purpose: "sign-in",
    })
    assertStillActive()
    const signature = await signWithWallet(matched, challenge.message)
    assertStillActive()
    verified = await verifyBittensorChallenge({
      challengeId: challenge.challengeId,
      signature,
    })
  }

  assertStillActive()
  if (!verified?.customToken) {
    throw Object.assign(
      new Error("Bittensor wallet verification returned no session"),
      { code: "auth/invalid-credential" }
    )
  }
  if (verified.userID !== user.uid) {
    throw Object.assign(
      new Error("That Bittensor wallet belongs to a different user"),
      { code: "auth/user-mismatch" }
    )
  }
  await signInWithCustomToken(auth, verified.customToken)
}
