import { isNewUserScenario } from "./simulatorScenario"
type SimulatorGoogleAccount = {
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
    | "gcpProjectId"
  >
> & {
  googleTokenId?: string | null
}

const initialGoogleStatus = (): SimulatorGoogleStatus => ({
  isConnected: !isNewUserScenario(),
  gmailEnabled: false,
  calendarEnabled: false,
  docsEnabled: false,
  sheetsEnabled: false,
  driveEnabled: false,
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

export const updateSimulatorGoogleStatus = (
  update: SimulatorGoogleSettingsUpdate
): SimulatorGoogleStatus => {
  const booleanKeys = [
    "gmailEnabled",
    "calendarEnabled",
    "docsEnabled",
    "sheetsEnabled",
    "driveEnabled",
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
