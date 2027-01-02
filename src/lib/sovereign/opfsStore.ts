/**
 * Web PWA local store for Sovereign Memory (DITTO-3566).
 *
 * - Device keys (Ed25519 signing, X25519 key agreement) and a local AES-256-GCM
 *   storage key are non-extractable `CryptoKey`s kept in IndexedDB, in the
 *   same per-account, one-transaction style as `src/lib/chainGamma/localKey.ts`.
 *   Script on this origin can use them but can never read their bytes.
 * - Epoch keys, ratchet state and decrypted memories are sealed under the
 *   local storage key before they touch disk: both in IndexedDB, with a second encrypted
 *   memory copy in the Origin Private File System (OPFS) when available.
 *
 * Ephemeral tier: a browser can evict this data (cleared site data, storage
 * pressure, private windows) and same-origin script can use the keys while the
 * tab is open. `storageTier()` reports what this browser grants so the UI can
 * say so plainly. Desktop or mobile should hold primary custody.
 */
import type { LogicalOp, ReceiverState, SenderState } from "./dse1"
import {
  type Bytes,
  copyBytes,
  fromB64u,
  fromUtf8,
  toB64u,
  toHex,
  utf8,
} from "./bytes"
import {
  aesGcmOpen,
  aesGcmSeal,
  type KemKeyPair,
  sha256,
  type SigningKeyPair,
} from "./crypto"

const DATABASE = "ditto-sovereign-memory"
const DEVICES = "devices"
const LOCAL_KEYS = "local-keys"
const STATE = "state"
const BLOBS = "blobs"
const OPFS_DIR = "ditto-sovereign"

/** Where this device runs. Kept locally; the signed roster has no platform. */
export type DevicePlatform = "web" | "desktop" | "android" | "ios"

export interface DeviceRecord {
  uid: string
  /** `dev_` + 32 lowercase hex characters. */
  deviceId: string
  /** Shown for this device only; the signed roster carries no platform. */
  platform: DevicePlatform
  signing: SigningKeyPair
  kem: KemKeyPair
  /** Root identity Ed25519 public key (standard base64), pinned at enroll/restore. */
  identityPub: string
  /**
   * Recovery X25519 public key (standard base64), derived from the root key
   * at enroll/restore. Lets this device seal new epoch keys for the recovery
   * PDF without holding anything that opens them.
   */
  recoveryKemPub: string
  createdAt: string
}

export interface AgentChains {
  /** The namespace's cursor when this was saved. */
  cursor: number
  /** Agents whose chains up to an epoch may have begun before the count. */
  uncounted: { epoch: number; agents: string[] }
  /** The next sequence number, keyed `${epoch}:${agentId}`. */
  next: Record<string, number>
  /** Agents that had an envelope skipped because they had no access. */
  ended: string[]
  /** The epoch of the last finished pull: older ones are complete. */
  finishedEpoch: number
  /**
   * These of `ended` had access again in this epoch. The space is not read or
   * written until it has a newer one, which they are not part of.
   */
  stopped?: { epoch: number; agents: string[] }
}

export interface VaultState {
  pendingRecallTurns?: string[]
  /** Server time of the last copy of cloud memories to this device's vault. */
  recallCopiedAt?: string
  /** What that copy holds. Missing: text only, from before dates were copied. */
  recallCopyVersion?: number
  /** The owner lets Ditto's server order excerpts this device found. */
  recallRerank?: boolean
  /**
   * Where Sovereign private chat runs on this device:
   * - `"local"`: Zero cloud LLM — strictly loopback 2B/9B model via Desktop IPC (fail-closed)
   * - `"cloud_zdr"`: Zero data retention cloud model (default)
   */
  inferenceMode?: "local" | "cloud_zdr"
  /** Preferred local model_id when `inferenceMode === "local"`. */
  localModelId?: string
  recallGrant?: { head: string; peers: string[] }
  recallSeen?: Record<string, number>
  /** Unconfirmed setup or ADD, cleared on a verified acknowledgement or pull. */
  pendingJoin?: string
  /** This device was seen in the verified device list of its vault. */
  confirmedDevice?: string
  /** Sealed at rest with the sender. Keep ops to reseal after a peer rotates. */
  pendingDelta?: {
    namespace: string
    epoch: number
    envelopes: string[]
    // Earlier previews persisted only the encrypted envelopes.
    chunks?: LogicalOp[][]
    now?: number
  }
  /** Epoch keys this device holds, per namespace (b64u, sealed at rest). */
  epochs: Record<string, { epoch: number; key: string }>
  /** Replaced keys, until a pull has read all that was written with them. */
  replacedEpochs?: Record<string, { epoch: number; key: string }[]>
  senders: Record<string, SenderState>
  /** Per sending device, keyed `${namespaceId}:${epoch}:${deviceId}`. */
  receivers: Record<string, ReceiverState>
  cursors: Record<string, number>
  /** What the agents of each namespace sent so far. See `agentChains.ts`. */
  agentChains?: Record<string, AgentChains>
  /** kgId → opaque namespace id, so a device without the root key can map them. */
  namespaces: Record<string, string>
  /**
   * Revocation watermarks, keyed like `receivers`: the first sequence number
   * not accepted from a revoked device in that (namespace, epoch). Taken from
   * this device's own receiver state when it first sees the revocation.
   */
  revokedCutoffs: Record<string, number>
  /** A revocation whose namespace rotations have not all committed yet. */
  pendingRotation: { targetDeviceId: string; namespaces: string[] } | null
  /** Namespaces whose post-rotation snapshot still has to be pushed. */
  pendingSnapshots: string[]
}

