import {
  AlertTriangle,
  AtSign,
  Check,
  Copy,
  Download,
  FolderGit2,
  Link,
  Loader2,
  Lock,
  MessageSquare,
  Plus,
  Search,
  Server,
  Trash2,
  Unlink,
} from "lucide-solid"
import {
  Component,
  createEffect,
  createMemo,
  createResource,
  createSignal,
  For,
  type ParentComponent,
  Show,
} from "solid-js"
import { createStore, reconcile } from "solid-js/store"
import { SiGithub, SiSlack } from "@/lib/brand-icons"
import {
  type AppInfo,
  GOOGLE_APP_ICONS,
  GOOGLE_APPS,
} from "@/components/apps/GoogleIcons"
import AppIcon from "@/components/apps/AppIcon"
import AppCatalog, { type NativeCatalogApp } from "@/components/apps/AppCatalog"
import { isNativeAppVisible } from "@/components/apps/nativeAppVisibility"
import { listConnections } from "@/api/connectors"
import { BASE_URL } from "@/firebaseConfig"
import { copyTextToClipboard } from "@/lib/clipboard"
import { Badge } from "@/components/ui/badge"
import { Button } from "@/components/ui/button"
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card"
import AppSpendingGrants from "@/components/modals/Settings/AppSpendingGrants"
import AppDataSharing from "@/components/modals/Settings/AppDataSharing"
import CrossAppInterop from "@/components/modals/Settings/CrossAppInterop"
import { GitHubLinkedAccounts } from "@/components/modals/Settings/GitHubLinkedAccounts"
import { Input } from "@/components/ui/input"
import { Skeleton } from "@/components/ui/skeleton"
import { Switch } from "@/components/ui/switch"
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog"
import { useConfirmationDialog } from "@/hooks/useConfirmationDialog"
import {
  useDisconnectAllGoogleAccounts,
  useDisconnectGoogleAccount,
  useGoogleStatus,
  useUpdateGoogleAccount,
  useUpdateGoogleSettings,
} from "@/hooks/useGoogleApps"
import {
  useGitHubOAuth,
  useGitHubRepos,
  useGitHubStatus,
} from "@/hooks/useGitHub"
import { useGitHubToolPreferences } from "@/hooks/useGitHubToolPreferences"
import {
  useSlackOAuth,
  useSlackStatus,
  useUpdateSlackInstall,
} from "@/hooks/useSlack"
import { useDiscordOAuth, useDiscordStatus } from "@/hooks/useDiscord"
import { useFeature, useFeatures } from "@/hooks/useFeatures"
import { FLAG_DISCORD, FLAG_SLACK } from "@/api/features"
import { useCodeModePreference } from "@/hooks/useCodeModePreference"
import { useGoogleOAuth } from "@/hooks/useGoogleOAuth"
import {
  useAcceptAppInvite,
  useMyAppInvites,
  useStoreApps,
} from "@/hooks/useAppStore"
import { msg, Plural, T, useT, Var } from "@/i18n"
import { track } from "@/lib/analytics"
import { cn } from "@/lib/utils"
import { useAccessibleKnowledgeGraphs } from "@/hooks/useAccessibleKnowledgeGraphs"
import { useAuth } from "@/hooks/useAuth"
import { setSettingsSurfaceTab } from "@/hooks/useHomeScreen"
import { knowledgeGraphLabel } from "@/api/accessibleKnowledgeGraphs"
import { hasErrorStatus } from "@/types/errors"
import { ToolAccessMatrix } from "@/components/automations/ToolAccessMatrix"
import { useAutomationTools } from "@/hooks/useAutomations"
import type { GoogleAccount } from "@/api/apps"
import type { GitHubRepo } from "@/api/github"
import type { SlackInstall, SlackInstallSettings } from "@/api/slack"
import type { DiscordInstall } from "@/api/discord"

type ResettableQuery<D> = {
  isSuccess: boolean
  data?: D
  error?: unknown
}

// Keep a settled same-user query value in an effect-owned signal. Reading a
// Solid Query resource from a render memo can suspend the whole Settings tab
// during a reset, replacing open native connection forms and their scroll.
// A successful empty response replaces the retained value; auth loss/change and
// explicit auth failures clear it so data cannot cross accounts.
function useRetainedQueryData<D>(query: ResettableQuery<D>) {
  const { user } = useAuth()
  const [value, setValue] = createSignal<D>()
  let uid = user()?.uid
  let lastData: D | undefined
  let dataUID = uid
  createEffect(() => {
    const nextUID = user()?.uid
    const error = query.error
    const data = query.isSuccess && nextUID ? query.data : undefined
    if (!nextUID || nextUID !== uid) {
      uid = nextUID
      setValue(undefined)
    }
    if (!nextUID) return
    if (hasErrorStatus(error, 401) || hasErrorStatus(error, 403)) {
      setValue(undefined)
      return
    }
    if (data === undefined || (data === lastData && nextUID !== dataUID)) return
    lastData = data
    dataUID = nextUID
    setValue(() => data)
  })
  return value
}

const AppCard: Component<{
  app: AppInfo
  enabled: boolean
  isConnected: boolean
  onToggle: (enabled: boolean) => void
}> = (props) => {
  const t = useT()
  const IconComponent = GOOGLE_APP_ICONS[props.app.id]

  return (
    <div
      class={cn(
        "flex items-center justify-between rounded-lg border p-3 transition-colors",
        props.enabled && props.isConnected
          ? "border-primary/30 bg-primary/5"
          : "border-border"
      )}
    >
      <div class="flex items-center gap-3 min-w-0">
        <div class="h-10 w-10 rounded-lg bg-muted/50 flex items-center justify-center flex-shrink-0">
          {IconComponent && <IconComponent size={28} />}
        </div>
        <div class="min-w-0">
          <div class="flex items-center gap-2">
            <span class="text-sm font-medium">{props.app.name}</span>
            <span class="text-xs text-muted-foreground">
              <T>
                <Var>{props.app.toolCount}</Var> tools
              </T>
            </span>
            <Show when={props.app.id === "docs"}>
              <Badge variant="secondary" class="px-1.5 py-0 text-[10px]">
                DOCX
              </Badge>
            </Show>
          </div>
          <p class="text-xs text-muted-foreground mt-0.5 truncate">
            {t(props.app.description)}
          </p>
        </div>
      </div>
      <Switch
        checked={props.enabled}
        onChange={props.onToggle}
        disabled={!props.isConnected}
        aria-label={t(msg("Toggle {{name}}"), { name: props.app.name })}
        class="ml-3 flex-shrink-0"
      />
    </div>
  )
}

const ConnectedAccountRow: Component<{
  account: GoogleAccount
  onMakeActive: () => void
  onSaveNickname: (nickname: string) => void
  onDisconnect: () => void
  isUpdating: boolean
  isSavingNickname: boolean
  isDisconnecting: boolean
}> = (props) => {
  const t = useT()
  const [nickname, setNickname] = createSignal(props.account.nickname)

  createEffect(() => {
    setNickname(props.account.nickname)
  })

  const displayName = createMemo(() => {
    const fullName = [props.account.givenName, props.account.familyName]
      .filter(Boolean)
      .join(" ")
      .trim()
    return props.account.nickname || fullName || props.account.email
  })

  const nicknameDirty = createMemo(
    () => nickname().trim() !== (props.account.nickname || "")
  )

  return (
    <div class="flex items-start justify-between gap-3 py-3">
      <div class="flex items-start gap-2 min-w-0 flex-1">
        <Link class="h-4 w-4 text-green-500 flex-shrink-0" />
        <div class="min-w-0 flex-1 space-y-2">
          <div class="flex flex-wrap items-center gap-2">
            <span class="text-sm font-medium truncate max-w-full">
              {displayName()}
            </span>
            <Show when={props.account.isPrimary}>
              <Badge variant="default" class="text-[10px] px-1.5 py-0 gap-1">
                <Check class="h-3 w-3" />
                <T>Primary</T>
              </Badge>
            </Show>
          </div>
          <p class="text-xs text-muted-foreground truncate">
            {props.account.email}
          </p>
          <div class="flex flex-col sm:flex-row gap-2 sm:items-center">
            <Input
              value={nickname()}
              onInput={(event) => setNickname(event.currentTarget.value)}
              placeholder={t(msg("Nickname (e.g. Work or Personal)"))}
              aria-label={t(msg("Nickname for {{email}}"), {
                email: props.account.email,
              })}
              class="h-8 text-xs"
            />
            <Button
              variant="outline"
              size="sm"
              class="h-8 px-2 text-xs"
              onClick={() => props.onSaveNickname(nickname().trim())}
              disabled={!nicknameDirty() || props.isSavingNickname}
            >
              <T>Save Nickname</T>
            </Button>
          </div>
        </div>
      </div>
      <div class="flex items-center gap-1 flex-shrink-0 pt-0.5">
        <Show when={!props.account.isPrimary}>
          <Button
            variant="outline"
            size="sm"
            class="h-7 px-2 text-xs"
            onClick={props.onMakeActive}
            disabled={props.isUpdating}
          >
            <T>Use This Account</T>
          </Button>
        </Show>
        <Button
          variant="ghost"
          size="sm"
          class="h-7 w-7 p-0 text-muted-foreground hover:text-destructive"
          onClick={props.onDisconnect}
          disabled={props.isDisconnecting}
          aria-label={t(msg("Disconnect {{email}}"), {
            email: props.account.email,
          })}
        >
          <Trash2 class="h-3.5 w-3.5" />
        </Button>
      </div>
    </div>
  )
}

