/**
 * Renderer view of machine-level chat connectors
 * (`desktop_machine_chat_connectors`): whether the desktop shell enforces
 * them, and which machine connectors each signed-in Ditto account may use.
 *
 * The Electron main process owns the grants (stored as one-way account
 * hashes); this module only mirrors the answer for the accounts this window
 * holds, so the relay controller and the sharing UI read one source.
 */
import { createSignal } from "solid-js"
import type {
  DesktopChannelBridge,
  MachineConnectorGrantsList,
  MachineConnectorService,
} from "@/types/desktopChannels"

export const MACHINE_CONNECTOR_SERVICES: readonly MachineConnectorService[] = [
  "discord",
  "googlemessages",
  "telegram",
  "linkedin",
]

export function isMachineConnectorService(
  service: string | undefined
): service is MachineConnectorService {
  return (
    !!service &&
    (MACHINE_CONNECTOR_SERVICES as readonly string[]).includes(service)
  )
}

const EMPTY: MachineConnectorGrantsList = { enabled: false, grants: {} }

const [machineConnectorGrants, setMachineConnectorGrants] =
  createSignal<MachineConnectorGrantsList>(EMPTY)
export { machineConnectorGrants }
const [machineConnectorGrantsFresh, setMachineConnectorGrantsFresh] =
  createSignal(true)
/** Whether the mirror was re-read successfully after the last share change. */
export { machineConnectorGrantsFresh }

function bridge(): DesktopChannelBridge | undefined {
  return typeof window === "undefined"
    ? undefined
    : (window.dittoDesktop?.channels as DesktopChannelBridge | undefined)
}

let lastUids: string[] = []
let refreshGeneration = 0

/**
 * Asks the shell for grants without touching the mirror; null when the shell
 * cannot answer. For one-off decisions made before the mirror has loaded.
 */
export async function readMachineConnectorGrants(
  uids: readonly string[]
): Promise<MachineConnectorGrantsList | null> {
  const list = bridge()?.connectorGrantsList
  if (typeof list !== "function" || uids.length === 0) return null
  try {
    const value = await list([...uids].slice(0, 64))
    return {
      enabled: value?.enabled === true,
      grants:
        value?.grants && typeof value.grants === "object" ? value.grants : {},
    }
  } catch {
    return null
  }
}

/** Whether this shell can answer grant questions at all. */
export function machineConnectorGrantsAvailable(): boolean {
  return typeof bridge()?.connectorGrantsList === "function"
}

let mirrorLoaded = false
/** Whether the mirror holds an answer from the shell yet. */
export function machineConnectorGrantsLoaded(): boolean {
  return mirrorLoaded
}

/** Re-reads grants for the given signed-in accounts (or the last set asked). */
export async function refreshMachineConnectorGrants(
  uids: readonly string[] = lastUids
): Promise<MachineConnectorGrantsList | null> {
  const list = bridge()?.connectorGrantsList
  const next = [...new Set(uids.filter(Boolean))].slice(0, 64)
  // While auth is still restoring, an empty account set says nothing: keep
  // the last answer rather than treating every account as ungranted.
  if (next.length === 0) return null
  if (typeof list !== "function") {
    // No read can confirm the mirror: invalidate in-flight reads and say so.
    refreshGeneration++
    setMachineConnectorGrantsFresh(false)
    return null
  }
  // Matches MAX_LISTED_ACCOUNTS in the desktop shell.
  lastUids = next
  const generation = ++refreshGeneration
  try {
    const value = await list(lastUids)
    const answer: MachineConnectorGrantsList = {
      enabled: value?.enabled === true,
      grants:
        value?.grants && typeof value.grants === "object" ? value.grants : {},
    }
    // A newer read is in flight; it, not this one, decides the mirror and
    // its freshness.
    if (generation !== refreshGeneration) return null
    setMachineConnectorGrants(answer)
    mirrorLoaded = true
    setMachineConnectorGrantsFresh(true)
    return answer
  } catch (error) {
    // Keep the last answer on screen, but mark it unconfirmed, unless a
    // newer read has already replaced it.
    console.warn("[desktop] could not read connector sharing", error)
    if (generation === refreshGeneration) setMachineConnectorGrantsFresh(false)
    return null
  }
}

export function accountMayUseMachineConnector(
  uid: string | null | undefined,
  service: MachineConnectorService
): boolean {
  const state = machineConnectorGrants()
  if (!state.enabled) return true
  return !!uid && (state.grants[uid] ?? []).includes(service)
}

/** Shares (grant) or stops sharing (revoke) a connector with one account. */
export async function setMachineConnectorShared(
  service: MachineConnectorService,
  uid: string,
  shared: boolean
): Promise<void> {
  // Callers read the refreshed mirror afterwards; `machineConnectorGrantsFresh`
  // says whether that read succeeded.
  const api = bridge()
  const call = shared ? api?.connectorGrant : api?.connectorRevoke
  if (typeof call !== "function")
    throw new Error("Update Ditto Desktop to change connector sharing.")
  try {
    const result = await call(service, uid)
    if (result && result.granted !== shared)
      throw new Error("Connector sharing did not change.")
  } finally {
    // Freshness is set by whichever read completes last.
    await refreshMachineConnectorGrants()
  }
}

let unsubscribe: (() => void) | undefined

/** Keeps the mirror fresh when the shell reports an access change. */
export function watchMachineConnectorAccess(): () => void {
  const api = bridge()
  if (unsubscribe || typeof api?.onChannelEvent !== "function") {
    return () => {}
  }
  let pending: ReturnType<typeof setTimeout> | undefined
  const off = api.onChannelEvent((event) => {
    if (event?.event !== "access.changed") return
    // One event arrives per machine connector; coalesce them.
    clearTimeout(pending)
    pending = setTimeout(() => void refreshMachineConnectorGrants(), 50)
  })
  unsubscribe = () => {
    clearTimeout(pending)
    off()
    unsubscribe = undefined
  }
  return unsubscribe
}