/** Records with what a copied memory has besides its text. */
export const COPY_DETAIL_PREFIX = "personal-import-detail:v1:"

export interface LocalMemory {
  id: string
  namespaceId: string
  value: Record<string, unknown> | null
  deleted: boolean
  updatedAt: number
  deviceId: string
}

export interface StorageTier {
  backend: "opfs" | "indexeddb"
  /** `navigator.storage.persisted()`: false means the browser may evict it. */
  persisted: boolean
  /** Always true on the web: see the module comment. */
  ephemeral: true
}

/** What the vault engine needs from a device. Tests swap in another one. */
export interface SovereignDeviceStore {
  loadDevice(uid: string): Promise<DeviceRecord | null>
  /**
   * With `state`, both are saved or neither: the state says what is known about
   * exactly this device, so one without the other misleads the next start.
   */
  saveDevice(record: DeviceRecord, state?: VaultState): Promise<void>
  loadState(uid: string): Promise<VaultState>
  saveState(uid: string, state: VaultState): Promise<void>
  readMemories(uid: string): Promise<LocalMemory[]>
  writeMemories(uid: string, memories: LocalMemory[]): Promise<void>
  /** Search vectors, sealed like the memories they were made from. */
  readVectors?(uid: string): Promise<Bytes | null>
  /** `null` removes them. */
  writeVectors?(uid: string, vectors: Bytes | null): Promise<void>
  storageTier(): Promise<StorageTier>
  wipe(uid: string): Promise<void>
}

export const emptyVaultState = (): VaultState => ({
  epochs: {},
  senders: {},
  receivers: {},
  cursors: {},
  namespaces: {},
  revokedCutoffs: {},
  pendingRotation: null,
  pendingSnapshots: [],
})

/** Fill fields a state saved by an older build does not have. */
export const normalizeVaultState = (
  state: Partial<VaultState>
): VaultState => ({
  ...emptyVaultState(),
  ...state,
})

// ---------------------------------------------------------------------------
// IndexedDB
// ---------------------------------------------------------------------------

const openDatabase = (): Promise<IDBDatabase> =>
  new Promise((resolve, reject) => {
    const request = indexedDB.open(DATABASE, 1)
    request.onerror = () => reject(request.error)
    request.onblocked = () => reject(new Error("Sovereign storage is blocked"))
    request.onupgradeneeded = () => {
      for (const store of [DEVICES, LOCAL_KEYS, STATE, BLOBS])
        if (!request.result.objectStoreNames.contains(store))
          request.result.createObjectStore(store)
    }
    request.onsuccess = () => resolve(request.result)
  })

const idb = <T>(
  store: string,
  mode: IDBTransactionMode,
  run: (objectStore: IDBObjectStore) => IDBRequest | void
) => idbAll<T>([store], mode, (open) => run(open(store)))