// ===== invitee section: tryout invites addressed to me =====
const MyInvites: Component = () => {
  const invites = useMyAppInvites()
  const accept = useAcceptAppInvite()
  const invitesData = useRetainedQueryData(invites)
  const [retainedList, setList] = createStore<
    NonNullable<typeof invites.data>["invites"]
  >([])
  const list = () => retainedList
  createEffect(() =>
    setList(reconcile(invitesData()?.invites ?? [], { key: "token" }))
  )
  return (
    <Show when={list().length > 0}>
      <Card>
        <CardContent class="pt-6">
          <section class="space-y-3">
            <div>
              <h3 class="text-sm font-semibold">
                <T>App invitations</T>
              </h3>
              <p class="text-xs text-muted-foreground">
                <T>
                  Apps that invited you to try them. Accepting gives the app its
                  own isolated memory for you. It must ask separately before
                  touching your main memory.
                </T>
              </p>
            </div>
            <For each={list()}>
              {(inv) => (
                <div class="flex items-center gap-3 rounded-lg border border-border p-3">
                  <AppIcon url={inv.iconUrl} alt={inv.appName} />
                  <div class="min-w-0 flex-1">
                    <div class="truncate text-sm font-medium">
                      {inv.appName || inv.appId}
                    </div>
                    <Show when={inv.adminEmail}>
                      <div class="truncate text-xs text-muted-foreground">
                        <T>
                          Invited by <Var>{inv.adminEmail}</Var>
                        </T>
                      </div>
                    </Show>
                  </div>
                  <Button
                    size="sm"
                    disabled={accept.isPending}
                    onClick={() => accept.mutate(inv.token)}
                  >
                    <T>Accept</T>
                  </Button>
                </div>
              )}
            </For>
          </section>
        </CardContent>
      </Card>
    </Show>
  )
}

// ===== discover: public store catalog =====
const DiscoverApps: Component = () => {
  const apps = useStoreApps()
  const appsData = useRetainedQueryData(apps)
  const [retainedList, setList] = createStore<
    NonNullable<typeof apps.data>["apps"]
  >([])
  const list = () => retainedList
  createEffect(() =>
    setList(reconcile(appsData()?.apps ?? [], { key: "appId" }))
  )
  return (
    <section class="space-y-3">
      <div>
        <h3 class="text-sm font-semibold">
          <T>First-party Ditto apps</T>
        </h3>
        <p class="text-xs text-muted-foreground">
          <T>Built by Ditto and approved apps that use isolated memory.</T>
        </p>
      </div>
      <Show
        when={list().length > 0}
        fallback={
          <p class="text-sm text-muted-foreground">
            <T>No apps published yet.</T>
          </p>
        }
      >
        <div class="grid gap-2 sm:grid-cols-2">
          <For each={list()}>
            {(app) => (
              <div class="flex items-start gap-3 rounded-lg border border-border p-3">
                <AppIcon url={app.iconUrl} alt={app.name} />
                <div class="min-w-0">
                  <div class="truncate text-sm font-medium">{app.name}</div>
                  <Show when={app.tagline}>
                    <div class="truncate text-xs text-muted-foreground">
                      {app.tagline}
                    </div>
                  </Show>
                </div>
              </div>
            )}
          </For>
        </div>
      </Show>
    </section>
  )
}

const UnifiedAppsCatalog: Component<{
  hasLegacyGoogle: boolean
  onManageGitHub: () => void
  onManageGoogle: () => void
  onComposioGoogleConnected: () => void
}> = (props) => {
  const github = useGitHubStatus()
  const slack = useSlackStatus()
  const discord = useDiscordStatus()
  const features = useFeatures()
  const githubData = useRetainedQueryData(github)
  const slackData = useRetainedQueryData(slack)
  const discordData = useRetainedQueryData(discord)
  const featuresData = useRetainedQueryData(features)
  const [connectionsResource] = createResource(async () => {
    const result = await listConnections()
    if (result.err) return []
    return result.ok
  })
  const connectedProviders = createMemo(
    () =>
      new Set(
        (connectionsResource() ?? [])
          .filter((connection) => connection.status !== "disconnected")
          .map((connection) => connection.provider)
      )
  )
  const resolvedFeatures = createMemo<Record<string, boolean>>(
    () => featuresData()?.features ?? {}
  )
  const services = createMemo<NativeCatalogApp[]>(() =>
    [
      {
        slug: "whatsapp",
        name: "WhatsApp",
        description: "Connect your personal WhatsApp chats to Ditto memory.",
        categories: ["communication", "team chat"],
        logoKey: "whatsapp",
        connected: connectedProviders().has("whatsapp"),
        onManage: () => setSettingsSurfaceTab("connections"),
      },
      {
        slug: "slack",
        name: "Slack",
        description: "Chat with Ditto in Slack and sync workspace history.",
        categories: ["communication", "team chat"],
        logoKey: "slack",
        connected: slackData()?.connected ?? false,
        onManage: () => setSettingsSurfaceTab("connections"),
      },
      {
        slug: "discord",
        name: "Discord",
        description: "Add Ditto to a Discord server and sync conversations.",
        categories: ["communication", "team chat"],
        logoKey: "discord",
        connected: discordData()?.connected ?? false,
        onManage: () => setSettingsSurfaceTab("connections"),
      },
      {
        slug: "telegram",
        name: "Telegram",
        description: "Connect Telegram chats to Ditto memory.",
        categories: ["communication", "team chat"],
        logoKey: "telegram",
        connected: connectedProviders().has("telegram"),
        onManage: () => setSettingsSurfaceTab("connections"),
      },
      {
        slug: "github",
        name: "GitHub",
        description: "Let Ditto Code work in your repositories.",
        categories: ["developer tools"],
        connected: githubData()?.connected ?? false,
        onManage: props.onManageGitHub,
      },
      ...(props.hasLegacyGoogle
        ? [
            {
              slug: "google",
              name: "Google Workspace",
              description:
                "Manage the Google account used by Ditto's legacy Workspace tools.",
              categories: ["productivity", "file management & storage"],
              logoKey: "google",
              connected: true,
              onManage: props.onManageGoogle,
            },
          ]
        : []),
    ].filter((app) => isNativeAppVisible(app.slug, resolvedFeatures()))
  )
  const [nativeApps, setNativeApps] = createStore<NativeCatalogApp[]>([])
  createEffect(() => setNativeApps(reconcile(services(), { key: "slug" })))

  return (
    <AppCatalog
      nativeApps={nativeApps}
      onComposioGoogleConnected={
        props.hasLegacyGoogle ? props.onComposioGoogleConnected : undefined
      }
    />
  )
}

