import { lazy } from "solid-js"
import type { SettingsSurfaceTab } from "@/hooks/useHomeScreen"

/**
 * Each settings page loads its own code. Importing them all from Settings.tsx
 * meant opening any one page first ran the code of every other page.
 *
 * Import this module with `import()` outside Settings: its list of what each
 * page needs would otherwise add 7 KB to the app's startup download.
 */
export const AboutTabContent = lazy(() => import("./AboutTabContent"))
export const AccountTabContent = lazy(() => import("./AccountTabContent"))
export const AgentsSurface = lazy(
  () => import("@/components/shell/AgentsSurface")
)
export const AppsTabContent = lazy(() => import("./AppsTabContent"))
export const ArchivedTabContent = lazy(() => import("./ArchivedTabContent"))
export const ConsolesTabContent = lazy(() => import("./ConsolesTabContent"))
export const DevTabContent = lazy(() => import("./DevTabContent"))
export const DittoCodeTabContent = lazy(() => import("./DittoCodeTabContent"))
export const EmailSequencesTabContent = lazy(
  () => import("./EmailSequencesTabContent")
)
export const FeedbackTabContent = lazy(() => import("./FeedbackTabContent"))
export const FriendsTabContent = lazy(() => import("./FriendsTabContent"))
export const ImportTabContent = lazy(() => import("./ImportTabContent"))
export const InstructionExtensionsSection = lazy(
  () => import("./InstructionExtensionsSection")
)
export const KeyboardShortcutsTabContent = lazy(
  () => import("./KeyboardShortcutsTabContent")
)
export const KnowledgeGraphsTabContent = lazy(
  () => import("./KnowledgeGraphsTabContent")
)
export const LauncherTabContent = lazy(() => import("./LauncherTabContent"))
export const LocalComputerTabContent = lazy(
  () => import("./LocalComputerTabContent")
)
export const MCPKeysTabContent = lazy(() => import("./MCPKeysTabContent"))
export const MCPServersTabContent = lazy(() => import("./MCPServersTabContent"))
export const ModelPreferencesModal = lazy(
  () => import("@/components/model-preferences/ModelPreferencesModal")
)
export const NotificationsTabContent = lazy(
  () => import("./NotificationsTabContent")
)
export const PassportTabContent = lazy(() => import("./PassportTabContent"))
export const PreferencesTabContent = lazy(
  () => import("./PreferencesTabContent")
)
export const ReceiptsTabContent = lazy(() => import("./ReceiptsTabContent"))
export const ReferralsTabContent = lazy(() => import("./ReferralsTabContent"))
export const SecretsTabContent = lazy(() => import("./SecretsTabContent"))
export const SecurityKeysTabContent = lazy(
  () => import("./SecurityKeysTabContent")
)
export const SkillsTabContent = lazy(() => import("./SkillsTabContent"))
export const SovereignMemorySection = lazy(
  () => import("./SovereignMemoryPanel"),
  { export: "SovereignMemorySection" }
)
export const StandingApprovalsTabContent = lazy(
  () => import("./StandingApprovalsTabContent")
)
export const StorageTabContent = lazy(() => import("./StorageTabContent"))
export const TeleportTabContent = lazy(() => import("./TeleportTabContent"))
export const UsageTabContent = lazy(() => import("./UsageTabContent"))
export const VaultSecrets = lazy(
  () => import("@/components/sovereign/VaultSecrets"),
  { export: "VaultSecrets" }
)
export const VoiceSettingsContent = lazy(() => import("./VoiceSettingsContent"))
export const WorkflowsSurface = lazy(
  () => import("@/components/workflows/WorkflowsSurface")
)
export const MergeSettingsGroups = lazy(
  () => import("@/components/merge/MergeSettingsGroups")
)

const pages: Record<SettingsSurfaceTab, { preload: () => Promise<unknown> }[]> =
  {
    general: [AccountTabContent],
    preferences: [PreferencesTabContent],
    instructions: [InstructionExtensionsSection],
    skills: [SkillsTabContent],
    keyboard: [KeyboardShortcutsTabContent],
    notifications: [NotificationsTabContent],
    friends: [FriendsTabContent],
    groups: [KnowledgeGraphsTabContent],
    usage: [UsageTabContent],
    receipts: [ReceiptsTabContent],
    referrals: [ReferralsTabContent],
    feedback: [FeedbackTabContent],
    apps: [AppsTabContent],
    agents: [AgentsSurface],
    workflows: [WorkflowsSurface],
    "email-sequences": [EmailSequencesTabContent],
    archived: [ArchivedTabContent],
    "ditto-code": [DittoCodeTabContent],
    "local-computer": [LocalComputerTabContent],
    launcher: [LauncherTabContent],
    models: [ModelPreferencesModal],
    voice: [VoiceSettingsContent],
    storage: [StorageTabContent],
    mcp: [MCPServersTabContent],
    "ditto-mcp": [MCPKeysTabContent],
    security: [SovereignMemorySection, KnowledgeGraphsTabContent],
    approvals: [StandingApprovalsTabContent],
    "security-keys": [SecurityKeysTabContent],
    secrets: [VaultSecrets, SecretsTabContent],
    consoles: [ConsolesTabContent],
    import: [ImportTabContent],
    passport: [PassportTabContent],
    teleport: [TeleportTabContent],
    dev: [DevTabContent],
    about: [AboutTabContent],
    danger: [MergeSettingsGroups],
  }

/**
 * Start loading one page's code. A failure is left for the page itself: the
 * loader forgets a rejected import, so rendering the page tries again.
 */
export function preloadSettingsPage(tab: SettingsSurfaceTab): Promise<void> {
  return Promise.all(pages[tab].map((page) => page.preload())).then(
    () => {},
    () => {}
  )
}

/** Every page, for loading them one at a time while the app is idle. */
export const settingsPageTabs = Object.keys(pages) as SettingsSurfaceTab[]