/** One transaction over several stores. */
async function idbAll<T>(
  stores: string[],
  mode: IDBTransactionMode,
  run: (open: (store: string) => IDBObjectStore) => IDBRequest | void
): Promise<T | undefined> {
  const db = await openDatabase()
  try {
    return await new Promise<T | undefined>((resolve, reject) => {
      const transaction = db.transaction(stores, mode)
      let request: IDBRequest | void
      try {
        request = run((store) => transaction.objectStore(store))
      } catch (error) {
        // What was already written would be kept otherwise.
        transaction.abort()
        throw error
      }
      transaction.oncomplete = () =>
        resolve(request ? (request.result as T) : undefined)
      transaction.onabort = () =>
        reject(transaction.error ?? new Error("Sovereign storage failed"))
      transaction.onerror = () =>
        reject(transaction.error ?? new Error("Sovereign storage failed"))
    })
  } finally {
    db.close()
  }
}

function requireProtectedKey(key: CryptoKey, algorithm: string, type: KeyType) {
  if (
    key?.extractable !== false ||
    key.type !== type ||
    key.algorithm.name !== algorithm ||
    (type === "secret" && (key.algorithm as AesKeyAlgorithm).length !== 256)
  ) {
    throw new Error("Invalid Sovereign storage key")
  }
  return key
}

function checkDeviceKeys(
  record: Record<"signing" | "kem", { privateKey: CryptoKey }>
) {
  requireProtectedKey(record.signing.privateKey, "Ed25519", "private")
  requireProtectedKey(record.kem.privateKey, "X25519", "private")
}

/**
 * One readwrite transaction: two tabs racing end with the same key because
 * the second finds the first's (as `chainGamma/localKey.ts` does).
 */
async function localStorageKey(uid: string): Promise<CryptoKey> {
  const fresh = (await crypto.subtle.generateKey(
    { name: "AES-GCM", length: 256 },
    false,
    ["encrypt", "decrypt"]
  )) as CryptoKey
  const db = await openDatabase()
  try {
    return await new Promise<CryptoKey>((resolve, reject) => {
      const transaction = db.transaction(LOCAL_KEYS, "readwrite")
      const store = transaction.objectStore(LOCAL_KEYS)
      let result: CryptoKey = fresh
      const request = store.get(uid)
      request.onsuccess = () => {
        if (request.result) result = request.result as CryptoKey
        else store.put(fresh, uid)
      }
      transaction.oncomplete = () => {
        try {
          resolve(requireProtectedKey(result, "AES-GCM", "secret"))
        } catch (error) {
          reject(error)
        }
      }
      transaction.onabort = () =>
        reject(transaction.error ?? new Error("Sovereign storage failed"))
    })
  } finally {
    db.close()
  }
}

const vectorsKey = (uid: string) => uid + "|vectors"
const vectorsAAD = (uid: string) =>
  utf8(`ditto-sovereign-local-v1|${uid}|vectors`)

const sealLocal = async (uid: string, purpose: string, value: unknown) => {
  const key = await localStorageKey(uid)
  const { nonce, ciphertext } = await aesGcmSeal(
    key,
    utf8(JSON.stringify(value)),
    utf8(`ditto-sovereign-local-v1|${uid}|${purpose}`)
  )
  return { nonce: toB64u(nonce), ciphertext: toB64u(ciphertext) }
}

const openLocal = async <T>(
  uid: string,
  purpose: string,
  sealed: { nonce: string; ciphertext: string }
): Promise<T> => {
  const key = await localStorageKey(uid)
  const plaintext = await aesGcmOpen(
    key,
    fromB64u(sealed.nonce),
    fromB64u(sealed.ciphertext),
    utf8(`ditto-sovereign-local-v1|${uid}|${purpose}`)
  )
  return JSON.parse(fromUtf8(plaintext)) as T
}

// ---------------------------------------------------------------------------
// OPFS
// ---------------------------------------------------------------------------

type OpfsRoot = FileSystemDirectoryHandle

async function opfsRoot(): Promise<OpfsRoot | null> {
  try {
    const getDirectory = navigator.storage?.getDirectory
    if (typeof getDirectory !== "function") return null
    return await navigator.storage.getDirectory()
  } catch {
    return null
  }
}

/** The relay never sees this path; hashing it keeps the uid out of OPFS names. */
const accountDir = async (uid: string) =>
  toHex(await sha256(utf8(`ditto-sovereign-opfs|${uid}`))).slice(0, 32)

async function opfsFile(
  root: OpfsRoot,
  uid: string,
  create: boolean
): Promise<FileSystemFileHandle | null> {
  try {
    const base = await root.getDirectoryHandle(OPFS_DIR, { create })
    const dir = await base.getDirectoryHandle(await accountDir(uid), { create })
    return await dir.getFileHandle("memories.sealed", { create })
  } catch (error) {
    if (
      !create &&
      error instanceof DOMException &&
      error.name === "NotFoundError"
    )
      return null
    throw error
  }
}

