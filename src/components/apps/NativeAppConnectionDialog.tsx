import { createEffect, createSignal, For, Show } from "solid-js"
import type { NativeApp, NativeAppConnection } from "@/api/nativeApps"
import {
  disconnectNativeApp,
  nativeAppConnectAccess,
  setNativeAppDefault,
} from "@/api/nativeApps"
import {
  useConnectNativeApp,
  useRefreshNativeApps,
} from "@/hooks/useNativeApps"
import { useConfirmationDialog } from "@/hooks/useConfirmationDialog"
import { useAuth } from "@/hooks/useAuth"
import { requestSettings } from "@/hooks/useHomeScreen"
import { getErrorMessage } from "@/types/errors"
import { toast } from "@/lib/toast"
import { msg, T, useT, Var } from "@/i18n"
import { Button } from "@/components/ui/button"
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog"
import { SettingsAppStatusPill } from "@/components/modals/Settings/SettingsAppShell"
import AppIcon from "./AppIcon"
import { AccountReach, HistoryReach } from "./ConnectionReach"
import { nativeAppIconURL } from "./nativeAppBranding"
import type { JSX } from "@solidjs/web"

export default function NativeAppConnectionDialog(props: {
  app?: NativeApp
  open: boolean
  onOpenChange: (open: boolean) => void
  onRetry: () => void
  onManageChat?: (appId: string) => void
  children?: JSX.Element
}) {
  const t = useT()
  const { user } = useAuth()
  const { requestConfirmation } = useConfirmationDialog()
  const connect = useConnectNativeApp()
  const refresh = useRefreshNativeApps()
  const sharedChat = () =>
    props.app?.id === "groupme" ||
    (props.app?.providers.some(
      (provider) => provider.authModel === "chat_connection"
    ) ??
      false)
  const sharedChatOnly = () =>
    !!props.app?.providers.length &&
    props.app.providers.every(
      (provider) => provider.authModel === "chat_connection"
    )
  const sharedChatConnection = (connection: NativeAppConnection) =>
    props.app?.providers.some(
      (provider) =>
        provider.id === connection.provider &&
        provider.authModel === "chat_connection"
    ) ?? false
  const [pending, setPending] = createSignal("")
  // Keep a deliberate read-only choice through refetches, denial and retry.
  // Owner/app/provider keys prevent a choice leaking to another account context.
  const [writeChoices, setWriteChoices] = createSignal<Record<string, boolean>>(
    {}
  )
  const choiceKey = (providerId: string) =>
    JSON.stringify([user()?.uid, props.app?.id, providerId])
  const writeAccess = (providerId: string) =>
    writeChoices()[choiceKey(providerId)] ?? true
  const initialIntent = (provider: NativeApp["providers"][number]) =>
    nativeAppConnectAccess(provider, writeAccess(provider.id))

  let initialOwner = true
  createEffect(
    () => user()?.uid,
    () => {
      if (initialOwner) {
        initialOwner = false
        return
      }
      setPending("")
      props.onOpenChange(false)
    }
  )

  const mutate = async (
    connection: NativeAppConnection,
    disconnect: boolean
  ) => {
    const app = props.app
    const uid = user()?.uid
    if (!app || !uid || pending()) return
    if (
      disconnect &&
      !(await requestConfirmation({
        title: t(msg("Disconnect {{app}}?"), { app: app.name }),
        content: t(
          msg(
            "Ditto will lose access to this account. Workflows that use it may need another connection."
          )
        ),
        confirmLabel: t(msg("Disconnect")),
        drawerPriority: true,
        variant: "destructive",
      }))
    )
      return
    if (user()?.uid !== uid) return
    setPending(connection.id)
    try {
      if (disconnect) {
        const result = await disconnectNativeApp(app.id, connection)
        if (result.warning && user()?.uid === uid) {
          let manageUrl = ""
          try {
            const url = new URL(result.manageUrl ?? "")
            if (url.protocol === "https:" && !url.username && !url.password)
              manageUrl = url.href
          } catch {
            /* No provider management link. */
          }
          toast.warning(result.warning, {
            important: true,
            action: manageUrl
              ? {
                  label: t(msg("Manage provider access")),
                  onClick: () =>
                    window.open(manageUrl, "_blank", "noopener,noreferrer"),
                }
              : undefined,
          })
        }
      } else await setNativeAppDefault(app.id, connection)
      if (user()?.uid === uid) refresh()
    } catch (error) {
      if (user()?.uid === uid) toast.error(getErrorMessage(error))
    } finally {
      if (user()?.uid === uid) setPending("")
    }
  }

  const editingIntent = (connection: NativeAppConnection) => ({
    connectionId: connection.id,
    access: "read_write" as const,
  })
  const enableEditing = async (connection: NativeAppConnection) => {
    const app = props.app,
      uid = user()?.uid
    if (!app || !uid) return
    const intent = editingIntent(connection)
    if (!connect.isChecking(app.id, connection.provider, intent)) {
      const confirmed = await requestConfirmation({
        title: t(msg("Enable editing for {{account}}?"), {
          account: connection.alias || connection.label || app.name,
        }),
        content:
          app.id === "teamsnap"
            ? t(
                msg(
                  "Allow Ditto to create and edit events and locations, and create Classic discussion topics and posts. TeamSnap will ask you to approve read and write access. Your team permissions still apply."
                )
              )
            : t(
                msg(
                  "Allow Ditto to make changes using this account. You'll review the additional permissions before authorizing."
                )
              ),
        confirmLabel: t(msg("Enable editing")),
        drawerPriority: true,
      })
      if (!confirmed) return
    }
    // Recheck the current owner and server eligibility after the confirmation.
    const current = props.app,
      account = current?.connections.find((row) => row.id === connection.id)
    if (
      user()?.uid !== uid ||
      current?.id !== app.id ||
      !current.enabled ||
      account?.status !== "connected" ||
      account.access !== "read" ||
      !account.canEnableEditing ||
      !current.providers.some(
        (provider) =>
          provider.id === connection.provider &&
          provider.canConnect &&
          provider.supportedAccess?.includes("read_write")
      )
    )
      return
    await connect.connect(app.id, connection.provider, intent)
  }

  return (
    <Dialog open={props.open && !!props.app} onOpenChange={props.onOpenChange}>
      <DialogContent class="max-w-lg">
        <Show when={props.app}>
          {(app) => (
            <>
              <DialogHeader>
                <div class="mb-2 h-10 w-10">
                  <AppIcon url={nativeAppIconURL(app())} alt="" />
                </div>
                <DialogTitle>{app().name}</DialogTitle>
                <DialogDescription>{app().description}</DialogDescription>
              </DialogHeader>
              <Show when={!app().enabled}>
                <p class="text-sm text-muted-foreground" role="status">
                  <Show
                    when={sharedChatOnly()}
                    fallback={
                      <T>
                        This integration is paused. You can still disconnect
                        your accounts.
                      </T>
                    }
                  >
                    <T>
                      Agent access is paused. Your chat connection is managed
                      separately.
                    </T>
                  </Show>
                </p>
              </Show>
              <Show when={app().statusUnavailable}>
                <div
                  class="flex flex-wrap items-center justify-between gap-3"
                  role="alert"
                >
                  <p class="text-sm text-muted-foreground">
                    <T>Connection status couldn't be refreshed.</T>
                  </p>
                  <Button
                    variant="outline"
                    class="min-h-11"
                    onClick={props.onRetry}
                  >
                    <T>Try again</T>
                  </Button>
                </div>
              </Show>
              <AccountReach />
              <Show when={app().id === "groupme"}>
                <HistoryReach app={app().name} />
              </Show>
              <div class="divide-y divide-border">
                <For each={app().connections}>
                  {(connection) => (
                    <section class="py-4 first:pt-0">
                      <div class="flex flex-wrap items-start justify-between gap-3">
                        <div class="min-w-0 flex-1">
                          <p class="break-words text-sm font-semibold">
                            {connection.alias ||
                              connection.label ||
                              connection.identity?.email ||
                              app().name}
                          </p>
                          <Show
                            when={
                              connection.identity?.email &&
                              connection.identity.email !== connection.label
                            }
                          >
                            <p class="mt-1 break-all text-xs text-muted-foreground">
                              {connection.identity?.email}
                            </p>
                          </Show>
                          <Show when={connection.isDefault}>
                            <p class="mt-1 text-xs text-muted-foreground">
                              <T>Default account</T>
                            </p>
                          </Show>
                          <Show when={connection.access}>
                            <p class="mt-1 text-xs text-muted-foreground">
                              {connection.access === "read_write" ? (
                                <T>Read and write access</T>
                              ) : (
                                <T>Read only</T>
                              )}
                            </p>
                          </Show>
                        </div>
                        <SettingsAppStatusPill
                          status={
                            connection.status === "connected"
                              ? "connected"
                              : connection.status === "connecting"
                                ? "pending"
                                : "attention"
                          }
                        />
                      </div>
                      <Show when={!sharedChatConnection(connection)}>
                        <div class="mt-3 flex flex-wrap justify-end gap-2">
                          <Show
                            when={
                              app().enabled &&
                              connection.status === "connected" &&
                              connection.access === "read" &&
                              connection.canEnableEditing &&
                              app().providers.some(
                                (provider) =>
                                  provider.id === connection.provider &&
                                  provider.canConnect &&
                                  provider.supportedAccess?.includes(
                                    "read_write"
                                  )
                              )
                            }
                          >
                            <Button
                              variant="outline"
                              class="min-h-11"
                              disabled={!!pending() || !!connect.busyApp()}
                              onClick={() => void enableEditing(connection)}
                            >
                              {connect.isConnecting(
                                app().id,
                                connection.provider,
                                editingIntent(connection)
                              ) ? (
                                <T>Waiting for authorization…</T>
                              ) : connect.isChecking(
                                  app().id,
                                  connection.provider,
                                  editingIntent(connection)
                                ) ? (
                                <T>Check connection</T>
                              ) : (
                                <T>Enable editing</T>
                              )}
                            </Button>
                          </Show>
                          <Show
                            when={
                              app().enabled &&
                              connection.status === "connected" &&
                              !connection.isDefault
                            }
                          >
                            <Button
                              variant="outline"
                              class="min-h-11"
                              disabled={!!pending() || !!connect.busyApp()}
                              onClick={() => void mutate(connection, false)}
                            >
                              <T>Use by default</T>
                            </Button>
                          </Show>
                          <Button
                            variant="ghost"
                            class="min-h-11 text-destructive"
                            disabled={!!pending() || !!connect.busyApp()}
                            onClick={() => void mutate(connection, true)}
                          >
                            <T>Disconnect</T>
                          </Button>
                        </div>
                      </Show>
                    </section>
                  )}
                </For>
              </div>
              <Show
                when={
                  !sharedChatOnly() &&
                  !app().connections.length &&
                  !app().statusUnavailable
                }
              >
                <p class="text-sm text-muted-foreground">
                  <T>
                    Connect your account to use <Var>{app().name}</Var> in
                    Ditto.
                  </T>
                </p>
              </Show>
              <Show when={sharedChat() && app().id !== "groupme"}>
                <p class="text-sm text-muted-foreground">
                  <Show
                    when={app().id === "groupme"}
                    fallback={
                      <T>
                        This uses your existing chat connection. Manage sign-in
                        and disconnection in Chat apps.
                      </T>
                    }
                  >
                    <T>
                      This personal account is shared with GroupMe chat and
                      memory import. Choose it in Chat history after connecting.
                    </T>
                  </Show>
                </p>
                <Button
                  class="min-h-11 w-full"
                  variant="outline"
                  onClick={() => {
                    const appId = app().id
                    props.onOpenChange(false)
                    if (props.onManageChat) props.onManageChat(appId)
                    else requestSettings("apps")
                  }}
                >
                  <T>Manage chat connection</T>
                </Button>
              </Show>
              <For
                each={app().providers.filter(
                  (provider) =>
                    app().enabled &&
                    provider.canConnect &&
                    provider.authModel !== "chat_connection"
                )}
              >
                {(provider) => (
                  <div class="space-y-3">
                    <Show
                      when={provider.supportedAccess?.includes("read_write")}
                    >
                      <label class="flex min-h-11 cursor-pointer items-start gap-3 py-2 has-[:disabled]:cursor-default has-[:disabled]:opacity-60">
                        <input
                          type="checkbox"
                          class="mt-1 h-4 w-4 shrink-0 accent-primary"
                          checked={writeAccess(provider.id)}
                          disabled={
                            !!pending() ||
                            !!connect.busyApp() ||
                            connect.checkApp() === app().id
                          }
                          onChange={(event) => {
                            if (
                              pending() ||
                              connect.busyApp() ||
                              connect.checkApp() === app().id
                            )
                              return
                            setWriteChoices((choices) => ({
                              ...choices,
                              [choiceKey(provider.id)]:
                                event.currentTarget.checked,
                            }))
                          }}
                        />
                        <span class="min-w-0">
                          <span class="block text-sm font-medium">
                            <T>Write access</T>
                          </span>
                          <span class="mt-1 block text-xs leading-5 text-muted-foreground">
                            <Show
                              when={app().id === "teamsnap"}
                              fallback={
                                <T>
                                  Allow Ditto to make changes. Uncheck for
                                  read-only access.
                                </T>
                              }
                            >
                              <T>
                                Create and edit events and locations, and create
                                Classic discussion topics and posts. Uncheck for
                                read-only access.
                              </T>
                            </Show>{" "}
                            <T>
                              Your Ditto tool approval settings still apply.
                            </T>
                          </span>
                        </span>
                      </label>
                    </Show>
                    <Button
                      class="min-h-11 w-full"
                      disabled={!!pending() || !!connect.busyApp()}
                      onClick={() =>
                        void connect.connect(
                          app().id,
                          provider.id,
                          initialIntent(provider)
                        )
                      }
                    >
                      <Show
                        when={
                          !connect.isConnecting(
                            app().id,
                            provider.id,
                            initialIntent(provider)
                          )
                        }
                        fallback={<T>Waiting for authorization…</T>}
                      >
                        <Show
                          when={connect.isChecking(
                            app().id,
                            provider.id,
                            initialIntent(provider)
                          )}
                          fallback={
                            <Show
                              when={app().connections.length > 0}
                              fallback={
                                <T>
                                  Connect <Var>{app().name}</Var>
                                </T>
                              }
                            >
                              <T>Connect another account</T>
                            </Show>
                          }
                        >
                          <T>Check connection</T>
                        </Show>
                      </Show>
                    </Button>
                  </div>
                )}
              </For>
              {props.children}
              <p class="text-xs leading-5 text-muted-foreground">
                <T>
                  Ditto uses your selected account by default. Disconnecting
                  removes its access from Ditto.
                </T>
              </p>
            </>
          )}
        </Show>
      </DialogContent>
    </Dialog>
  )
}