const AppsTabContent: Component = () => {
  const t = useT()
  const googleStatus = useGoogleStatus()
  const updateSettings = useUpdateGoogleSettings()
  const updateAccount = useUpdateGoogleAccount()
  const disconnectAccount = useDisconnectGoogleAccount()
  const disconnectAllGoogleAccounts = useDisconnectAllGoogleAccounts()
  const { connect, isConnecting } = useGoogleOAuth()
  const { showConfirmationDialog } = useConfirmationDialog()
  const googleStatusData = useRetainedQueryData(googleStatus)
  const [accounts, setAccounts] = createStore<GoogleAccount[]>([])
  const [managedNativeApp, setManagedNativeApp] = createSignal<
    "github" | "google"
  >()

  const status = () => googleStatusData() ?? null
  createEffect(() => {
    setAccounts(reconcile(status()?.accounts ?? [], { key: "id" }))
  })

  const activeCount = createMemo(() => {
    const s = status()
    if (!s) return 0
    let count = 0
    if (s.gmailEnabled) count++
    if (s.calendarEnabled) count++
    if (s.docsEnabled) count++
    if (s.sheetsEnabled) count++
    if (s.driveEnabled) count++
    return count
  })

  const handleToggle = (app: AppInfo, enabled: boolean) => {
    track("apps", { action: enabled ? "enable" : "disable", app: app.id })
    updateSettings.mutate({ [app.settingsKey]: enabled })
  }

  const handleDisconnect = (account: GoogleAccount) => {
    showConfirmationDialog({
      title: t(msg("Disconnect Google Account")),
      content: t(
        msg(
          "Disconnect {{email}}? All Google app tools will stop working until you reconnect."
        ),
        { email: account.email }
      ),
      confirmLabel: t(msg("Disconnect")),
      cancelLabel: t(msg("Cancel")),
      onConfirm: () => {
        track("apps", { action: "disconnect", email: account.email })
        disconnectAccount.mutate(account.id)
      },
      variant: "destructive",
    })
  }

  const recommendLegacyGoogleDisconnect = () => {
    const accounts: GoogleAccount[] = status()?.accounts ?? []
    if (accounts.length === 0) return

    showConfirmationDialog({
      title: t(
        accounts.length === 1
          ? msg("Disconnect your old Google Workspace connection?")
          : msg("Disconnect your old Google Workspace connections?")
      ),
      content: (
        <div class="space-y-2 text-sm text-muted-foreground">
          <p>
            <T>
              Your Google app is now connected through Apps. To avoid duplicate
              tools and account confusion, we recommend removing the old
              connection.
            </T>
          </p>
          <p>
            <Plural
              n={accounts.length}
              one="This will disconnect your legacy Google Workspace account."
              other="This will disconnect all {n} legacy Google Workspace accounts."
            />{" "}
            <T>
              It won&apos;t affect the Google app account you just connected.
            </T>
          </p>
        </div>
      ),
      confirmLabel: t(
        accounts.length === 1
          ? msg("Disconnect old connection")
          : msg("Disconnect old connections")
      ),
      cancelLabel: t(msg("Keep both")),
      variant: "destructive",
      onConfirm: () => {
        track("apps", {
          action: "disconnect_legacy_google_after_composio",
          count: accounts.length,
        })
        disconnectAllGoogleAccounts.mutate(
          accounts.map((account) => account.id)
        )
      },
    })
  }

  const handleMakeActive = (account: GoogleAccount) => {
    track("apps", { action: "select_google_account", email: account.email })
    updateSettings.mutate({ googleTokenId: account.id })
  }

  const handleSaveNickname = (account: GoogleAccount, nickname: string) => {
    track("apps", { action: "nickname_google_account", email: account.email })
    updateAccount.mutate({
      accountId: account.id,
      update: { nickname: nickname || null },
    })
  }

  const isAppEnabled = (app: AppInfo): boolean => {
    const s = status()
    if (!s) return false
    return s[app.settingsKey] as boolean
  }

  return (
    <div class="settings-apps-content space-y-6 p-4">
      <UnifiedAppsCatalog
        hasLegacyGoogle={accounts.length > 0}
        onManageGitHub={() => setManagedNativeApp("github")}
        onManageGoogle={() => setManagedNativeApp("google")}
        onComposioGoogleConnected={recommendLegacyGoogleDisconnect}
      />

      {/* Code Mode is the best way to use a large connected catalog. */}
      <CodeModeSection />

      <AppSpendingGrants />

      {/* App data sharing (Ditto memory access requests + grants) */}
      <Card>
        <CardContent class="pt-6">
          <AppDataSharing />
        </CardContent>
      </Card>

      {/* Cross-app interop: let one app read another app's graph */}
      <Card>
        <CardContent class="pt-6">
          <CrossAppInterop />
        </CardContent>
      </Card>

      {/* Tryout invites addressed to me */}
      <MyInvites />

      {/* Discover public apps */}
      <Card>
        <CardContent class="pt-6">
          <DiscoverApps />
        </CardContent>
      </Card>

      {/* Existing first-party Google connections stay manageable, but new
          Google discovery and connections use the Composio catalog above. */}
      <Dialog
        open={managedNativeApp() === "google"}
        onOpenChange={(open) => !open && setManagedNativeApp()}
      >
        <DialogContent class="max-h-[85vh] max-w-3xl overflow-y-auto">
          <DialogHeader>
            <DialogTitle>
              <T>Google Workspace</T>
            </DialogTitle>
            <DialogDescription>
              <T>
                Manage the Google account used by Ditto&apos;s legacy Workspace
                tools.
              </T>
            </DialogDescription>
          </DialogHeader>
          <div class="space-y-4">
            {/* Connected Accounts */}
            <Card>
              <CardHeader>
                <div class="flex items-center justify-between">
                  <CardTitle class="text-base">
                    <T>Google Accounts</T>
                  </CardTitle>
                  <Button
                    variant="outline"
                    size="sm"
                    onClick={() => {
                      track("apps", { action: "connect_google" })
                      connect()
                    }}
                    disabled={isConnecting()}
                  >
                    <Plus class="h-4 w-4 mr-1" />
                    {isConnecting() ? <T>Connecting...</T> : <T>Add Account</T>}
                  </Button>
                </div>
              </CardHeader>
              <CardContent>
                <div
                  role="note"
                  aria-label={t(msg("Google verification notice"))}
                  class="mb-4 flex gap-3 rounded-lg border border-amber-500/30 bg-amber-500/10 p-3"
                >
                  <AlertTriangle class="mt-0.5 h-4 w-4 shrink-0 text-amber-600 dark:text-amber-400" />
                  <div class="space-y-1">
                    <p class="text-xs font-medium text-foreground">
                      <T>Google verification is in progress</T>
                    </p>
                    <p class="text-xs leading-relaxed text-muted-foreground">
                      <T>
                        Google has not yet approved Ditto for expanded Workspace
                        access. Full Drive access requires additional
                        verification and a security audit. The broader Gmail
                        access we're working toward does too. Until that review
                        is complete, Google may show an “unverified app” warning
                        when you connect. This review is common for apps
                        requesting broad account permissions; please review the
                        permissions Google shows before continuing.
                      </T>
                    </p>
                  </div>
                </div>
                <p class="text-xs text-muted-foreground mb-3">
                  <T>
                    Ditto uses the primary account for Google Workspace tools.
                    Add multiple accounts, then choose which one should power
                    Gmail, Calendar, Docs, Sheets, and Drive actions. You can
                    also save a nickname like Work or Personal to make account
                    selection clearer.
                  </T>
                </p>
                <Show
                  when={status() !== null || googleStatus.isError}
                  fallback={
                    <div class="space-y-2">
                      <Skeleton class="h-8 w-full" />
                      <Skeleton class="h-8 w-full" />
                    </div>
                  }
                >
                  <Show
                    when={accounts.length > 0}
                    fallback={
                      <Show
                        when={!(googleStatus.isError && !status())}
                        fallback={
                          <div class="space-y-2" role="alert">
                            <p class="text-sm text-destructive">
                              <T>
                                We couldn&apos;t check your Google connection.
                              </T>
                            </p>
                            <Button
                              onClick={() => void googleStatus.refetch()}
                              variant="outline"
                              size="sm"
                            >
                              <T>Try again</T>
                            </Button>
                          </div>
                        }
                      >
                        <div class="text-center py-6">
                          <Unlink class="h-8 w-8 mx-auto mb-2 text-muted-foreground opacity-40" />
                          <p class="text-sm text-muted-foreground">
                            <T>No Google accounts connected</T>
                          </p>
                          <p class="text-xs text-muted-foreground mt-1">
                            <T>
                              Connect your Google account to enable Workspace
                              apps
                            </T>
                          </p>
                        </div>
                      </Show>
                    }
                  >
                    <div class="divide-y divide-border">
                      <For each={accounts}>
                        {(account) => (
                          <ConnectedAccountRow
                            account={account}
                            onMakeActive={() => handleMakeActive(account)}
                            onSaveNickname={(nickname) =>
                              handleSaveNickname(account, nickname)
                            }
                            onDisconnect={() => handleDisconnect(account)}
                            isUpdating={updateSettings.isPending}
                            isSavingNickname={updateAccount.isPending}
                            isDisconnecting={disconnectAccount.isPending}
                          />
                        )}
                      </For>
                    </div>
                  </Show>
                </Show>
              </CardContent>
            </Card>

            {/* Apps Grid */}
            <Card>
              <CardHeader>
                <div class="flex items-center justify-between">
                  <CardTitle class="text-base">
                    <T>Services</T>
                  </CardTitle>
                  <Show when={activeCount() > 0}>
                    <Badge variant="secondary" class="text-xs">
                      <T>
                        <Var>{activeCount()}</Var> active
                      </T>
                    </Badge>
                  </Show>
                </div>
              </CardHeader>
              <CardContent>
                <Show
                  when={status() !== null || googleStatus.isError}
                  fallback={
                    <div class="space-y-3">
                      <For each={[1, 2, 3, 4, 5]}>
                        {() => <Skeleton class="h-16 w-full rounded-lg" />}
                      </For>
                    </div>
                  }
                >
                  <div class="space-y-2">
                    <For each={GOOGLE_APPS}>
                      {(app) => (
                        <AppCard
                          app={app}
                          enabled={isAppEnabled(app)}
                          isConnected={status()?.isConnected ?? false}
                          onToggle={(enabled) => handleToggle(app, enabled)}
                        />
                      )}
                    </For>
                  </div>
                </Show>
              </CardContent>
            </Card>
          </div>
        </DialogContent>
      </Dialog>

      <Dialog
        open={managedNativeApp() === "github"}
        onOpenChange={(open) => !open && setManagedNativeApp()}
      >
        <DialogContent class="max-h-[85vh] max-w-3xl overflow-y-auto">
          <DialogHeader>
            <DialogTitle>
              <T>GitHub</T>
            </DialogTitle>
            <DialogDescription>
              <T>
                Connect your GitHub account to let Ditto Code clone and work on
                your repositories.
              </T>
            </DialogDescription>
          </DialogHeader>
          <GitHubSection />
        </DialogContent>
      </Dialog>
      {/* Slack and Discord render under Settings → Connections, alongside the
          sync-only connectors, so every chat app lives in one place. */}
    </div>
  )
}

// Number of connected tools above which the backend auto-enables Code Mode.
// Mirrors `codeModeToolThreshold` in the backend (pkg/api/v2/chatv2.go); keep in
// sync if that changes.
const CODE_MODE_AUTO_THRESHOLD = 40

const CodeModeSection: Component = () => {
  const t = useT()
  const codeMode = useCodeModePreference()
  return (
    <Card>
      <CardTitle class="sr-only">
        <T>Code Mode</T>
      </CardTitle>
      <CardContent class="p-4">
        <div class="flex items-center justify-between gap-4">
          <div class="min-w-0 space-y-1">
            <div class="flex flex-wrap items-center gap-2">
              <span class="text-sm font-semibold">
                <T>Code Mode</T>
              </span>
              <Badge
                variant={codeMode.codeMode() ? "default" : "secondary"}
                class="text-[10px]"
              >
                {codeMode.codeMode() ? (
                  <T>On</T>
                ) : (
                  <T>Automatic for large catalogs</T>
                )}
              </Badge>
            </div>
            <p class="text-xs leading-relaxed text-muted-foreground">
              <T>
                Best for connected apps: Ditto discovers only the tools it needs
                and can combine many calls in one sandboxed script. When off, it
                switches on automatically past{" "}
                <Var>{CODE_MODE_AUTO_THRESHOLD}</Var> tools.
              </T>{" "}
              <a
                href="/settings/code-mode"
                target="_blank"
                rel="noopener noreferrer"
                class="font-medium text-primary underline-offset-2 hover:underline"
              >
                <T>View reference</T>
              </a>
            </p>
          </div>
          <Switch
            checked={codeMode.codeMode()}
            onChange={(v) => codeMode.setCodeMode(v)}
            disabled={codeMode.isPending()}
            aria-label={t(msg("Use Code Mode for tools"))}
            class="min-h-11 min-w-11 justify-center"
          />
        </div>
      </CardContent>
    </Card>
  )
}