// ---------------------------------------------------------------------------
// Store
// ---------------------------------------------------------------------------

/** `writtenAt` orders the two memory copies; it is a timestamp, not a secret. */
type Sealed = { nonce: string; ciphertext: string; writtenAt?: number }

let lastWrite = 0
/** Strictly increasing per tab, so two writes in one millisecond still order. */
const nextWriteStamp = () => (lastWrite = Math.max(Date.now(), lastWrite + 1))

/**
 * `keepMemories` holds the decrypted memories for as long as the store lives,
 * so each step of an unlocked view does not decrypt the whole vault again. Use
 * it only for a store that is dropped when that view locks.
 */
export function createBrowserDeviceStore({
  keepMemories = false,
} = {}): SovereignDeviceStore {
  // Every write, from any tab or build, replaces the IndexedDB copy under a
  // new random nonce. The same nonce there means these are still its contents.
  let kept: { uid: string; nonce: string; memories: LocalMemory[] } | undefined
  const keep = (uid: string, nonce: string, memories: LocalMemory[]) => {
    if (keepMemories) kept = { uid, nonce, memories: [...memories] }
  }
  return {
    async loadDevice(uid) {
      const raw = await idb<{
        uid: string
        deviceId: string
        platform: DevicePlatform
        signing: { privateKey: CryptoKey; publicKey: string }
        kem: { privateKey: CryptoKey; publicKey: string }
        identityPub: string
        recoveryKemPub: string
        createdAt: string
      }>(DEVICES, "readonly", (store) => store.get(uid))
      // Records from before the relay contract used bare hex device ids.
      if (!raw || !/^dev_[0-9a-f]{32}$/.test(raw.deviceId)) return null
      checkDeviceKeys(raw)
      return {
        ...raw,
        signing: {
          privateKey: raw.signing.privateKey,
          publicKey: fromB64u(raw.signing.publicKey),
        },
        kem: {
          privateKey: raw.kem.privateKey,
          publicKey: fromB64u(raw.kem.publicKey),
        },
      }
    },
    async saveDevice(record, state) {
      checkDeviceKeys(record)
      const sealed = state && (await sealLocal(record.uid, "state", state))
      // Explicit allowlist so transient recovery inputs cannot ride along.
      const stores = sealed ? [DEVICES, STATE] : [DEVICES]
      await idbAll(stores, "readwrite", (open) => {
        if (sealed) open(STATE).put(sealed, record.uid)
        open(DEVICES).put(
          {
            uid: record.uid,
            deviceId: record.deviceId,
            platform: record.platform,
            identityPub: record.identityPub,
            recoveryKemPub: record.recoveryKemPub,
            createdAt: record.createdAt,
            signing: {
              privateKey: record.signing.privateKey,
              publicKey: toB64u(record.signing.publicKey),
            },
            kem: {
              privateKey: record.kem.privateKey,
              publicKey: toB64u(record.kem.publicKey),
            },
          },
          record.uid
        )
      })
    },
    async loadState(uid) {
      const sealed = await idb<Sealed>(STATE, "readonly", (store) =>
        store.get(uid)
      )
      return sealed
        ? normalizeVaultState(
            await openLocal<Partial<VaultState>>(uid, "state", sealed)
          )
        : emptyVaultState()
    },
    async saveState(uid, state) {
      const sealed = await sealLocal(uid, "state", state)
      await idb(STATE, "readwrite", (store) => store.put(sealed, uid))
    },
    async readMemories(uid) {
      // Both copies are read and the newer wins, so OPFS becoming briefly
      // unavailable can never let an older copy shadow a newer write.
      const copies: Sealed[] = []
      const fromIdb = await idb<Sealed>(BLOBS, "readonly", (store) =>
        store.get(uid)
      )
      if (kept && kept.uid === uid && kept.nonce === fromIdb?.nonce)
        return [...kept.memories]
      kept = undefined
      if (fromIdb) copies.push(fromIdb)
      const root = await opfsRoot()
      if (root) {
        // OPFS is a second copy: a file that cannot be read or parsed must
        // not hide the IndexedDB copy.
        try {
          const handle = await opfsFile(root, uid, false)
          const text = handle ? await (await handle.getFile()).text() : ""
          if (text) copies.push(JSON.parse(text) as Sealed)
        } catch {
          // fall through to the remaining copy
        }
      }
      copies.sort((a, b) => (b.writtenAt ?? 0) - (a.writtenAt ?? 0))
      let failure: unknown = null
      for (const copy of copies) {
        try {
          const memories = await openLocal<LocalMemory[]>(uid, "memories", copy)
          if (copy === fromIdb) keep(uid, copy.nonce, memories)
          return memories
        } catch (error) {
          failure ??= error
        }
      }
      if (failure) throw failure
      return []
    },
    async writeMemories(uid, memories) {
      kept = undefined
      const sealed: Sealed = {
        ...(await sealLocal(uid, "memories", memories)),
        writtenAt: nextWriteStamp(),
      }
      // IndexedDB always holds a copy; OPFS holds one too when available.
      await idb(BLOBS, "readwrite", (store) => store.put(sealed, uid))
      keep(uid, sealed.nonce, memories)
      const root = await opfsRoot()
      if (root) {
        const handle = await opfsFile(root, uid, true)
        if (!handle) throw new Error("Sovereign storage failed")
        const writable = await handle.createWritable()
        // Base64url needs no escaping, so do not have JSON look for any.
        const { nonce, ciphertext, writtenAt } = sealed
        await writable.write(
          `{"nonce":"${nonce}","ciphertext":"${ciphertext}","writtenAt":${writtenAt}}`
        )
        await writable.close()
      }
    },
    async readVectors(uid) {
      const sealed = await idb<{ nonce: Bytes; ciphertext: Bytes }>(
        BLOBS,
        "readonly",
        (store) => store.get(vectorsKey(uid))
      )
      if (!sealed) return null
      return aesGcmOpen(
        await localStorageKey(uid),
        sealed.nonce,
        sealed.ciphertext,
        vectorsAAD(uid)
      )
    },
    async writeVectors(uid, vectors) {
      if (!vectors) {
        await idb(BLOBS, "readwrite", (store) => store.delete(vectorsKey(uid)))
        return
      }
      // After a wipe there is nothing to search, and no key to make again.
      const memories = await idb<IDBValidKey>(BLOBS, "readonly", (store) =>
        store.getKey(uid)
      )
      if (memories === undefined) return
      const sealed = await aesGcmSeal(
        await localStorageKey(uid),
        vectors,
        vectorsAAD(uid)
      )
      await idb(BLOBS, "readwrite", (store) =>
        store.put(sealed, vectorsKey(uid))
      )
    },
    async storageTier() {
      let persisted = false
      try {
        persisted = (await navigator.storage?.persisted?.()) === true
      } catch {
        persisted = false
      }
      return {
        backend: (await opfsRoot()) ? "opfs" : "indexeddb",
        persisted,
        ephemeral: true,
      }
    },
    async wipe(uid) {
      kept = undefined
      // Sealed memories go first: deleting the local key while their file
      // survived would leave ciphertext no key can ever open again.
      const root = await opfsRoot()
      if (root) {
        try {
          const base = await root.getDirectoryHandle(OPFS_DIR)
          await base.removeEntry(await accountDir(uid), { recursive: true })
        } catch (error) {
          if (
            !(error instanceof DOMException && error.name === "NotFoundError")
          )
            throw error
        }
      }
      await idb(BLOBS, "readwrite", (store) => store.delete(vectorsKey(uid)))
      for (const store of [BLOBS, STATE, DEVICES, LOCAL_KEYS])
        await idb(store, "readwrite", (objectStore) => objectStore.delete(uid))
    },
  }
}

/** Ask the browser not to evict this origin's data. Best effort. */
export async function requestPersistentStorage(): Promise<boolean> {
  try {
    return (await navigator.storage?.persist?.()) === true
  } catch {
    return false
  }
}

export const epochKeyBytes = (state: VaultState, namespaceId: string) => {
  const entry = state.epochs[namespaceId]
  return entry ? copyBytes(fromB64u(entry.key)) : undefined
}

export const storeEpochKey = (
  state: VaultState,
  namespaceId: string,
  epoch: number,
  key: Bytes
): VaultState => ({
  ...state,
  epochs: { ...state.epochs, [namespaceId]: { epoch, key: toB64u(key) } },
  ...(state.epochs[namespaceId] && {
    replacedEpochs: {
      ...state.replacedEpochs,
      [namespaceId]: [
        ...(state.replacedEpochs?.[namespaceId] ?? []),
        state.epochs[namespaceId],
      ],
    },
  }),
})
