import {
  Check,
  Download,
  ExternalLink,
  Eye,
  EyeOff,
  FolderGit2,
  Github,
  KeyRound,
  Link,
  Loader2,
  Lock,
  Plus,
  Search,
  Trash2,
  Unlink,
} from "lucide-solid"
import {
  Component,
  createEffect,
  createMemo,
  createSignal,
  For,
  Show,
} from "solid-js"
import {
  type AppInfo,
  GOOGLE_APP_ICONS,
  GOOGLE_APPS,
} from "@/components/apps/GoogleIcons"
import { Badge } from "@/components/ui/badge"
import { Button } from "@/components/ui/button"
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card"
import { Input } from "@/components/ui/input"
import { Skeleton } from "@/components/ui/skeleton"
import { Switch } from "@/components/ui/switch"
import { useConfirmationDialog } from "@/hooks/useConfirmationDialog"
import { useCursorConnection, useCursorStatus } from "@/hooks/useCursor"
import {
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
import { useGoogleOAuth } from "@/hooks/useGoogleOAuth"
import { track } from "@/lib/analytics"
import { SiCursor } from "@/lib/brand-icons"
import { cn } from "@/lib/utils"
import type { GoogleAccount } from "@/api/apps"

const AppCard: Component<{
  app: AppInfo
  enabled: boolean
  isConnected: boolean
  onToggle: (enabled: boolean) => void
}> = (props) => {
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
              {props.app.toolCount} tools
            </span>
          </div>
          <p class="text-xs text-muted-foreground mt-0.5 truncate">
            {props.app.description}
          </p>
        </div>
      </div>
      <Switch
        checked={props.enabled}
        onChange={props.onToggle}
        disabled={!props.isConnected}
        aria-label={`Toggle ${props.app.name}`}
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
                Primary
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
              placeholder="Nickname (e.g. Work or Personal)"
              aria-label={`Nickname for ${props.account.email}`}
              class="h-8 text-xs"
            />
            <Button
              variant="outline"
              size="sm"
              class="h-8 px-2 text-xs"
              onClick={() => props.onSaveNickname(nickname().trim())}
              disabled={!nicknameDirty() || props.isSavingNickname}
            >
              Save Nickname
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
            Use This Account
          </Button>
        </Show>
        <Button
          variant="ghost"
          size="sm"
          class="h-7 w-7 p-0 text-muted-foreground hover:text-destructive"
          onClick={props.onDisconnect}
          disabled={props.isDisconnecting}
          aria-label={`Disconnect ${props.account.email}`}
        >
          <Trash2 class="h-3.5 w-3.5" />
        </Button>
      </div>
    </div>
  )
}

