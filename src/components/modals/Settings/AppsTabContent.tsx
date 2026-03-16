import { Check, Crown, Link, Plus, Trash2, Unlink } from "lucide-solid"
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
import {
  useDisconnectGoogleAccount,
  useGoogleStatus,
  useUpdateGoogleAccount,
  useUpdateGoogleSettings,
} from "@/hooks/useGoogleApps"
import { useGoogleOAuth } from "@/hooks/useGoogleOAuth"
import { useUser } from "@/hooks/useUser"
import { ModalId, useModal } from "@/hooks/useModal"
import { track } from "@/lib/analytics"
import { cn } from "@/lib/utils"
import type { GoogleAccount } from "@/api/apps"

const AppCard: Component<{
  app: AppInfo
  enabled: boolean
  isConnected: boolean
  isPaid: boolean
  onToggle: (enabled: boolean) => void
}> = (props) => {
  const IconComponent = GOOGLE_APP_ICONS[props.app.id]

  return (
    <div
      class={cn(
        "flex items-center justify-between rounded-lg border p-3 transition-colors",
        !props.isPaid && "opacity-50 pointer-events-none",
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
        disabled={!props.isConnected || !props.isPaid}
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
            <Show when={props.account.isActive}>
              <Badge variant="default" class="text-[10px] px-1.5 py-0 gap-1">
                <Check class="h-3 w-3" />
                Active
              </Badge>
            </Show>
            <Show when={props.account.isPrimary}>
              <Badge variant="secondary" class="text-[10px] px-1.5 py-0">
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
        <Show when={!props.account.isActive}>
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
  const userQuery = useUser()
  const googleStatus = useGoogleStatus()
  const updateSettings = useUpdateGoogleSettings()
  const updateAccount = useUpdateGoogleAccount()
  const disconnectAccount = useDisconnectGoogleAccount()
  const { connect, isConnecting } = useGoogleOAuth()
  const { showConfirmationDialog } = useConfirmationDialog()
  const modal = useModal()

  const isPaid = createMemo(() => {
    if (userQuery.isLoading) return false
    return (userQuery.data?.planTier ?? 0) >= 1
  })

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
    if (s.driveEnabled) count++
    if (s.homeEnabled) count++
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

  const openSubscription = () => {
    modal.createOpenHandler(ModalId.settings, "general")()
  }

  return (
    <div class="p-4 space-y-6 h-full overflow-y-auto">
      {/* Free User CTA */}
      <Show when={!isPaid() && !userQuery.isLoading}>
        <Card class="border-primary/30 bg-linear-to-r from-primary/5 to-primary/10">
          <CardContent class="p-4">
            <div class="flex items-start gap-3">
              <div class="h-10 w-10 rounded-full bg-primary/20 flex items-center justify-center flex-shrink-0">
                <Crown class="h-5 w-5 text-primary" />
              </div>
              <div class="flex-1">
                <h3 class="text-sm font-semibold">
                  Unlock Google Workspace Apps
                </h3>
                <p class="text-xs text-muted-foreground mt-1">
                  Connect your Google account to let Ditto search your emails,
                  manage your calendar, edit documents, and control smart home
                  devices. Available on paid plans.
                </p>
                <Button size="sm" class="mt-3" onClick={openSubscription}>
                  <Crown class="h-3.5 w-3.5 mr-1.5" />
                  Upgrade to Pro
                </Button>
              </div>
            </div>
          </CardContent>
        </Card>
      </Show>

      {/* Connected Accounts */}
      <Show when={isPaid()}>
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
              Ditto uses the active account for Google Workspace tools. Add
              multiple accounts, then choose which one should power Gmail,
              Calendar, Docs, Sheets, Drive, and Home actions. You can also save
              a nickname like Work or Personal to make account selection
              clearer.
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
      </Show>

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
                <For each={[1, 2, 3, 4, 5, 6]}>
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
                    isPaid={isPaid()}
                    onToggle={(enabled) => handleToggle(app, enabled)}
                  />
                )}
              </For>
            </div>
          </Show>
        </CardContent>
      </Card>
    </div>
  )
}

export default AppsTabContent
