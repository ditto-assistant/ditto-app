import { createMemo, createSignal, onCleanup } from "solid-js"
import { createStore } from "solid-js/store"
import type { SettingsAppStatus } from "@/components/modals/Settings/SettingsAppShell"
import type { OAuthGrant } from "@/api/oauth"
import {
  clearSimulatorOverride,
  setSimulatorOverride,
} from "@/simulator/simulatorOverrides"
import { createTimeline } from "../../timeline"

export type Account = {
  id: string
  label: string
  default: boolean
  readOnly: boolean
}
export type App = {
  id: string
  name: string
  description: string
  category: string
  logo: string
  status: SettingsAppStatus
  accounts: Account[]
  chat?: boolean
  tools?: boolean
  unavailable?: string
  paused?: boolean
  oauth?: OAuthGrant
  categories?: string[]
}
const account = (
  id: string,
  label: string,
  isDefault = true,
  readOnly = false
): Account => ({ id, label, default: isDefault, readOnly })
// Design fixtures, not a claim about a person's rollout flags or real accounts.
export const apps: App[] = [
  {
    id: "outlook",
    name: "Outlook",
    description: "Email and calendars from Microsoft.",
    category: "Email",
    categories: ["Email", "Calendar"],
    logo: "outlook",
    status: "available",
    accounts: [],
    tools: true,
  },
  {
    id: "resend",
    name: "Resend",
    description: "An API for sending emails.",
    category: "Email",
    categories: ["Email", "Transactional email", "Developer tools"],
    logo: "resend",
    status: "available",
    accounts: [],
    tools: true,
  },
  {
    id: "groupme",
    name: "GroupMe",
    description: "Bring your group conversations into Ditto.",
    category: "Communication",
    logo: "groupme",
    status: "available",
    accounts: [],
    chat: true,
    tools: true,
  },
  {
    id: "dittobench",
    name: "DittoBench",
    description: "Subnet 118 · Sign in with Ditto",
    category: "Developer tools",
    logo: "",
    status: "connected",
    accounts: [account("dittobench-demo", "Ditto authorization")],
    oauth: {
      id: "demo-dittobench-grant",
      clientId: "demo-dittobench-client",
      name: "DittoBench",
      agentId: null,
      agentIds: [],
      scope: "openid profile",
      authorizationExpiresAt: null,
      createdAt: new Date("2026-10-21T00:00:00Z"),
      lastUsedAt: null,
      revokedAt: null,
    },
  },
  {
    id: "google",
    name: "Google Workspace",
    description: "Gmail, Calendar, Drive, Docs and Sheets.",
    category: "Productivity",
    categories: [
      "Productivity",
      "Email",
      "Calendar",
      "Documents",
      "Spreadsheets",
      "File management & storage",
    ],
    logo: "google",
    status: "connected",
    accounts: [account("personal", "Personal"), account("work", "Work", false)],
    tools: true,
  },
  {
    id: "telegram",
    name: "Telegram",
    description: "Read your chats and work with messages.",
    category: "Communication",
    logo: "telegram",
    status: "connected",
    accounts: [account("telegram-demo", "Personal Telegram")],
    chat: true,
    tools: true,
  },
  {
    id: "slack",
    name: "Slack",
    description: "Reconnect your workspace to resume updates.",
    category: "Communication",
    logo: "slack",
    status: "attention",
    accounts: [account("slack-demo", "Example workspace")],
    chat: true,
    tools: true,
  },
  {
    id: "teamsnap",
    name: "TeamSnap Classic",
    description: "Teams, schedules and Classic discussions.",
    category: "Sports",
    logo: "teamsnap",
    status: "connected",
    accounts: [account("coaching", "Coaching", true, true)],
    tools: true,
  },
  {
    id: "github",
    name: "GitHub",
    description: "Let Ditto Code work on chosen repositories.",
    category: "Developer tools",
    logo: "github",
    status: "available",
    accounts: [],
    tools: true,
  },
  {
    id: "whatsapp",
    name: "WhatsApp",
    description: "Connect your chats with a phone pairing.",
    category: "Communication",
    logo: "whatsapp",
    status: "available",
    accounts: [],
    chat: true,
    tools: true,
  },
  {
    id: "discord",
    name: "Discord",
    description: "Chat history and a separate Ditto bot.",
    category: "Communication",
    logo: "discord",
    status: "available",
    accounts: [],
    chat: true,
  },
  {
    id: "google-legacy",
    name: "Google Workspace (legacy)",
    description: "Manage the older Google connection.",
    category: "Productivity",
    logo: "google",
    status: "connected",
    accounts: [account("legacy", "Old Google account")],
    tools: true,
  },
  {
    id: "paused",
    name: "Paused app",
    description: "Existing access can still be removed.",
    category: "Productivity",
    logo: "",
    status: "attention",
    accounts: [account("paused", "Existing account")],
    paused: true,
  },
  {
    id: "teamsnap-one",
    name: "TeamSnap ONE",
    description: "Separate from TeamSnap Classic.",
    category: "Sports",
    logo: "teamsnap",
    status: "coming-soon",
    accounts: [],
    unavailable:
      "Not available in Ditto yet. Support for TeamSnap ONE is being confirmed.",
  },
]
export function createScenario() {
  const [state, setState] = createStore({
    preset: "mixed",
    chatEnabled: true,
    phase: "ready",
  })
  const [records, setRecords] = createStore<App[]>(structuredClone(apps))
  const [oauthReceipt, setOAuthReceipt] = createSignal<App>()
  const visible = createMemo(() =>
    records
      .filter(
        (app) =>
          !app.oauth || (state.preset === "oauth" && !app.oauth.revokedAt)
      )
      .filter(
        (app) =>
          state.preset !== "empty" ||
          (app.id !== "google-legacy" && !app.paused)
      )
      .map((app) =>
        state.preset === "empty"
          ? {
              ...app,
              accounts: [],
              status: app.unavailable
                ? ("coming-soon" as const)
                : ("available" as const),
            }
          : app
      )
      .filter(
        (app) => state.chatEnabled || !app.chat || app.accounts.length > 0
      )
  )
  const [notice, setNotice] = createSignal("")
  const timeline = createTimeline({
    reset: () => {
      setState("phase", "ready")
      setNotice("")
    },
    steps: [
      { at: 600, run: () => setState("phase", "loading") },
      { at: 1800, run: () => setState("phase", "error") },
      { at: 4000, run: () => setState("phase", "ready") },
    ],
  })
  // Today uses the shipped catalog with our nativeApps fixture. Suppress the
  // unrelated simulator demo catalogs. Overrides stay inside simulator memory.
  const matchers = [/\/composio\/apps(?:\?|$)/, /\/connected-apps(?:\?|$)/]
  setSimulatorOverride(matchers[0], {
    status: 200,
    method: "GET",
    body: {
      apps: [],
      total: 0,
      categories: [
        "Communication",
        "Productivity",
        "Sports",
        "Developer tools",
      ],
    },
  })
  setSimulatorOverride(matchers[1], {
    status: 200,
    method: "GET",
    body: { apps: [] },
  })
  onCleanup(() => matchers.forEach(clearSimulatorOverride))
  return {
    state,
    setState,
    apps: visible,
    oauthReceipt,
    selectScenario: (preset: string) => {
      setState("preset", preset)
      setRecords(structuredClone(apps))
      setOAuthReceipt(undefined)
      setNotice("")
    },
    timeline,
    notice,
    setNotice,
    revokeOAuth: (id: string) => {
      const app = records.find((item) => item.id === id)
      if (!app?.oauth) return
      const revokedAt = new Date()
      setOAuthReceipt({
        ...app,
        accounts: [],
        oauth: { ...app.oauth, revokedAt },
      })
      setRecords((item) => item.id === id, "oauth", "revokedAt", revokedAt)
      setNotice(
        `${app.name} demo authorization disconnected. No live access was changed.`
      )
    },
    makeDefault: (id: string, accountId: string) =>
      setRecords(
        (app) => app.id === id,
        "accounts",
        (list) =>
          list.map((item) => ({ ...item, default: item.id === accountId }))
      ),
    disconnect: (id: string, accountId: string) => {
      setRecords(
        (app) => app.id === id,
        "accounts",
        (list) => list.filter((item) => item.id !== accountId)
      )
      setNotice("Demo account disconnected. No provider was contacted.")
    },
    rename: (id: string, accountId: string, label: string) =>
      setRecords(
        (app) => app.id === id,
        "accounts",
        (item) => item.id === accountId,
        "label",
        label
      ),
  }
}
export type Scenario = ReturnType<typeof createScenario>