const GitHubSection: Component = () => {
  const t = useT()
  const status = useGitHubStatus()
  const repos = useGitHubRepos()
  const {
    connect,
    disconnect,
    prepareAppInstallation,
    isConnecting,
    isDisconnecting,
    isInstalling,
  } = useGitHubOAuth()
  const ghTools = useGitHubToolPreferences()
  const { showConfirmationDialog } = useConfirmationDialog()
  const statusData = useRetainedQueryData(status)
  const reposData = useRetainedQueryData(repos)
  const [retainedRepos, setRetainedRepos] = createStore<GitHubRepo[]>([])
  createEffect(() => {
    const next = reposData()
    setRetainedRepos(reconcile(next ?? [], { key: "id" }))
  })
  const [search, setSearch] = createSignal("")
  const [langFilter, setLangFilter] = createSignal<string | null>(null)
  const [sortBy, setSortBy] = createSignal<"name" | "updated">("updated")

  const handleDisconnect = () => {
    showConfirmationDialog({
      title: t(msg("Disconnect GitHub")),
      content: t(
        msg(
          "Disconnect GitHub from this Ditto account? Other Ditto accounts using the same GitHub login will stay connected."
        )
      ),
      confirmLabel: t(msg("Disconnect")),
      cancelLabel: t(msg("Cancel")),
      onConfirm: () => {
        disconnect()
      },
      variant: "destructive",
    })
  }

  const allRepos = () => retainedRepos

  // Group repos by owner
  const groupedRepos = createMemo(() => {
    const all = allRepos()
    const q = search().toLowerCase()
    const lang = langFilter()

    const filtered = all.filter((r) => {
      if (q && !r.fullName.toLowerCase().includes(q)) return false
      if (lang && r.language !== lang) return false
      return true
    })

    const sorted = [...filtered].sort(
      (a, b) => (sortBy() === "name" ? a.name.localeCompare(b.name) : 0) // already sorted by updated from API
    )

    const groups = new Map<string, typeof sorted>()
    for (const repo of sorted) {
      const owner = repo.fullName.split("/")[0] || "unknown"
      const existing = groups.get(owner) ?? []
      existing.push(repo)
      groups.set(owner, existing)
    }
    return groups
  })

  // All unique languages for filter
  const languages = createMemo(() => {
    const langs = new Set<string>()
    for (const r of allRepos()) {
      if (r.language) langs.add(r.language)
    }
    return [...langs].sort()
  })

  const totalFiltered = createMemo(() => {
    let count = 0
    for (const repos of groupedRepos().values()) count += repos.length
    return count
  })

  return (
    <Card class="border-0 bg-transparent shadow-none">
      <CardContent class="space-y-4 p-0">
        <Show
          when={statusData() !== undefined || status.isError}
          fallback={
            <div
              class="flex items-center gap-2 text-sm text-muted-foreground"
              aria-live="polite"
            >
              <Loader2 class="h-4 w-4 animate-spin" />
              <T>Checking connection...</T>
            </div>
          }
        >
          <Show
            when={statusData()?.connected && statusData()?.connection}
            fallback={
              <Show
                when={
                  statusData()?.reauthorizationRequired &&
                  statusData()?.connection
                }
                fallback={
                  <Show
                    when={!status.isError}
                    fallback={
                      <div class="space-y-2" role="alert">
                        <p class="text-sm text-destructive">
                          <T>We couldn&apos;t check your GitHub connection.</T>
                        </p>
                        <Button
                          onClick={() => void status.refetch()}
                          variant="outline"
                          size="sm"
                        >
                          <T>Try again</T>
                        </Button>
                      </div>
                    }
                  >
                    <Button
                      onClick={connect}
                      disabled={isConnecting()}
                      variant="outline"
                      class="gap-2"
                    >
                      <Show
                        when={isConnecting()}
                        fallback={<SiGithub class="h-4 w-4" />}
                      >
                        <Loader2 class="h-4 w-4 animate-spin" />
                      </Show>
                      {isConnecting() ? (
                        <T>Connecting...</T>
                      ) : (
                        <T>Connect GitHub</T>
                      )}
                    </Button>
                  </Show>
                }
              >
                <div
                  class="space-y-3 rounded-lg border border-amber-400/30 bg-amber-400/5 p-3"
                  role="alert"
                >
                  <div class="flex items-start gap-3">
                    <SiGithub class="mt-0.5 h-5 w-5 shrink-0 text-amber-400" />
                    <div class="min-w-0 space-y-1">
                      <p class="text-sm font-medium text-amber-400">
                        <T>GitHub connection expired</T>
                      </p>
                      <p class="text-xs text-muted-foreground">
                        <T>
                          @<Var>{statusData()?.connection?.githubLogin}</Var>{" "}
                          needs to reconnect before Ditto can access
                          repositories.
                        </T>
                      </p>
                    </div>
                  </div>
                  <Button
                    onClick={connect}
                    disabled={isConnecting()}
                    variant="outline"
                    size="sm"
                    class="min-h-11 gap-2"
                  >
                    <Show
                      when={isConnecting()}
                      fallback={<SiGithub class="h-4 w-4" />}
                    >
                      <Loader2 class="h-4 w-4 animate-spin" />
                    </Show>
                    {isConnecting() ? (
                      <T>Reconnecting...</T>
                    ) : (
                      <T>Reconnect GitHub</T>
                    )}
                  </Button>
                </div>
              </Show>
            }
          >
            {(_) => {
              const conn = () => statusData()?.connection
              return (
                <div class="space-y-4">
                  <div class="flex items-center justify-between gap-3 rounded-lg border border-green-500/20 bg-green-500/5 p-3">
                    <div class="flex min-w-0 items-center gap-3">
                      <Show
                        when={conn()?.avatarUrl}
                        fallback={
                          <SiGithub class="h-8 w-8 text-muted-foreground" />
                        }
                      >
                        <img
                          src={conn()?.avatarUrl}
                          alt={conn()?.githubLogin}
                          class="h-8 w-8 rounded-full"
                        />
                      </Show>
                      <div class="min-w-0">
                        <div class="flex min-w-0 flex-wrap items-center gap-2">
                          <span class="truncate text-sm font-medium">
                            {conn()!.githubLogin}
                          </span>
                          <Badge
                            variant="default"
                            class="text-[10px] px-1.5 py-0 gap-1"
                          >
                            <Check class="h-3 w-3" />
                            <T>Connected</T>
                          </Badge>
                        </div>
                        <p class="text-xs text-muted-foreground">
                          <T>Connected</T>{" "}
                          {new Date(conn()!.createdAt).toLocaleDateString()}
                        </p>
                      </div>
                    </div>
                    <Button
                      variant="ghost"
                      size="sm"
                      onClick={handleDisconnect}
                      disabled={isDisconnecting()}
                      class="min-h-[44px] min-w-[44px] shrink-0 text-red-400 hover:bg-red-400/10 hover:text-red-300"
                      aria-label={t(msg("Disconnect GitHub"))}
                    >
                      <Show
                        when={!isDisconnecting()}
                        fallback={<Loader2 class="h-4 w-4 animate-spin" />}
                      >
                        <Unlink class="h-4 w-4" />
                      </Show>
                    </Button>
                  </div>

                  <GitHubLinkedAccounts
                    accounts={statusData()?.dittoAccounts ?? []}
                  />

                  {/* Main-agent GitHub tools (official GitHub MCP server) */}
                  <div class="rounded-lg border p-3 space-y-3">
                    <div class="flex items-center justify-between gap-3">
                      <div class="space-y-0.5">
                        <div class="text-sm font-medium">
                          <T>Use GitHub tools in chat</T>
                        </div>
                        <p class="text-xs text-muted-foreground">
                          <T>
                            Let the main Ditto agent read code and file or
                            update issues and pull requests directly via
                            GitHub's official tools — no Ditto Code run
                            required.
                          </T>
                        </p>
                      </div>
                      <Switch
                        checked={ghTools.githubTools()}
                        onChange={(v) => ghTools.setGitHubTools(v)}
                        disabled={ghTools.isPending()}
                        aria-label={t(msg("Use GitHub tools in chat"))}
                      />
                    </div>
                    <Show when={ghTools.githubTools()}>
                      <div class="flex items-center justify-between gap-3 border-t pt-3">
                        <div class="space-y-0.5">
                          <div class="text-sm font-medium">
                            <T>Read-only mode</T>
                          </div>
                          <p class="text-xs text-muted-foreground">
                            <T>
                              Restrict to reading code and issues. Prevents
                              creating or editing issues and pull requests.
                            </T>
                          </p>
                        </div>
                        <Switch
                          checked={ghTools.githubReadOnly()}
                          onChange={(v) => ghTools.setGitHubReadOnly(v)}
                          disabled={ghTools.isPending()}
                          aria-label={t(msg("GitHub read-only mode"))}
                        />
                      </div>
                    </Show>
                  </div>

                  {/* Install prompt — shown when connected but app not installed */}
                  <Show when={!conn()!.installationId}>
                    <div class="rounded-lg border border-amber-400/20 bg-amber-400/5 p-3 space-y-2">
                      <div class="flex items-center gap-2 text-sm font-medium text-amber-400">
                        <Download class="h-4 w-4" />
                        <T>Install Ditto Code on GitHub</T>
                      </div>
                      <p class="text-xs text-muted-foreground">
                        <T>
                          Install the app on your GitHub account to grant access
                          to your private repositories and organizations.
                        </T>
                      </p>
                      <Button
                        as="a"
                        href="https://github.com/apps/ditto-code/installations/new"
                        target="_blank"
                        rel="noopener noreferrer"
                        variant="outline"
                        size="sm"
                        class="mt-1 min-h-11 gap-2"
                        aria-busy={isInstalling()}
                        aria-disabled={isInstalling()}
                        onClick={(event: MouseEvent) => {
                          if (isInstalling()) {
                            event.preventDefault()
                            return
                          }
                          prepareAppInstallation()
                        }}
                      >
                        <Show
                          when={!isInstalling()}
                          fallback={
                            <Loader2 class="h-3.5 w-3.5 animate-spin" />
                          }
                        >
                          <SiGithub class="h-3.5 w-3.5" />
                        </Show>
                        {isInstalling() ? (
                          <T>Checking installation...</T>
                        ) : (
                          <T>Install on GitHub</T>
                        )}
                      </Button>
                    </div>
                  </Show>

                  {/* Repos */}
                  <Show
                    when={reposData() !== undefined}
                    fallback={
                      <div class="space-y-2">
                        <For each={[1, 2, 3]}>
                          {() => <Skeleton class="h-10 w-full rounded-lg" />}
                        </For>
                      </div>
                    }
                  >
                    <Show
                      when={allRepos().length > 0}
                      fallback={
                        <Show
                          when={!(repos.isError && allRepos().length === 0)}
                          fallback={
                            <div class="space-y-2" role="alert">
                              <p class="text-sm text-destructive">
                                <T>We couldn&apos;t load your repositories.</T>
                              </p>
                              <Button
                                onClick={() => void repos.refetch()}
                                variant="outline"
                                size="sm"
                              >
                                <T>Try again</T>
                              </Button>
                            </div>
                          }
                        >
                          <p class="text-xs text-muted-foreground/70 py-2">
                            <T>No repositories found.</T>
                          </p>
                        </Show>
                      }
                    >
                      {/* Search + filters */}
                      <div class="space-y-2">
                        <div class="relative">
                          <Search class="absolute left-2.5 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-muted-foreground pointer-events-none" />
                          <Input
                            value={search()}
                            onInput={(e) => setSearch(e.currentTarget.value)}
                            placeholder={t(msg("Search repos..."))}
                            class="h-8 pl-8 text-xs"
                          />
                        </div>
                        <div class="flex items-center gap-2 flex-wrap">
                          <div class="flex items-center gap-1">
                            <button
                              type="button"
                              onClick={() =>
                                setSortBy((s) =>
                                  s === "updated" ? "name" : "updated"
                                )
                              }
                              class="rounded-md border border-border px-2 py-0.5 text-[10px] text-muted-foreground transition-colors hover:bg-muted"
                            >
                              <T>Sort:</T>{" "}
                              {sortBy() === "updated" ? (
                                <T>Recently updated</T>
                              ) : (
                                <T>Name</T>
                              )}
                            </button>
                          </div>
                          <Show when={languages().length > 1}>
                            <select
                              value={langFilter() ?? ""}
                              onChange={(e) =>
                                setLangFilter(e.currentTarget.value || null)
                              }
                              class="rounded-md border border-border bg-transparent px-2 py-0.5 text-[10px] text-muted-foreground"
                            >
                              <option value="">
                                {t(msg("All languages"))}
                              </option>
                              <For each={languages()}>
                                {(lang) => <option value={lang}>{lang}</option>}
                              </For>
                            </select>
                          </Show>
                          <span class="text-[10px] text-muted-foreground ml-auto">
                            <T>
                              <Var>{totalFiltered()}</Var> /{" "}
                              <Var>{allRepos().length}</Var> repos
                            </T>
                          </span>
                        </div>
                      </div>

                      {/* Grouped by owner */}
                      <div
                        class="max-h-[400px] space-y-3 overflow-y-auto"
                        data-scroll-reset-guard
                      >
                        <For each={[...groupedRepos().entries()]}>
                          {([owner, ownerRepos]) => (
                            <div class="space-y-1">
                              <div class="flex items-center gap-1.5 px-1 pt-1">
                                <FolderGit2 class="h-3 w-3 text-muted-foreground" />
                                <span class="text-[11px] font-medium text-muted-foreground">
                                  {owner}
                                </span>
                                <span class="text-[10px] text-muted-foreground/60">
                                  ({ownerRepos.length})
                                </span>
                              </div>
                              <For each={ownerRepos}>
                                {(repo) => (
                                  <a
                                    href={repo.htmlUrl}
                                    target="_blank"
                                    rel="noopener noreferrer"
                                    class="flex items-center gap-2 rounded-lg border border-border px-3 py-2 text-sm transition-colors hover:bg-muted/50"
                                  >
                                    <span class="truncate font-medium flex-1 min-w-0">
                                      {repo.name}
                                    </span>
                                    <Show when={repo.private}>
                                      <Lock class="h-3 w-3 text-amber-400/70 flex-shrink-0" />
                                    </Show>
                                    <Show when={repo.language}>
                                      <span class="rounded bg-muted px-1.5 py-0.5 text-[9px] text-muted-foreground flex-shrink-0">
                                        {repo.language}
                                      </span>
                                    </Show>
                                  </a>
                                )}
                              </For>
                            </div>
                          )}
                        </For>
                      </div>
                    </Show>
                  </Show>
                </div>
              )
            }}
          </Show>
        </Show>
      </CardContent>
    </Card>
  )
}

