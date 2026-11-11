import {
  AlertTriangle,
  Check,
  Home,
  Link,
  Plus,
  Trash2,
  Unlink,
} from "@/components/shell/AppIcons"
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
import { Input } from "@/components/ui/input"
import { Skeleton } from "@/components/ui/skeleton"
import { Switch } from "@/components/ui/switch"
import { createStore, reconcile } from "solid-js"
import { useConfirmationDialog } from "@/hooks/useConfirmationDialog"
import { useFeature } from "@/hooks/useFeatures"
import { useRetainedQueryData } from "@/hooks/useRetainedQueryData"
import {
  useDisconnectGoogleAccount,
  useGoogleStatus,
  useUpdateGoogleAccount,
  useUpdateGoogleSettings,
} from "@/hooks/useGoogleApps"
import { useGoogleOAuth } from "@/hooks/useGoogleOAuth"
import { msg, T, useT, Var } from "@/i18n"
import { track } from "@/lib/analytics"
import { cn } from "@/lib/utils"
import type { GoogleAccount } from "@/api/apps"
import { SettingsAppSection } from "./SettingsAppShell"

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

const HomeCard: Component<{
  enabled: boolean
  isConnected: boolean
  isUpdating: boolean
  needsReconnect: boolean
  isConnecting: boolean
  onToggle: (enabled: boolean) => void
  onReconnect: () => void
}> = (props) => {
  const t = useT()
  return (
    <div
      data-testid="google-home-card"
      class={cn(
        "rounded-lg border p-3 transition-colors",
        props.enabled && props.isConnected
          ? "border-primary/30 bg-primary/5"
          : "border-border"
      )}
    >
      <div class="flex items-center justify-between">
        <div class="flex items-center gap-3 min-w-0">
          <div class="h-10 w-10 rounded-lg bg-muted/50 flex items-center justify-center flex-shrink-0">
            <Home class="h-6 w-6" aria-hidden="true" />
          </div>
          <div class="min-w-0">
            <div class="flex items-center gap-2">
              <span class="text-sm font-medium">Google Home</span>
              <Badge variant="secondary" class="text-[10px]">
                <T>Early access</T>
              </Badge>
            </div>
            <p class="text-xs text-muted-foreground mt-0.5">
              <T>
                See and control your smart home devices. Ditto asks before it
                changes anything.
              </T>
            </p>
          </div>
        </div>
        <Switch
          checked={props.enabled}
          onChange={props.onToggle}
          disabled={!props.isConnected || props.isUpdating}
          aria-label={t(msg("Toggle {{name}}"), { name: "Google Home" })}
          class="ml-3 flex-shrink-0"
        />
      </div>
      <Show when={props.enabled && props.needsReconnect}>
        <div
          role="note"
          class="mt-3 flex flex-wrap items-center justify-between gap-2 border-t border-border pt-3"
        >
          <p class="text-xs text-muted-foreground">
            <T>
              Reconnect Google so it can grant access to your home. Google
              currently offers this to Google Home Premium Advanced households
              in the US.
            </T>
          </p>
          <Button
            variant="outline"
            size="sm"
            onClick={props.onReconnect}
            disabled={props.isConnecting}
          >
            {props.isConnecting ? (
              <T>Connecting...</T>
            ) : (
              <T>Reconnect Google</T>
            )}
          </Button>
        </div>
      </Show>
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

  createEffect(
    () => props.account.nickname,
    (nickname) => {
      setNickname(nickname)
    }
  )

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

/**
 * Google Workspace as one app: the accounts Ditto can act as, and which
 * Workspace services those accounts expose as tools.
 *
 * These were two separate cards on the Apps tab. They are one thing — an
 * account is useless without services and a service does nothing without an
 * account — so they are two sections of one dialog now.
 */
export const GoogleWorkspacePanel: Component = () => {
  const t = useT()
  const googleStatus = useGoogleStatus()
  const updateSettings = useUpdateGoogleSettings()
  const updateAccount = useUpdateGoogleAccount()
  const disconnectAccount = useDisconnectGoogleAccount()
  const { connect, isConnecting } = useGoogleOAuth()
  const { showConfirmationDialog } = useConfirmationDialog()
  const googleHomeAvailable = useFeature("google_home")
  // The status response cannot say whether a connected account granted the
  // Home scope, so after switching Home on we ask for a reconnect once; the
  // auth URL then includes the Home scope because homeEnabled is saved.
  const [homeNeedsReconnect, setHomeNeedsReconnect] = createSignal(false)

  // Retained + keyed rows: a background status refresh must not blank the
  // account list or remount the open nickname editor (#2628).
  const googleStatusData = useRetainedQueryData(googleStatus)
  const status = () => googleStatusData() ?? null
  const [accounts, setAccounts] = createStore<GoogleAccount[]>([])
  createEffect(
    () => [...(status()?.accounts ?? [])],
    (accounts) => {
      setAccounts((state) => {
        reconcile([...accounts], "id")(state)
      })
    }
  )

  const handleToggle = (app: AppInfo, enabled: boolean) => {
    track("apps", { action: enabled ? "enable" : "disable", app: app.id })
    updateSettings.mutate({ [app.settingsKey]: enabled })
  }

  const handleHomeToggle = (enabled: boolean) => {
    track("apps", { action: enabled ? "enable" : "disable", app: "home" })
    void updateSettings
      .mutate({ homeEnabled: enabled })
      .then(() => setHomeNeedsReconnect(enabled))
      .catch(() => {
        // onError in useUpdateGoogleSettings already notified the user.
      })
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
    <>
      <SettingsAppSection
        title={<T>Accounts</T>}
        description={
          <T>
            Ditto uses the primary account for Workspace tools. Add more, then
            choose which one powers Gmail, Calendar, Docs, Sheets, and Drive.
          </T>
        }
      >
        <div
          role="note"
          aria-label={t(msg("Google verification notice"))}
          class="flex gap-3 rounded-lg border border-amber-500/30 bg-amber-500/10 p-3"
        >
          <AlertTriangle class="mt-0.5 h-4 w-4 shrink-0 text-amber-600 dark:text-amber-400" />
          <div class="space-y-1">
            <p class="text-xs font-medium text-foreground">
              <T>Google verification is in progress</T>
            </p>
            <p class="text-xs leading-relaxed text-muted-foreground">
              <T>
                Google has not yet approved Ditto for expanded Workspace access.
                Full Drive access requires additional verification and a
                security audit. The broader Gmail access we're working toward
                does too. Until that review is complete, Google may show an
                “unverified app” warning when you connect. This review is common
                for apps requesting broad account permissions; please review the
                permissions Google shows before continuing.
              </T>
            </p>
          </div>
        </div>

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
                      <T>We couldn&apos;t check your Google connection.</T>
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
                <div class="py-4 text-center">
                  <Unlink class="mx-auto mb-2 h-8 w-8 text-muted-foreground opacity-40" />
                  <p class="text-sm text-muted-foreground">
                    <T>No Google accounts connected</T>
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

        <Button
          variant="outline"
          size="sm"
          onClick={() => {
            track("apps", { action: "connect_google" })
            connect()
          }}
          disabled={isConnecting()}
        >
          <Plus class="mr-1 h-4 w-4" />
          {isConnecting() ? <T>Connecting...</T> : <T>Add account</T>}
        </Button>
      </SettingsAppSection>

      <SettingsAppSection
        title={<T>Services</T>}
        description={
          <T>Turn a service off to take its tools away from Ditto.</T>
        }
      >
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
            <Show when={googleHomeAvailable()}>
              <HomeCard
                enabled={status()?.homeEnabled ?? false}
                isConnected={status()?.isConnected ?? false}
                isUpdating={updateSettings.isPending}
                needsReconnect={homeNeedsReconnect()}
                isConnecting={isConnecting()}
                onToggle={handleHomeToggle}
                onReconnect={() => {
                  track("apps", { action: "connect_google", app: "home" })
                  connect()
                }}
              />
            </Show>
          </div>
        </Show>
      </SettingsAppSection>
    </>
  )
}
