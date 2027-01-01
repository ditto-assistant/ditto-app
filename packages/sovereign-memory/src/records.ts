import { generateRecoveryCode } from "./crypto"
import { withDeviceLock } from "./deviceLock"
import type { LogicalOp } from "./dse1"
import {
  createBrowserDeviceStore,
  requestPersistentStorage,
  type SovereignDeviceStore,
} from "./opfsStore"
import {
  deviceStanding,
  enrollSovereignVault,
  pullAndMerge,
  pushMemories,
  restoreWithFactor,
  VaultError,
} from "./vault"
import type { SovereignTransport } from "./wire"

/**
 * - `new`: this user has no vault. Call `setUp`.
 * - `locked`: a vault exists, and this browser can't open it. Call `restore`.
 * - `ready`: this browser can read and write.
 */
export type EncryptedRecordsState = "new" | "locked" | "ready"

export interface EncryptedRecord {
  id: string
  value: Record<string, unknown>
  updatedAt: number
}

export interface EncryptedRecordsOptions {
  /** The user ID that the relay knows. A random one is best. */
  userId: string
  transport: SovereignTransport
  /** Names the set of records. Changing it later hides what is stored. */
  collection?: string
  store?: SovereignDeviceStore
}

/**
 * Encrypted records that sync through a relay: the shortest way into this
 * package. Each record is a JSON object with an ID that the app chooses. When
 * two devices change one record, the later write replaces the whole record.
 */
export function createEncryptedRecords(options: EncryptedRecordsOptions) {
  const { userId: uid, transport, collection = "records" } = options
  const store = options.store ?? createBrowserDeviceStore()
  const locked = <T>(work: () => Promise<T>) => withDeviceLock(uid, work)
  const common = { uid, transport, store }

  const isReady = async () => {
    const device = await store.loadDevice(uid)
    return !!device && (await deviceStanding(store, device)) === "confirmed"
  }
  const requireReady = async () => {
    if (!(await isReady())) throw new VaultError("not_enrolled_here")
  }
  const write = (ops: LogicalOp[]) =>
    locked(async () => {
      await requireReady()
      // Read first, so that this write is dated after everything already there.
      await pullAndMerge(common)
      await pushMemories({ ...common, kgId: collection, ops })
    })

  return {
    async state(): Promise<EncryptedRecordsState> {
      if (await isReady()) return "ready"
      return (await transport.status(uid)).enrolled ? "locked" : "new"
    },

    /**
     * Make the vault. Show the returned recovery code once: nobody can look it
     * up later, and losing both it and the passphrase loses the records.
     */
    async setUp(input: {
      passphrase: string
    }): Promise<{ recoveryCode: string }> {
      const recoveryCode = generateRecoveryCode()
      await requestPersistentStorage()
      await locked(() =>
        enrollSovereignVault({
          ...common,
          platform: "web",
          kgId: collection,
          recoveryCode,
          passphrase: input.passphrase,
        })
      )
      return { recoveryCode }
    },

    /** Open the vault in a new or cleared browser, and download the records. */
    async restore(
      input: { passphrase: string } | { recoveryCode: string }
    ): Promise<{ restored: number }> {
      await requestPersistentStorage()
      return locked(async () => {
        const { restored } = await restoreWithFactor(
          { ...common, platform: "web", kgIds: [collection] },
          await transport.keybag(),
          "passphrase" in input
            ? { kind: "passphrase", passphrase: input.passphrase }
            : { kind: "recovery", code: input.recoveryCode }
        )
        return { restored }
      })
    },

    /** Encrypt records here and send them. An existing ID is replaced. */
    save: (...records: { id: string; value: Record<string, unknown> }[]) =>
      write(records.map(({ id, value }) => ({ id, value }))),

    remove: (...ids: string[]) =>
      write(ids.map((id) => ({ id, value: null, deleted: true }))),

    /** Fetch what other devices saved. The relay sends no notifications. */
    sync: () =>
      locked(async () => {
        await requireReady()
        return pullAndMerge(common)
      }),

    /** What this browser holds, decrypted, newest first. Works offline. */
    async list(): Promise<EncryptedRecord[]> {
      await requireReady()
      const namespaceId = (await store.loadState(uid)).namespaces[collection]
      return (await store.readMemories(uid))
        .flatMap((row) =>
          row.namespaceId === namespaceId && !row.deleted && row.value
            ? [{ id: row.id, value: row.value, updatedAt: row.updatedAt }]
            : []
        )
        .sort((a, b) => b.updatedAt - a.updatedAt)
    },

    /**
     * Remove the keys and records from this browser only. The encrypted copy
     * stays, and `restore` brings it back.
     */
    forgetThisBrowser: () => locked(() => store.wipe(uid)),
  }
}

export type EncryptedRecords = ReturnType<typeof createEncryptedRecords>