// SLACK_LIMIT_FIELDS drives the "Advanced" turn-limit inputs. Defaults + maxes
// mirror the backend (pkg/services/chatplatform/turn.go); the help text doubles
// as the field description. 0/empty means "use the default".
const SLACK_LIMIT_FIELDS = [
  {
    key: "maxTurns",
    label: msg("Reasoning rounds"),
    help: msg(
      "How many model⇄tool rounds one reply may take. Higher = deeper agentic reasoning, but slower."
    ),
    def: 5,
    max: 12,
  },
  {
    key: "maxToolCalls",
    label: msg("Tool calls per reply"),
    help: msg(
      "Total tool calls allowed across one reply. Higher = gathers/acts more in a single answer."
    ),
    def: 10,
    max: 40,
  },
  {
    key: "maxHistory",
    label: msg("History messages"),
    help: msg(
      "How many prior thread messages are loaded as context. Higher = better continuity, more tokens."
    ),
    def: 20,
    max: 100,
  },
  {
    key: "retrievalTopN",
    label: msg("Memories retrieved"),
    help: msg(
      "How many memories are pulled to ground a reply. Higher = broader recall, but more noise."
    ),
    def: 6,
    max: 25,
  },
] as const

const SlackInstallRow: Component<{
  install: SlackInstall
  onDisconnect: () => void
}> = (props) => {
  const t = useT()
  const updateInstall = useUpdateSlackInstall()
  const graphs = useAccessibleKnowledgeGraphs()
  const toolCatalog = useAutomationTools()

  // Local optimistic mirror of the JSONB settings. Several quick toggles in the
  // tool matrix each send the full settings blob; spreading the (still-stale)
  // server copy would clobber the previous toggle before its refetch lands, so we
  // accumulate into a draft and resync from server truth when the persisted
  // settings change (each mutation refetch reflects our just-saved value).
  const [draft, setDraft] = createSignal<SlackInstallSettings>(
    props.install.settings ?? {}
  )
  createEffect(() => setDraft(props.install.settings ?? {}))

  const commitSettings = (patch: Partial<SlackInstallSettings>) => {
    const next = { ...draft(), ...patch }
    setDraft(next)
    updateInstall.mutate({
      installId: props.install.id,
      patch: { settings: next },
    })
  }

  const memorySavesEnabled = createMemo(
    () => draft().memorySavesEnabled ?? false
  )
  const defaultKgId = createMemo(() => props.install.defaultKgId ?? "")
  const responseMode = createMemo(() => draft().responseMode ?? "mention")
  const allowedTools = createMemo(() => draft().allowedTools ?? [])
  const autoApproveTools = createMemo(() => draft().autoApproveTools ?? [])
  const readGraphIds = createMemo(() => draft().readGraphIds ?? [])
  const codeMode = createMemo(() => draft().codeMode ?? "auto")

  // Graphs the user may WRITE channel memories into: their writable, non-main
  // graphs (the backend rejects the main KG as a shared channel target).
  const writableGraphs = createMemo(() =>
    graphs.isPending
      ? []
      : (graphs.data?.knowledgeGraphs ?? []).filter(
          (g) => g.canWrite && !g.isMain
        )
  )
  const selectedGraphLabel = createMemo(() => {
    const g = writableGraphs().find((k) => k.kgID === defaultKgId())
    return g ? knowledgeGraphLabel(g) : ""
  })
  // Saving is only actually live when BOTH the toggle is on AND a graph is
  // chosen — mirror the backend gate (resolveChannelWriteGraph) so the UI never
  // implies memories are being saved when they aren't.
  const savingLive = createMemo(() => memorySavesEnabled() && !!defaultKgId())

  // Graphs Ditto can READ from: the sender's readable, non-main shared/subscribed
  // graphs (main is always available in DMs / never read in channels, so listing
  // it here would be meaningless). Empty selection = read from all of them.
  const readableGraphs = createMemo(() =>
    graphs.isPending
      ? []
      : (graphs.data?.knowledgeGraphs ?? []).filter(
          (g) => g.canRead !== false && !g.isMain
        )
  )

  const csv = (a: string[]) => a.join(",")
  const fromCsv = (v: string) =>
    v
      .split(",")
      .map((s) => s.trim())
      .filter(Boolean)

  const handleMemorySavesToggle = (enabled: boolean) => {
    track("apps", { action: "slack_memory_saves", enabled })
    commitSettings({ memorySavesEnabled: enabled })
  }

  const handleGraphChange = (kgID: string) => {
    track("apps", { action: "slack_default_graph", set: !!kgID })
    updateInstall.mutate({
      installId: props.install.id,
      patch: { defaultKgId: kgID },
    })
  }

  const toggleReadGraph = (kgID: string, checked: boolean) => {
    const next = new Set(readGraphIds())
    if (checked) next.add(kgID)
    else next.delete(kgID)
    commitSettings({ readGraphIds: [...next] })
  }

  const handleCodeModeChange = (mode: "off" | "auto" | "always") => {
    track("apps", { action: "slack_code_mode", mode })
    // Store undefined for the "auto" default so the settings blob stays minimal
    // (the backend also collapses "auto" → unset).
    commitSettings({ codeMode: mode === "auto" ? undefined : mode })
  }

  const handleLimitChange = (
    key: "maxTurns" | "maxToolCalls" | "maxHistory" | "retrievalTopN",
    raw: string,
    max: number
  ) => {
    // 0 / empty = "use the default" (stored as undefined to keep the blob small);
    // anything positive is clamped to the hard max the backend also enforces.
    const n = Math.max(0, Math.min(max, Math.floor(Number(raw) || 0)))
    commitSettings({ [key]: n === 0 ? undefined : n })
  }

  return (
    <div class="space-y-3 rounded-lg border border-green-500/20 bg-green-500/5 p-3">
      <div class="flex items-center justify-between">
        <div class="flex items-center gap-3 min-w-0">
          <SiSlack class="h-8 w-8 text-muted-foreground flex-shrink-0" />
          <div class="min-w-0">
            <div class="flex items-center gap-2">
              <span class="text-sm font-medium truncate">
                {props.install.teamName || props.install.teamId}
              </span>
              <Badge
                variant="default"
                class="text-[10px] px-1.5 py-0 gap-1 flex-shrink-0"
              >
                <Check class="h-3 w-3" />
                <T>Connected</T>
              </Badge>
            </div>
            <Show when={props.install.createdAt}>
              <p class="text-xs text-muted-foreground">
                <T>Connected</T>{" "}
                {new Date(props.install.createdAt).toLocaleDateString()}
              </p>
            </Show>
          </div>
        </div>
        <Button
          variant="ghost"
          size="sm"
          onClick={props.onDisconnect}
          class="text-red-400 hover:text-red-300 hover:bg-red-400/10 min-w-[44px] min-h-[44px]"
          aria-label={t(msg("Disconnect {{name}}"), {
            name: props.install.teamName || props.install.teamId,
          })}
        >
          <Unlink class="h-4 w-4" />
        </Button>
      </div>

      {/* Per-install config */}
      <div class="rounded-lg border p-3 space-y-3">
        {/* Channel memory saving */}
        <div class="flex items-center justify-between gap-3">
          <div class="space-y-0.5">
            <div class="text-sm font-medium">
              <T>Save channel memories</T>
            </div>
            <p class="text-xs text-muted-foreground">
              <T>
                Let Ditto remember channel conversations in this workspace,
                saved to one shared workspace the whole team can search. Off by
                default. Your DMs always save to your personal memory,
                regardless of this setting.
              </T>
            </p>
          </div>
          <Switch
            checked={memorySavesEnabled()}
            onChange={handleMemorySavesToggle}
            disabled={updateInstall.isPending}
            aria-label={t(msg("Save channel memories"))}
          />
        </div>

        {/* Shared graph picker — required for channel saving to take effect */}
        <Show when={memorySavesEnabled()}>
          <div class="space-y-1.5 border-t pt-3">
            <label
              for={`slack-graph-${props.install.id}`}
              class="text-xs font-medium"
            >
              <T>Shared memory workspace</T>
            </label>
            <select
              id={`slack-graph-${props.install.id}`}
              value={defaultKgId()}
              onChange={(e) => handleGraphChange(e.currentTarget.value)}
              disabled={updateInstall.isPending}
              class="w-full rounded-md border border-border bg-transparent px-2 py-1.5 text-xs text-foreground disabled:opacity-50"
            >
              <option value="">{t(msg("Select a workspace…"))}</option>
              {/* Keep the current value visible even if it isn't in the writable
                  list (e.g. a company graph not returned here) so opening
                  settings never silently drops the target. */}
              <Show when={defaultKgId() && !selectedGraphLabel()}>
                <option value={defaultKgId()}>{defaultKgId()}</option>
              </Show>
              <For each={writableGraphs()}>
                {(g) => (
                  <option value={g.kgID}>{knowledgeGraphLabel(g)}</option>
                )}
              </For>
            </select>
            <Show
              when={defaultKgId()}
              fallback={
                <div class="flex items-start gap-1.5 text-xs text-amber-500">
                  <AlertTriangle class="h-3.5 w-3.5 mt-0.5 flex-shrink-0" />
                  <span>
                    <T>
                      Pick a shared workspace so channel memories have a home —
                      until then nothing is saved from channels.
                    </T>
                  </span>
                </div>
              }
            >
              <p class="text-xs text-muted-foreground">
                <T>Channel memories save to</T>{" "}
                <span class="font-medium">
                  {selectedGraphLabel() || t(msg("the selected workspace"))}
                </span>
                <T>, visible to anyone with access to it.</T>
              </p>
            </Show>
          </div>
        </Show>

        {/* Tools Ditto can use + per-tool auto-run */}
        <div class="space-y-2 border-t pt-3">
          <div class="space-y-0.5">
            <div class="text-sm font-medium">
              <T>Tools Ditto can use</T>
            </div>
            <p class="text-xs text-muted-foreground">
              <T>
                By default Ditto can use every tool you've connected. Uncheck
              </T>{" "}
              <span class="font-medium">
                <T>Allow</T>
              </span>{" "}
              <T>to restrict what it can do in this workspace.</T>{" "}
              <span class="font-medium">
                <T>Auto-run</T>
              </span>{" "}
              <T>
                lets an action that changes things (send, delete, settings, run
                code, connected-app writes) execute without asking first.
                Otherwise, Ditto stops and asks for approval.
              </T>
            </p>
          </div>
          <ToolAccessMatrix
            catalog={
              toolCatalog.isPending ? [] : (toolCatalog.data?.tools ?? [])
            }
            loading={toolCatalog.isPending}
            error={toolCatalog.isError}
            allByDefault
            allowed={csv(allowedTools())}
            autoApprove={csv(autoApproveTools())}
            onAllowedChange={(v) =>
              commitSettings({ allowedTools: fromCsv(v) })
            }
            onAutoApproveChange={(v) =>
              commitSettings({ autoApproveTools: fromCsv(v) })
            }
          />
        </div>

        {/* Code Mode — how Ditto uses tools */}
        <div class="space-y-1.5 border-t pt-3">
          <label
            for={`slack-codemode-${props.install.id}`}
            class="text-sm font-medium"
          >
            <T>How Ditto uses tools</T>
          </label>
          <p class="text-xs text-muted-foreground">
            <span class="font-medium">
              <T>Auto</T>
            </span>{" "}
            <T>
              (recommended): Ditto writes and runs sandboxed code for fast
              computation and to combine many tools in one step.
            </T>{" "}
            <span class="font-medium">
              <T>Off</T>
            </span>
            <T>: only direct, one-at-a-time tool calls.</T>{" "}
            <span class="font-medium">
              <T>Always</T>
            </span>
            <T>: prefer code even for simple asks.</T>
          </p>
          <select
            id={`slack-codemode-${props.install.id}`}
            value={codeMode()}
            onChange={(e) =>
              handleCodeModeChange(
                e.currentTarget.value as "off" | "auto" | "always"
              )
            }
            disabled={updateInstall.isPending}
            class="w-full rounded-md border border-border bg-transparent px-2 py-1.5 text-xs text-foreground disabled:opacity-50"
          >
            <option value="auto">
              {t(msg("Auto: code when it helps (recommended)"))}
            </option>
            <option value="off">{t(msg("Off: direct tool calls only"))}</option>
            <option value="always">{t(msg("Always: prefer code mode"))}</option>
          </select>
        </div>

        {/* Advanced — per-install turn limits */}
        <details class="border-t pt-3">
          <summary class="cursor-pointer text-sm font-medium select-none">
            <T>Advanced limits</T>
          </summary>
          <p class="mt-1 text-xs text-muted-foreground">
            <T>
              Tune how much work one reply may do. Leave a field at 0 to use the
              recommended default. Higher values are clamped to a safe maximum
              that keeps replies fast.
            </T>
          </p>
          <div class="mt-2 space-y-2">
            <For each={SLACK_LIMIT_FIELDS}>
              {(f) => (
                <div class="flex items-center justify-between gap-3">
                  <div class="min-w-0 space-y-0.5">
                    <div class="text-xs font-medium">{t(f.label)}</div>
                    <p class="text-[11px] text-muted-foreground">{t(f.help)}</p>
                  </div>
                  <input
                    type="number"
                    min={0}
                    max={f.max}
                    placeholder={String(f.def)}
                    value={draft()[f.key] ? String(draft()[f.key]) : ""}
                    onChange={(e) =>
                      handleLimitChange(f.key, e.currentTarget.value, f.max)
                    }
                    disabled={updateInstall.isPending}
                    aria-label={t(f.label)}
                    class="w-16 flex-shrink-0 rounded-md border border-border bg-transparent px-2 py-1 text-xs text-foreground text-right disabled:opacity-50"
                  />
                </div>
              )}
            </For>
          </div>
        </details>

        {/* Memory Ditto can read from */}
        <Show when={readableGraphs().length > 0}>
          <div class="space-y-2 border-t pt-3">
            <div class="space-y-0.5">
              <div class="text-sm font-medium">
                <T>Memory Ditto can read</T>
              </div>
              <p class="text-xs text-muted-foreground">
                <T>
                  By default Ditto reads from every shared workspace you can
                  access. Check specific workspaces to limit reads to just
                  those. Your personal DM memory is always available regardless.
                </T>
              </p>
            </div>
            <div class="space-y-1">
              <For each={readableGraphs()}>
                {(g) => (
                  <label class="flex items-center gap-2 rounded-md border border-border px-2 py-1.5 text-xs">
                    <input
                      type="checkbox"
                      checked={readGraphIds().includes(g.kgID)}
                      onChange={(e) =>
                        toggleReadGraph(g.kgID, e.currentTarget.checked)
                      }
                      disabled={updateInstall.isPending}
                      class="h-3.5 w-3.5"
                    />
                    <span class="truncate">{knowledgeGraphLabel(g)}</span>
                  </label>
                )}
              </For>
            </div>
            <p class="text-xs text-muted-foreground">
              {readGraphIds().length === 0 ? (
                <T>Reading from all accessible workspaces.</T>
              ) : (
                <Plural
                  n={readGraphIds().length}
                  one="Reading from 1 selected workspace only."
                  other="Reading from {n} selected workspaces only."
                />
              )}
            </p>
          </div>
        </Show>

        <p class="text-xs text-muted-foreground border-t pt-3">
          <T>Ditto responds</T>{" "}
          <span class="font-medium">
            {responseMode() === "all" ? (
              <T>to every message</T>
            ) : (
              <T>only when mentioned</T>
            )}
          </span>{" "}
          <T>in this workspace.</T>
          <Show when={savingLive()}>
            {" "}
            <T>Channel memories are being saved.</T>
          </Show>
        </p>
      </div>
    </div>
  )
}

