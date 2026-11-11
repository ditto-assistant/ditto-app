import { isNewUserScenario } from "./simulatorScenario"
export type SimulatorGoogleAccount = {
  id: string
  email: string
  givenName: string
  familyName: string
  nickname: string
  isPrimary: boolean
  connectedAt: string
}

export type SimulatorGoogleStatus = {
  isConnected: boolean
  gmailEnabled: boolean
  calendarEnabled: boolean
  docsEnabled: boolean
  sheetsEnabled: boolean
  driveEnabled: boolean
  homeEnabled: boolean
  gcpProjectId: string | null
  accounts: SimulatorGoogleAccount[]
}

type SimulatorGoogleSettingsUpdate = Partial<
  Pick<
    SimulatorGoogleStatus,
    | "gmailEnabled"
    | "calendarEnabled"
    | "docsEnabled"
    | "sheetsEnabled"
    | "driveEnabled"
    | "homeEnabled"
    | "gcpProjectId"
  >
> & {
  googleTokenId?: string | null
}

const initialGoogleStatus = (): SimulatorGoogleStatus => ({
  isConnected: !isNewUserScenario(),
  gmailEnabled: false,
  calendarEnabled:
    typeof window !== "undefined" &&
    new URLSearchParams(window.location.search).get("homeData") === "1",
  docsEnabled: false,
  sheetsEnabled: false,
  driveEnabled: false,
  homeEnabled: false,
  gcpProjectId: null,
  accounts: isNewUserScenario()
    ? []
    : [
        {
          id: "sim-google-primary",
          email: "maya@omniaura.ai",
          givenName: "Maya",
          familyName: "Rivera",
          nickname: "Work",
          isPrimary: true,
          connectedAt: "2026-07-01T12:00:00.000Z",
        },
      ],
})

let simulatorGoogleStatus = initialGoogleStatus()

const cloneGoogleStatus = (): SimulatorGoogleStatus => ({
  ...simulatorGoogleStatus,
  accounts: simulatorGoogleStatus.accounts.map((account) => ({ ...account })),
})

export const getSimulatorGoogleStatus = (): SimulatorGoogleStatus =>
  cloneGoogleStatus()

/**
 * Mark the mocked Google account connected, as a completed OAuth round trip
 * would. Real OAuth cannot run against the simulator, so this is how the
 * onboarding "chats connected" path — and its completion card — is driven
 * locally and in CI.
 */
export const connectSimulatorGoogle = (): SimulatorGoogleStatus => {
  simulatorGoogleStatus.isConnected = true
  if (simulatorGoogleStatus.accounts.length === 0) {
    simulatorGoogleStatus.accounts = [
      {
        id: "sim-google-primary",
        email: "maya@omniaura.ai",
        givenName: "Maya",
        familyName: "Rivera",
        nickname: "Work",
        isPrimary: true,
        connectedAt: "2026-07-01T12:00:00.000Z",
      },
    ]
  }
  return cloneGoogleStatus()
}

/** Link an account the way a finished "add account" OAuth round trip would. */
export const linkSimulatorGoogleAccount = (
  account: Omit<SimulatorGoogleAccount, "isPrimary">
): SimulatorGoogleAccount => {
  const existing = simulatorGoogleStatus.accounts.find(
    (candidate) => candidate.email === account.email
  )
  simulatorGoogleStatus.isConnected = true
  if (existing) return { ...existing }
  const linked = {
    ...account,
    isPrimary: simulatorGoogleStatus.accounts.length === 0,
  }
  simulatorGoogleStatus.accounts = [...simulatorGoogleStatus.accounts, linked]
  return { ...linked }
}

export const renameSimulatorGoogleAccount = (
  id: string,
  nickname: string
): SimulatorGoogleAccount | null => {
  const account = simulatorGoogleStatus.accounts.find(
    (candidate) => candidate.id === id
  )
  if (!account) return null
  account.nickname = nickname
  return { ...account }
}

/** Unlink an account; the next one becomes primary, none left disconnects. */
export const removeSimulatorGoogleAccount = (id: string): boolean => {
  const before = simulatorGoogleStatus.accounts
  const remaining = before.filter((account) => account.id !== id)
  if (remaining.length === before.length) return false
  if (remaining.length > 0 && !remaining.some((account) => account.isPrimary)) {
    remaining[0] = { ...remaining[0], isPrimary: true }
  }
  simulatorGoogleStatus.accounts = remaining
  simulatorGoogleStatus.isConnected = remaining.length > 0
  return true
}

export const updateSimulatorGoogleStatus = (
  update: SimulatorGoogleSettingsUpdate
): SimulatorGoogleStatus => {
  const booleanKeys = [
    "gmailEnabled",
    "calendarEnabled",
    "docsEnabled",
    "sheetsEnabled",
    "driveEnabled",
    "homeEnabled",
  ] as const

  for (const key of booleanKeys) {
    if (typeof update[key] === "boolean") {
      simulatorGoogleStatus[key] = update[key]
    }
  }

  if (update.gcpProjectId === null || typeof update.gcpProjectId === "string") {
    simulatorGoogleStatus.gcpProjectId = update.gcpProjectId
  }

  if (typeof update.googleTokenId === "string") {
    simulatorGoogleStatus.accounts = simulatorGoogleStatus.accounts.map(
      (account) => ({
        ...account,
        isPrimary: account.id === update.googleTokenId,
      })
    )
  }

  return cloneGoogleStatus()
}
