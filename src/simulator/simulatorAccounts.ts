/**
 * Extra signed-in accounts for the simulator's account switcher, so flows
 * that act as two accounts at once (account merge, DITTO-2670) can run end to
 * end against the mocks. Off by default: every other harness keeps seeing the
 * single simulator account.
 *
 *   ?simAccounts=1              two more accounts are signed in on this device
 *   ?simMerge=incoming          an account that is NOT on this device has asked
 *                               to merge into the simulator account
 *   ?simMerge=blocked           the Gmail account has an encrypted Space, which
 *                               blocks merging it
 *   ?simMerge=failed            a merge into the simulator account moved its
 *                               data but stopped while finishing
 *   ?simMerge=requests-error    the merge request list fails to load
 *   ?simMerge=target-error      a secondary account's Spaces fail to load
 *
 * The flags are read once at load (the router rewrites the URL during
 * startup) and kept for the tab's session so a reload keeps them.
 */
import {
  SIMULATOR_DISPLAY_NAME,
  SIMULATOR_EMAIL,
  SIMULATOR_USER_ID,
} from "./simulatorConfig"

export interface SimulatorAccount {
  /** The account switcher's slot id. */
  id: string
  uid: string
  email: string
  displayName: string
}

const STORAGE_KEY = "ditto-sim-accounts"
const MERGE_STORAGE_KEY = "ditto-sim-merge"

function readFlag(param: string, storageKey: string): string {
  if (typeof window === "undefined") return ""
  try {
    const value = new URLSearchParams(window.location.search).get(param)
    if (value !== null) {
      sessionStorage.setItem(storageKey, value)
      return value
    }
    return sessionStorage.getItem(storageKey) ?? ""
  } catch {
    return ""
  }
}

const ACCOUNTS_FLAG = readFlag("simAccounts", STORAGE_KEY)
const MERGE_FLAGS = new Set(
  readFlag("simMerge", MERGE_STORAGE_KEY)
    .split(",")
    .map((flag) => flag.trim())
    .filter(Boolean)
)

export const simulatorMultiAccount =
  ACCOUNTS_FLAG === "1" || ACCOUNTS_FLAG === "on" || ACCOUNTS_FLAG === "true"

export type SimulatorMergeFlag =
  | "incoming"
  | "blocked"
  | "failed"
  | "pre-move-failed"
  | "requests-error"
  | "target-error"
  | "private-chats"

export const simulatorMergeFlag = (flag: SimulatorMergeFlag): boolean =>
  MERGE_FLAGS.has(flag)

export const SIM_PRIMARY_ACCOUNT: SimulatorAccount = {
  id: "default",
  uid: SIMULATOR_USER_ID,
  email: SIMULATOR_EMAIL,
  displayName: SIMULATOR_DISPLAY_NAME,
}

/** A personal Gmail account with a Work Space, credits and connected apps. */
export const SIM_GMAIL_ACCOUNT: SimulatorAccount = {
  id: "sim-gmail",
  uid: "sim-user-002",
  email: "maya.rivera@example.com",
  displayName: "Maya Rivera",
}

/** An old studio account with only its personal Space. */
export const SIM_STUDIO_ACCOUNT: SimulatorAccount = {
  id: "sim-studio",
  uid: "sim-user-003",
  email: "maya@riveradesign.example",
  displayName: "Rivera Design",
}

/** Never signed in here; it asks to merge with ?simMerge=incoming. */
export const SIM_REMOTE_ACCOUNT: SimulatorAccount = {
  id: "",
  uid: "sim-user-009",
  email: "maya@oldagency.example",
  displayName: "Maya at Old Agency",
}

/** The other accounts signed in on this device (none unless ?simAccounts=1). */
export function simulatorSecondaryAccounts(): SimulatorAccount[] {
  return simulatorMultiAccount ? [SIM_GMAIL_ACCOUNT, SIM_STUDIO_ACCOUNT] : []
}

export function simulatorAccountBySlot(
  id: string
): SimulatorAccount | undefined {
  return simulatorSecondaryAccounts().find((account) => account.id === id)
}

export function simulatorAccountByUid(
  uid: string
): SimulatorAccount | undefined {
  return [
    SIM_PRIMARY_ACCOUNT,
    SIM_GMAIL_ACCOUNT,
    SIM_STUDIO_ACCOUNT,
    SIM_REMOTE_ACCOUNT,
  ].find((account) => account.uid === uid)
}

/** A Firebase-shaped user for a secondary account (enough for fetches). */
export function simulatorAccountUser(account: SimulatorAccount) {
  const token = `simulator-fake-token:${account.uid}`
  return {
    uid: account.uid,
    email: account.email,
    emailVerified: true,
    displayName: account.displayName,
    photoURL: null,
    isAnonymous: false,
    metadata: {},
    providerData: [],
    refreshToken: "",
    tenantId: null,
    delete: async () => {},
    getIdToken: async () => token,
    reload: async () => {},
    toJSON: () => ({ uid: account.uid, email: account.email }),
  }
}

/** Which simulated account a request acts as (the active one by default). */
export const SIMULATOR_UID_HEADER = "x-simulator-uid"