const SLACK_CODE_CLASS =
  "rounded bg-muted px-1 py-0.5 font-mono text-[11px] text-foreground"
const SLACK_STEP_BADGE_CLASS =
  "flex h-5 w-5 flex-shrink-0 items-center justify-center rounded-full bg-primary/15 text-[11px] font-semibold text-primary"

// SlackSetupGuide explains how to actually use the bot once a workspace is
// connected. Pre-connect it shows a short capability list; connected it shows
// step-by-step instructions. DMs are the fully personal memory-backed path;
// channels read the shared/company knowledge the sender can access and — when
// "Save channel memories" is enabled with a shared graph — can save into it too.
const SlackSetupGuide: Component<{ connected: boolean }> = (props) => {
  return (
    <Show
      when={props.connected}
      fallback={
        <ul class="space-y-1.5 text-xs text-muted-foreground">
          <li class="flex items-start gap-2">
            <MessageSquare class="h-3.5 w-3.5 mt-0.5 flex-shrink-0" />
            <span>
              <T>DM Ditto for private, memory-backed answers.</T>
            </span>
          </li>
          <li class="flex items-start gap-2">
            <AtSign class="h-3.5 w-3.5 mt-0.5 flex-shrink-0" />
            <span>
              <T>Mention</T> <span class="font-medium">@Ditto</span>{" "}
              <T>in a channel, or run</T>{" "}
              <span class="font-medium">/ditto</span> <T>anywhere.</T>
            </span>
          </li>
          <li class="flex items-start gap-2">
            <Lock class="h-3.5 w-3.5 mt-0.5 flex-shrink-0" />
            <span>
              <T>
                Ditto only replies when you address it — it never reads channels
                passively.
              </T>
            </span>
          </li>
        </ul>
      }
    >
      <div class="space-y-3 rounded-lg border bg-muted/30 p-3">
        <div class="text-sm font-medium">
          <T>Getting started in Slack</T>
        </div>
        <ol class="space-y-2.5 text-xs text-muted-foreground">
          <li class="flex gap-2.5">
            <span class={SLACK_STEP_BADGE_CLASS}>1</span>
            <div class="space-y-1 pt-0.5">
              <div>
                <span class="font-medium text-foreground">
                  <T>DM Ditto.</T>
                </span>{" "}
                <T>In Slack, open a direct message with the</T>{" "}
                <span class="font-medium">Ditto</span>{" "}
                <T>app and ask a question.</T>
              </div>
              <div>
                <T>
                  The first time, Ditto replies with a one-tap link to connect
                  your account. Open it and sign in. After that your DMs use and
                  grow your personal memory, just like chatting here.
                </T>
              </div>
            </div>
          </li>
          <li class="flex gap-2.5">
            <span class={SLACK_STEP_BADGE_CLASS}>2</span>
            <div class="space-y-1 pt-0.5">
              <div>
                <span class="font-medium text-foreground">
                  <T>Add it to a channel.</T>
                </span>{" "}
                <T>Type</T> <code class={SLACK_CODE_CLASS}>/invite @Ditto</code>{" "}
                <T>in the channel, then mention it:</T>
              </div>
              <div>
                <code class={SLACK_CODE_CLASS}>
                  <T>@Ditto what did we decide about pricing?</T>
                </code>
              </div>
              <div>
                <T>Ditto answers in a thread to keep things tidy.</T>
              </div>
            </div>
          </li>
          <li class="flex gap-2.5">
            <span class={SLACK_STEP_BADGE_CLASS}>3</span>
            <div class="space-y-1 pt-0.5">
              <div>
                <span class="font-medium text-foreground">
                  <T>Or use the slash command.</T>
                </span>{" "}
                <T>Run</T>{" "}
                <code class={SLACK_CODE_CLASS}>
                  <T>/ditto your question</T>
                </code>{" "}
                <T>from any channel, even ones Ditto hasn't been added to.</T>
              </div>
            </div>
          </li>
        </ol>
        <p class="border-t pt-2.5 text-[11px] leading-relaxed text-muted-foreground">
          <span class="font-medium">
            <T>DMs</T>
          </span>{" "}
          <T>
            use and save your personal memory. In channels, Ditto draws on the
            shared and company knowledge you're authorized to read, but never
            anyone's private notes. It can save channel memories to a shared
            team workspace once you enable it below.
          </T>
        </p>
      </div>
    </Show>
  )
}

