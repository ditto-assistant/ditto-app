/**
 * The browser's Pay with TAO payment key (DITTO-2803): an ed25519 API-key
 * hotkey that holds the gamma deposit a mint credits and signs the
 * fee-free spend at Ditto's service hotkey. Subtensor's guidance is never to
 * use a staking hotkey or a coldkey for a deposit, so the app makes a fresh
 * one per Ditto account in this browser.
 *
 * Its 32-byte seed lives in IndexedDB under the account's uid and is never
 * sent anywhere: the backend learns the public address when the key signs
 * the link challenge. Losing the seed (cleared site data) strands only what
 * the deposit holds unspent, which the card spends right after each mint.
 *
 * Crypto comes from `@polkadot/util-crypto`, imported on first use so the
 * main bundle does not carry it.
 */

const DATABASE = "ditto-pay-with-tao"
const STORE = "payment-keys"
const SEED_HEX = /^[0-9a-f]{64}$/

/** SS58 prefix 42, the generic Substrate format Bittensor addresses use. */
const SS58_PREFIX = 42

type StoredKey = { seed: string; createdAt: string }

export type LocalPaymentKey = {
  uid: string
  /** SS58 address of the ed25519 public key. */
  address: string
  /** 0x hex of the 32-byte public key. */
  publicKey: string
  cryptoType: "ed25519"
  createdAt: string
  /** Signs raw bytes (no <Bytes> wrapping); 0x hex of 64 bytes. */
  sign(message: Uint8Array): Promise<string>
  /** The 32-byte seed, for building a Keyring pair to sign extrinsics. */
  seed(): Uint8Array
}

const toHex = (bytes: Uint8Array) =>
  Array.from(bytes, (b) => b.toString(16).padStart(2, "0")).join("")

const fromHex = (hex: string) =>
  Uint8Array.from(hex.match(/../g) ?? [], (byte) => Number.parseInt(byte, 16))

function parseStored(value: unknown): StoredKey | null {
  if (!value || typeof value !== "object") return null
  const { seed, createdAt } = value as Partial<StoredKey>
  if (typeof seed !== "string" || !SEED_HEX.test(seed)) return null
  return {
    seed,
    createdAt: typeof createdAt === "string" ? createdAt : "",
  }
}

const openDatabase = (): Promise<IDBDatabase> =>
  new Promise((resolve, reject) => {
    const request = indexedDB.open(DATABASE, 1)
    request.onerror = () => reject(request.error)
    request.onblocked = () =>
      reject(new Error("Payment key storage is blocked"))
    request.onupgradeneeded = () => {
      if (!request.result.objectStoreNames.contains(STORE))
        request.result.createObjectStore(STORE)
    }
    request.onsuccess = () => resolve(request.result)
  })

/**
 * One readwrite transaction: two tabs creating at once end with one key,
 * because the second finds the first's.
 */
async function readOrCreate(
  uid: string,
  create: StoredKey | null
): Promise<StoredKey | null> {
  const db = await openDatabase()
  try {
    return await new Promise<StoredKey | null>((resolve, reject) => {
      const transaction = db.transaction(
        STORE,
        create ? "readwrite" : "readonly"
      )
      const store = transaction.objectStore(STORE)
      const request = store.get(uid)
      let result: StoredKey | null = null
      transaction.oncomplete = () => resolve(result)
      transaction.onabort = () =>
        reject(transaction.error ?? new Error("Payment key storage failed"))
      request.onsuccess = () => {
        const existing = parseStored(request.result)
        if (existing || !create) {
          result = existing
          return
        }
        store.put(create, uid)
        result = create
      }
    })
  } finally {
    db.close()
  }
}

async function materialize(
  uid: string,
  stored: StoredKey
): Promise<LocalPaymentKey> {
  const { ed25519PairFromSeed, ed25519Sign, encodeAddress } =
    await import("@polkadot/util-crypto")
  const seed = fromHex(stored.seed)
  const pair = ed25519PairFromSeed(seed)
  return {
    uid,
    address: encodeAddress(pair.publicKey, SS58_PREFIX),
    publicKey: `0x${toHex(pair.publicKey)}`,
    cryptoType: "ed25519",
    createdAt: stored.createdAt,
    sign: async (message) => `0x${toHex(ed25519Sign(message, pair))}`,
    seed: () => seed.slice(),
  }
}

/** This browser's payment key for `uid`, or null when it has none. */
export async function loadLocalPaymentKey(
  uid: string
): Promise<LocalPaymentKey | null> {
  if (!uid) return null
  const stored = await readOrCreate(uid, null)
  return stored ? materialize(uid, stored) : null
}

/** This browser's payment key for `uid`, created the first time. */
export async function loadOrCreateLocalPaymentKey(
  uid: string,
  now: () => Date = () => new Date()
): Promise<LocalPaymentKey> {
  if (!uid) throw new Error("payment key needs a signed-in account")
  const seed = crypto.getRandomValues(new Uint8Array(32))
  const stored = await readOrCreate(uid, {
    seed: toHex(seed),
    createdAt: now().toISOString(),
  })
  seed.fill(0)
  if (!stored) throw new Error("payment key could not be stored")
  return materialize(uid, stored)
}