const AppsTabContent: Component = () => {
  const googleStatus = useGoogleStatus()
  const updateSettings = useUpdateGoogleSettings()
  const updateAccount = useUpdateGoogleAccount()
  const disconnectAccount = useDisconnectGoogleAccount()
  const { connect, isConnecting } = useGoogleOAuth()
  const { showConfirmationDialog } = useConfirmationDialog()

  const status = createMemo(() => {
    if (googleStatus.isLoading) return null
    return googleStatus.data
  })

  const activeCount = createMemo(() => {
    const s = status()
    if (!s) return 0
    let count = 0
    if (s.gmailEnabled) count++
    if (s.calendarEnabled) count++
    if (s.docsEnabled) count++
    if (s.sheetsEnabled) count++
    return count
  })

  const handleToggle = (app: AppInfo, enabled: boolean) => {
    track("apps", { action: enabled ? "enable" : "disable", app: app.id })
    updateSettings.mutate({ [app.settingsKey]: enabled })
  }

  const handleDisconnect = (account: GoogleAccount) => {
    showConfirmationDialog({
      title: "Disconnect Google Account",
      content: `Disconnect ${account.email}? All Google app tools will stop working until you reconnect.`,
      confirmLabel: "Disconnect",
      cancelLabel: "Cancel",
      onConfirm: () => {
        track("apps", { action: "disconnect", email: account.email })
        disconnectAccount.mutate(account.id)
      },
      variant: "destructive",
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
    <div class="settings-apps-content p-4 space-y-6 h-full overflow-y-auto">
      {/* Connected Accounts */}
      <Card>
        <CardHeader>
          <div class="flex items-center justify-between">
            <CardTitle class="text-base">Google Accounts</CardTitle>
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
              {isConnecting() ? "Connecting..." : "Add Account"}
            </Button>
          </div>
        </CardHeader>
        <CardContent>
          <p class="text-xs text-muted-foreground mb-3">
            Ditto uses the primary account for Google Workspace tools. Add
            multiple accounts, then choose which one should power Gmail,
            Calendar, Docs, and Sheets actions. You can also save a nickname
            like Work or Personal to make account selection clearer.
          </p>
          <Show
            when={!googleStatus.isLoading}
            fallback={
              <div class="space-y-2">
                <Skeleton class="h-8 w-full" />
                <Skeleton class="h-8 w-full" />
              </div>
            }
          >
            <Show
              when={status()?.accounts && status()!.accounts.length > 0}
              fallback={
                <div class="text-center py-6">
                  <Unlink class="h-8 w-8 mx-auto mb-2 text-muted-foreground opacity-40" />
                  <p class="text-sm text-muted-foreground">
                    No Google accounts connected
                  </p>
                  <p class="text-xs text-muted-foreground mt-1">
                    Connect your Google account to enable Workspace apps
                  </p>
                </div>
              }
            >
              <div class="divide-y divide-border">
                <For each={status()!.accounts}>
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
            <CardTitle class="text-base">Services</CardTitle>
            <Show when={activeCount() > 0}>
              <Badge variant="secondary" class="text-xs">
                {activeCount()} active
              </Badge>
            </Show>
          </div>
        </CardHeader>
        <CardContent>
          <Show
            when={!googleStatus.isLoading}
            fallback={
              <div class="space-y-3">
                <For each={[1, 2, 3, 4]}>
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
      {/* GitHub */}
      <GitHubSection />
      {/* Cursor */}
      <CursorSection />
    </div>
  )
}

const CursorSection: Component = () => {
  const status = useCursorStatus()
  const { connect, disconnect, isConnecting, isDisconnecting } =
    useCursorConnection()
  const { showConfirmationDialog } = useConfirmationDialog()
  const [apiKey, setApiKey] = createSignal("")
  const [showKey, setShowKey] = createSignal(false)

  const keyValue = createMemo(() => apiKey().trim())
  const keyLooksValid = createMemo(() => keyValue().startsWith("crsr_"))
  const conn = createMemo(() => status.data?.connection ?? null)

  const handleConnect = async (event: SubmitEvent) => {
    event.preventDefault()
    if (!keyLooksValid() || isConnecting()) return

    const connected = await connect(keyValue())
    if (connected) {
      setApiKey("")
      setShowKey(false)
    }
  }

  const handleDisconnect = () => {
    showConfirmationDialog({
      title: "Disconnect Cursor",
      content:
        "This will remove your Cursor API key. GitHub repo code projects will fall back to Ditto's default runner.",
      confirmLabel: "Disconnect",
      cancelLabel: "Cancel",
      onConfirm: () => {
        disconnect()
      },
      variant: "destructive",
    })
  }

  return (
    <Card>
      <CardHeader>
        <CardTitle class="flex items-center gap-2 text-base">
          <SiCursor class="h-5 w-5" />
          Cursor
        </CardTitle>
      </CardHeader>
      <CardContent class="space-y-4">
        <p class="text-sm text-muted-foreground">
          Connect a Cursor API key to run GitHub repo code projects in Cursor
          Cloud Agent.
        </p>

        <Show
          when={!status.isLoading}
          fallback={
            <div class="flex items-center gap-2 text-sm text-muted-foreground">
              <Loader2 class="h-4 w-4 animate-spin" />
              Checking connection...
            </div>
          }
        >
          <Show
            when={!status.isError}
            fallback={
              <div class="rounded-lg border border-amber-400/20 bg-amber-400/5 p-3 text-xs text-muted-foreground">
                Cursor is not available on this backend yet.
              </div>
            }
          >
            <Show
              when={conn()}
              fallback={
                <form class="space-y-3" onSubmit={handleConnect}>
                  <div class="relative">
                    <KeyRound class="pointer-events-none absolute left-2.5 top-1/2 h-4 w-4 -translate-y-1/2 text-muted-foreground" />
                    <Input
                      value={apiKey()}
                      onInput={(event) => setApiKey(event.currentTarget.value)}
                      type={showKey() ? "text" : "password"}
                      placeholder="crsr_..."
                      autocomplete="off"
                      spellcheck={false}
                      aria-label="Cursor API key"
                      class="h-10 pl-8 pr-10 text-sm"
                    />
                    <button
                      type="button"
                      onClick={() => setShowKey((visible) => !visible)}
                      class="absolute right-2 top-1/2 flex h-7 w-7 -translate-y-1/2 items-center justify-center rounded-md text-muted-foreground transition-colors hover:bg-muted hover:text-foreground"
                      aria-label={showKey() ? "Hide API key" : "Show API key"}
                    >
                      <Show when={showKey()} fallback={<Eye class="h-4 w-4" />}>
                        <EyeOff class="h-4 w-4" />
                      </Show>
                    </button>
                  </div>
                  <div class="flex flex-col gap-2 sm:flex-row sm:items-center sm:justify-between">
                    <a
                      href="https://cursor.com/dashboard?tab=api-keys"
                      target="_blank"
                      rel="noopener noreferrer"
                      class="inline-flex items-center gap-1.5 text-xs text-muted-foreground transition-colors hover:text-foreground"
                    >
                      <ExternalLink class="h-3.5 w-3.5" />
                      Cursor API keys
                    </a>
                    <Button
                      type="submit"
                      disabled={!keyLooksValid() || isConnecting()}
                      class="gap-2"
                    >
                      <Show
                        when={isConnecting()}
                        fallback={<SiCursor class="h-4 w-4" />}
                      >
                        <Loader2 class="h-4 w-4 animate-spin" />
                      </Show>
                      {isConnecting() ? "Connecting..." : "Connect Cursor"}
                    </Button>
                  </div>
                  <Show when={keyValue() && !keyLooksValid()}>
                    <p class="text-xs text-amber-400">
                      Cursor API keys start with crsr_.
                    </p>
                  </Show>
                </form>
              }
            >
              {(connected) => (
                <div class="flex items-center justify-between rounded-lg border border-green-500/20 bg-green-500/5 p-3">
                  <div class="flex min-w-0 items-center gap-3">
                    <div class="flex h-8 w-8 shrink-0 items-center justify-center rounded-lg bg-background">
                      <SiCursor class="h-5 w-5" />
                    </div>
                    <div class="min-w-0">
                      <div class="flex flex-wrap items-center gap-2">
                        <span class="truncate text-sm font-medium">
                          {connected().cursorEmail ||
                            connected().cursorUserId ||
                            "Cursor connected"}
                        </span>
                        <Badge
                          variant="default"
                          class="text-[10px] px-1.5 py-0 gap-1"
                        >
                          <Check class="h-3 w-3" />
                          Connected
                        </Badge>
                      </div>
                      <p class="mt-0.5 text-xs text-muted-foreground">
                        {[connected().planTier, connected().keyHint]
                          .filter(Boolean)
                          .join(" · ") || "API key stored securely"}
                      </p>
                    </div>
                  </div>
                  <Button
                    variant="ghost"
                    size="sm"
                    onClick={handleDisconnect}
                    disabled={isDisconnecting()}
                    class="min-h-[44px] min-w-[44px] text-red-400 hover:bg-red-400/10 hover:text-red-300"
                    aria-label="Disconnect Cursor"
                  >
                    <Show
                      when={isDisconnecting()}
                      fallback={<Unlink class="h-4 w-4" />}
                    >
                      <Loader2 class="h-4 w-4 animate-spin" />
                    </Show>
                  </Button>
                </div>
              )}
            </Show>
          </Show>
        </Show>
      </CardContent>
    </Card>
  )
}

const GitHubSection: Component = () => {
  const status = useGitHubStatus()
  const repos = useGitHubRepos()
  const { connect, disconnect, isConnecting } = useGitHubOAuth()
  const { showConfirmationDialog } = useConfirmationDialog()
  const [search, setSearch] = createSignal("")
  const [langFilter, setLangFilter] = createSignal<string | null>(null)
  const [sortBy, setSortBy] = createSignal<"name" | "updated">("updated")

  const handleDisconnect = () => {
    showConfirmationDialog({
      title: "Disconnect GitHub",
      content:
        "This will remove your GitHub connection. Ditto Code will no longer be able to access your repositories.",
      confirmLabel: "Disconnect",
      cancelLabel: "Cancel",
      onConfirm: () => {
        disconnect()
      },
      variant: "destructive",
    })
  }

  const allRepos = createMemo(() => (repos.isLoading ? [] : (repos.data ?? [])))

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
    <Card>
      <CardHeader>
        <CardTitle class="flex items-center gap-2 text-base">
          <Github class="h-5 w-5" />
          GitHub
        </CardTitle>
      </CardHeader>
      <CardContent class="space-y-4">
        <p class="text-sm text-muted-foreground">
          Connect your GitHub account to let Ditto Code clone and work on your
          repositories.
        </p>

        <Show
          when={!status.isLoading}
          fallback={
            <div class="flex items-center gap-2 text-sm text-muted-foreground">
              <Loader2 class="h-4 w-4 animate-spin" />
              Checking connection...
            </div>
          }
        >
          <Show
            when={status.data?.connected && status.data?.connection}
            fallback={
              <Button
                onClick={connect}
                disabled={isConnecting()}
                variant="outline"
                class="gap-2"
              >
                <Show
                  when={isConnecting()}
                  fallback={<Github class="h-4 w-4" />}
                >
                  <Loader2 class="h-4 w-4 animate-spin" />
                </Show>
                {isConnecting() ? "Connecting..." : "Connect GitHub"}
              </Button>
            }
          >
            {(_) => {
              const conn = () => status.data!.connection!
              return (
                <div class="space-y-4">
                  <div class="flex items-center justify-between rounded-lg border border-green-500/20 bg-green-500/5 p-3">
                    <div class="flex items-center gap-3">
                      <Show
                        when={conn().avatarUrl}
                        fallback={
                          <Github class="h-8 w-8 text-muted-foreground" />
                        }
                      >
                        <img
                          src={conn().avatarUrl}
                          alt={conn().githubLogin}
                          class="h-8 w-8 rounded-full"
                        />
                      </Show>
                      <div>
                        <div class="flex items-center gap-2">
                          <span class="text-sm font-medium">
                            {conn().githubLogin}
                          </span>
                          <Badge
                            variant="default"
                            class="text-[10px] px-1.5 py-0 gap-1"
                          >
                            <Check class="h-3 w-3" />
                            Connected
                          </Badge>
                        </div>
                        <p class="text-xs text-muted-foreground">
                          Connected{" "}
                          {new Date(conn().createdAt).toLocaleDateString()}
                        </p>
                      </div>
                    </div>
                    <Button
                      variant="ghost"
                      size="sm"
                      onClick={handleDisconnect}
                      class="text-red-400 hover:text-red-300 hover:bg-red-400/10 min-w-[44px] min-h-[44px]"
                      aria-label="Disconnect GitHub"
                    >
                      <Unlink class="h-4 w-4" />
                    </Button>
                  </div>

                  {/* Install prompt — shown when connected but app not installed */}
                  <Show when={!conn().installationId}>
                    <div class="rounded-lg border border-amber-400/20 bg-amber-400/5 p-3 space-y-2">
                      <div class="flex items-center gap-2 text-sm font-medium text-amber-400">
                        <Download class="h-4 w-4" />
                        Install Ditto Code on GitHub
                      </div>
                      <p class="text-xs text-muted-foreground">
                        Install the app on your GitHub account to grant access
                        to your private repositories and organizations.
                      </p>
                      <a
                        href="https://github.com/apps/ditto-code/installations/new"
                        target="_blank"
                        rel="noopener noreferrer"
                      >
                        <Button variant="outline" size="sm" class="gap-2 mt-1">
                          <Github class="h-3.5 w-3.5" />
                          Install on GitHub
                        </Button>
                      </a>
                    </div>
                  </Show>

                  {/* Repos */}
                  <Show
                    when={!repos.isLoading}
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
                        <p class="text-xs text-muted-foreground/70 py-2">
                          No repositories found.
                        </p>
                      }
                    >
                      {/* Search + filters */}
                      <div class="space-y-2">
                        <div class="relative">
                          <Search class="absolute left-2.5 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-muted-foreground pointer-events-none" />
                          <Input
                            value={search()}
                            onInput={(e) => setSearch(e.currentTarget.value)}
                            placeholder="Search repos..."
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
                              Sort:{" "}
                              {sortBy() === "updated"
                                ? "Recently updated"
                                : "Name"}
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
                              <option value="">All languages</option>
                              <For each={languages()}>
                                {(lang) => <option value={lang}>{lang}</option>}
                              </For>
                            </select>
                          </Show>
                          <span class="text-[10px] text-muted-foreground ml-auto">
                            {totalFiltered()} / {allRepos().length} repos
                          </span>
                        </div>
                      </div>

                      {/* Grouped by owner */}
                      <div class="space-y-3 max-h-[400px] overflow-y-auto">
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

export default AppsTabContent