// MCP connection values for Slack's "Add MCP Server" dialog. Ditto's MCP server
// (streamable HTTP at /mcp) speaks OAuth with Dynamic Client Registration, and
// /userinfo returns {"sub": "<uid>"} — so Slack keys each user to their own Ditto
// account via $.sub. URLs are derived from the configured API base so each
// environment shows its own host. See pkg/mcp + pkg/oauth on the backend.
const MCP_SERVER_URL = `${BASE_URL}/mcp`
const MCP_IDENTITY_URL = `${BASE_URL}/userinfo`

// CopyField renders a labelled, copyable value for the MCP setup instructions.
const CopyField: Component<{ label: string; value: string; hint?: string }> = (
  props
) => {
  const t = useT()
  const [copied, setCopied] = createSignal(false)
  const copy = async () => {
    if (await copyTextToClipboard(props.value)) {
      setCopied(true)
      setTimeout(() => setCopied(false), 1500)
    }
  }
  return (
    <div class="space-y-1">
      <div class="text-[11px] font-medium text-foreground">{props.label}</div>
      <div class="flex items-center gap-2">
        <code
          class="flex-1 truncate rounded bg-muted px-2 py-1 font-mono text-[11px] text-muted-foreground"
          title={props.value}
        >
          {props.value}
        </code>
        <Button
          variant="ghost"
          size="sm"
          class="h-7 flex-shrink-0 px-2"
          onClick={copy}
          aria-label={t(msg("Copy {{label}}"), { label: props.label })}
        >
          <Show when={copied()} fallback={<Copy class="h-3.5 w-3.5" />}>
            <Check class="h-3.5 w-3.5 text-green-500" />
          </Show>
        </Button>
      </div>
      <Show when={props.hint}>
        <div class="text-[10px] leading-relaxed text-muted-foreground">
          {props.hint}
        </div>
      </Show>
    </div>
  )
}

// SlackMCPGuide walks the user through connecting Ditto's MCP server to Slack AI
// (Slack's native "Add MCP Server" connector) so Slack's assistant can search and
// save Ditto memories directly — separate from, and complementary to, the Ditto
// bot above.
const SlackMCPGuide: Component = () => {
  const t = useT()
  return (
    <div class="space-y-3 rounded-lg border bg-muted/30 p-3">
      <div class="flex items-center gap-2">
        <Server class="h-4 w-4 flex-shrink-0 text-muted-foreground" />
        <div class="text-sm font-medium">
          <T>Use Ditto memory in Slack AI (MCP)</T>
        </div>
      </div>
      <p class="text-xs text-muted-foreground">
        <T>You can also plug Ditto's memory into</T>{" "}
        <span class="font-medium">Slack AI</span>{" "}
        <T>
          as an MCP server, so Slack's own assistant can search and save your
          Ditto memories. In Slack, go to
        </T>{" "}
        <span class="font-medium">
          <T>
            Settings &amp; administration → Workspace/Org settings → Slack AI →
            MCP servers
          </T>
        </span>{" "}
        <T>and click</T>{" "}
        <span class="font-medium">
          <T>Add MCP Server</T>
        </span>
        <T>, then enter:</T>
      </p>
      <div class="space-y-2.5">
        <CopyField label={t(msg("Name"))} value="Ditto" />
        <CopyField label={t(msg("URL"))} value={MCP_SERVER_URL} />
        <div class="space-y-1">
          <div class="text-[11px] font-medium text-foreground">
            <T>Auth type</T>
          </div>
          <code class={SLACK_CODE_CLASS}>Dynamic Client Registration</code>
        </div>
        <CopyField
          label={t(msg("Identity URL (optional)"))}
          value={MCP_IDENTITY_URL}
        />
        <CopyField
          label={t(msg("Account Identifier (optional)"))}
          value="$.sub"
          hint={t(msg("Keys each Slack user to their own Ditto account."))}
        />
      </div>
      <p class="border-t pt-2.5 text-[11px] leading-relaxed text-muted-foreground">
        <T>
          On save, Slack sends each user through a one-time Ditto sign-in to
          authorize access. Everyone connects their own memory, and you can
          revoke it anytime from your Ditto account settings.
        </T>
      </p>
    </div>
  )
}

export const DiscordSection: ParentComponent = (props) => {
  const t = useT()
  const discordEnabled = useFeature(FLAG_DISCORD)
  const status = useDiscordStatus()
  const { connect, disconnect, isConnecting } = useDiscordOAuth()
  const { showConfirmationDialog } = useConfirmationDialog()

  const installs = createMemo(() =>
    status.isLoading || status.isPending ? [] : (status.data?.installs ?? [])
  )

  const handleDisconnect = (install: DiscordInstall) => {
    showConfirmationDialog({
      title: t(msg("Remove Discord server")),
      content: t(
        msg(
          "Remove {{name}}? The Ditto bot will leave this server and stop responding to /ditto."
        ),
        { name: install.teamName || install.teamId }
      ),
      confirmLabel: t(msg("Remove")),
      cancelLabel: t(msg("Cancel")),
      onConfirm: () => {
        track("apps", { action: "disconnect_discord", teamId: install.teamId })
        disconnect(install.id)
      },
      variant: "destructive",
    })
  }

  return (
    <Show when={discordEnabled()}>
      <Card>
        <CardHeader>
          <CardTitle class="flex items-center gap-2 text-base">
            <MessageSquare class="h-5 w-5" />
            Discord
          </CardTitle>
        </CardHeader>
        <CardContent class="space-y-4">
          <p class="text-sm text-muted-foreground">
            <T>Add the Ditto bot to a Discord server, then ask it with</T>{" "}
            <code>/ditto</code>
            <T>. It answers from your memories.</T>
          </p>

          <Show
            when={!status.isLoading && !status.isPending}
            fallback={
              <div class="flex items-center gap-2 text-sm text-muted-foreground">
                <Loader2 class="h-4 w-4 animate-spin" />
                <T>Checking connection...</T>
              </div>
            }
          >
            <Show
              when={status.data?.connected && installs().length > 0}
              fallback={
                <Show
                  when={!(status.isError && !status.data)}
                  fallback={
                    <div class="space-y-2" role="alert">
                      <p class="text-sm text-destructive">
                        <T>We couldn&apos;t check your Discord connection.</T>
                      </p>
                      <Button
                        onClick={() => void status.refetch()}
                        variant="outline"
                        size="sm"
                      >
                        <T>Try again</T>
                      </Button>
                    </div>
                  }
                >
                  <Button
                    onClick={connect}
                    disabled={isConnecting()}
                    variant="outline"
                    class="gap-2"
                  >
                    <Show
                      when={isConnecting()}
                      fallback={<MessageSquare class="h-4 w-4" />}
                    >
                      <Loader2 class="h-4 w-4 animate-spin" />
                    </Show>
                    {isConnecting() ? (
                      <T>Connecting...</T>
                    ) : (
                      <T>Add to Discord</T>
                    )}
                  </Button>
                </Show>
              }
            >
              <div class="space-y-3">
                <ul class="space-y-2">
                  <For each={installs()}>
                    {(install) => (
                      <li class="flex items-center justify-between gap-2 text-sm">
                        <div class="flex items-center gap-2 min-w-0">
                          <MessageSquare class="h-4 w-4 text-muted-foreground flex-shrink-0" />
                          <span class="truncate">
                            {install.teamName || install.teamId}
                          </span>
                        </div>
                        <Button
                          variant="ghost"
                          size="sm"
                          class="h-7 w-7 p-0 text-muted-foreground hover:text-destructive flex-shrink-0"
                          onClick={() => handleDisconnect(install)}
                          aria-label={t(msg("Remove {{name}}"), {
                            name: install.teamName || install.teamId,
                          })}
                        >
                          <Trash2 class="h-3.5 w-3.5" />
                        </Button>
                      </li>
                    )}
                  </For>
                </ul>
                <Button
                  onClick={connect}
                  disabled={isConnecting()}
                  variant="outline"
                  size="sm"
                  class="gap-2"
                >
                  <Show
                    when={isConnecting()}
                    fallback={<Plus class="h-4 w-4" />}
                  >
                    <Loader2 class="h-4 w-4 animate-spin" />
                  </Show>
                  {isConnecting() ? (
                    <T>Connecting...</T>
                  ) : (
                    <T>Add another server</T>
                  )}
                </Button>
              </div>
            </Show>
          </Show>

          {/* History sync (chat connector) for the same Discord app — nested
              here so Discord reads as one integration, mirroring Slack. */}
          {props.children}
        </CardContent>
      </Card>
    </Show>
  )
}

export const SlackSection: ParentComponent = (props) => {
  const t = useT()
  const slackEnabled = useFeature(FLAG_SLACK)
  const status = useSlackStatus()
  const { connect, disconnect, isConnecting } = useSlackOAuth()
  const { showConfirmationDialog } = useConfirmationDialog()

  const installs = createMemo(() =>
    status.isLoading || status.isPending ? [] : (status.data?.installs ?? [])
  )

  const handleDisconnect = (install: SlackInstall) => {
    showConfirmationDialog({
      title: t(msg("Remove Slack workspace")),
      content: t(
        msg(
          "Remove {{name}}? Ditto will stop responding in this workspace until you reconnect."
        ),
        { name: install.teamName || install.teamId }
      ),
      confirmLabel: t(msg("Remove")),
      cancelLabel: t(msg("Cancel")),
      onConfirm: () => {
        track("apps", { action: "disconnect_slack", teamId: install.teamId })
        disconnect(install.id)
      },
      variant: "destructive",
    })
  }

  return (
    <Show when={slackEnabled()}>
      <Card>
        <CardHeader>
          <CardTitle class="flex items-center gap-2 text-base">
            <SiSlack class="h-5 w-5" />
            Slack
          </CardTitle>
        </CardHeader>
        <CardContent class="space-y-4">
          <p class="text-sm text-muted-foreground">
            <T>
              Connect Slack to chat with Ditto and save memories from your
              workspaces.
            </T>
          </p>

          <Show
            when={!status.isLoading && !status.isPending}
            fallback={
              <div class="flex items-center gap-2 text-sm text-muted-foreground">
                <Loader2 class="h-4 w-4 animate-spin" />
                <T>Checking connection...</T>
              </div>
            }
          >
            <Show
              when={status.data?.connected && installs().length > 0}
              fallback={
                <Show
                  when={!(status.isError && !status.data)}
                  fallback={
                    <div class="space-y-2" role="alert">
                      <p class="text-sm text-destructive">
                        <T>We couldn&apos;t check your Slack connection.</T>
                      </p>
                      <Button
                        onClick={() => void status.refetch()}
                        variant="outline"
                        size="sm"
                      >
                        <T>Try again</T>
                      </Button>
                    </div>
                  }
                >
                  <div class="space-y-3">
                    <Button
                      onClick={connect}
                      disabled={isConnecting()}
                      variant="outline"
                      class="gap-2"
                    >
                      <Show
                        when={isConnecting()}
                        fallback={<SiSlack class="h-4 w-4" />}
                      >
                        <Loader2 class="h-4 w-4 animate-spin" />
                      </Show>
                      {isConnecting() ? (
                        <T>Connecting...</T>
                      ) : (
                        <T>Connect Slack</T>
                      )}
                    </Button>
                    <SlackSetupGuide connected={false} />
                  </div>
                </Show>
              }
            >
              <div class="space-y-3">
                <SlackSetupGuide connected={true} />
                <For each={installs()}>
                  {(install) => (
                    <SlackInstallRow
                      install={install}
                      onDisconnect={() => handleDisconnect(install)}
                    />
                  )}
                </For>
                <Button
                  onClick={connect}
                  disabled={isConnecting()}
                  variant="outline"
                  size="sm"
                  class="gap-2"
                >
                  <Show
                    when={isConnecting()}
                    fallback={<Plus class="h-4 w-4" />}
                  >
                    <Loader2 class="h-4 w-4 animate-spin" />
                  </Show>
                  {isConnecting() ? <T>Connecting...</T> : <T>Add workspace</T>}
                </Button>
              </div>
            </Show>
          </Show>

          {/* History sync (chat connector) for this same Slack app — the
              other half of the integration, nested here so Slack reads as one
              thing rather than a bot card plus an unrelated connector card. */}
          {props.children}

          <SlackMCPGuide />
        </CardContent>
      </Card>
    </Show>
  )
}

export default AppsTabContent
