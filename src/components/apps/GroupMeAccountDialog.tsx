import ConnectorLogo from "@/components/connectors/ConnectorLogo"
import { createSignal, Show } from "solid-js"
import {
  ConnectionListSchema,
  connectProvider,
  disconnectConnection,
} from "@/api/connectors"
import { useNativeApps } from "@/hooks/useNativeApps"
import { useFeature } from "@/hooks/useFeatures"
import { useRetainedQueryData } from "@/hooks/useRetainedQueryData"
import { msg, T, useT } from "@/i18n"
import { useDittoQuery } from "@/lib/useDittoQuery"
import { notifyError } from "@/lib/errors"
import { Button } from "@/components/ui/button"
import { SettingsAppDialog } from "@/components/modals/Settings/SettingsAppShell"
import NativeAppConnectionDialog from "./NativeAppConnectionDialog"

/** One GroupMe connection for chats and agent tools, with sync as a setting. */
export default function GroupMeAccountDialog(props: {
  onClose: () => void
  historyActive?: boolean
}) {
  const query = useNativeApps()
  const t = useT()
  const syncEnabled = useFeature("groupme_history_sync")
  const [syncPending, setSyncPending] = createSignal(false)
  const data = useRetainedQueryData(query)
  const app = () => data()?.apps.find((entry) => entry.id === "groupme")
  const account = () => {
    const connected =
      app()?.connections.filter((entry) => entry.status === "connected") ?? []
    return connected.find((entry) => entry.isDefault) ?? connected[0]
  }
  const historyQuery = useDittoQuery({
    queryKey: "connector-connections",
    url: (uid) => `/api/v5/users/${encodeURIComponent(uid)}/connections`,
    schema: ConnectionListSchema,
    transform: (value) => value.connections,
    enabled: () => !!account(),
    staleTime: 30_000,
  })
  const historyData = useRetainedQueryData(historyQuery)
  const history = () =>
    historyData()?.find(
      (entry) => entry.provider === "groupme" && entry.status !== "disconnected"
    )
  const historyActive = () =>
    syncEnabled() &&
    history()?.status === "active" &&
    !history()?.needsReconnect
  const changeSync = async (enabled: boolean) => {
    const selected = account()
    if (!syncEnabled() || !selected || syncPending() || !historyQuery.isSuccess)
      return
    setSyncPending(true)
    try {
      if (enabled) {
        const result = await connectProvider("groupme", {
          nativeConnectionID: selected.id,
        })
        if (result.err) throw result.err
        if (!result.ok.connection)
          throw new Error("GroupMe sync could not be started")
      } else {
        const connection = history()
        if (!connection) return
        const result = await disconnectConnection(connection.id)
        if (result.err) throw result.err
      }
      await historyQuery.refetch()
    } catch (error) {
      notifyError(error, t, {
        operation: t(msg("Couldn't update GroupMe sync")),
        where: "Connections › GroupMe",
      })
    } finally {
      setSyncPending(false)
    }
  }
  const close = (open: boolean) => {
    if (!open) props.onClose()
  }
  return (
    <Show
      when={app()}
      fallback={
        <SettingsAppDialog
          open
          onOpenChange={close}
          name="GroupMe"
          icon={
            <ConnectorLogo
              avatar
              logoKey="groupme"
              provider="groupme"
              size={22}
            />
          }
          status={
            query.isPending || query.isPlaceholderData ? "pending" : "attention"
          }
          description={<T>Connect your personal GroupMe account.</T>}
        >
          <Show
            when={query.isPending || query.isPlaceholderData}
            fallback={
              <div role="alert" class="space-y-3 p-4">
                <p>
                  <T>Account setup couldn't be loaded. Try again.</T>
                </p>
                <Button variant="outline" onClick={() => void query.refetch()}>
                  <T>Try again</T>
                </Button>
              </div>
            }
          >
            <p role="status" class="p-4">
              <T>Loading account setup…</T>
            </p>
          </Show>
        </SettingsAppDialog>
      }
    >
      {(nativeApp) => (
        <NativeAppConnectionDialog
          app={{
            ...nativeApp(),
            description:
              "Read conversations and send approved group messages in Ditto.",
          }}
          open
          onOpenChange={close}
          onRetry={() => void query.refetch()}
        >
          <section class="border-t border-border pt-4">
            <label class="flex items-start gap-3 text-sm">
              <input
                type="checkbox"
                checked={historyActive()}
                disabled={
                  !syncEnabled() ||
                  !account() ||
                  syncPending() ||
                  !historyQuery.isSuccess
                }
                onChange={(event) => {
                  const input = event.currentTarget
                  const enabled = input.checked
                  input.checked = historyActive()
                  void changeSync(enabled)
                }}
                class="mt-1"
              />
              <span>
                <span class="block font-medium">
                  <T>Sync group messages to memory</T>
                </span>
                <span class="mt-1 block text-xs text-muted-foreground">
                  <Show
                    when={syncEnabled()}
                    fallback={
                      <T>
                        History sync is currently unavailable. Your saved
                        messages are kept.
                      </T>
                    }
                  >
                    <T>
                      Saves messages when you or your agents use GroupMe in
                      Ditto. Older saved messages are kept.
                    </T>
                  </Show>
                </span>
              </span>
            </label>
            <Show when={syncEnabled() && account() && historyQuery.isError}>
              <div role="alert" class="mt-3 space-y-2 text-sm">
                <p>
                  <T>Sync settings couldn't be loaded. Try again.</T>
                </p>
                <Button
                  variant="outline"
                  onClick={() => void historyQuery.refetch()}
                >
                  <T>Try again</T>
                </Button>
              </div>
            </Show>
            <p class="mt-4 text-xs text-muted-foreground">
              powered by GroupMe®
            </p>
          </section>
        </NativeAppConnectionDialog>
      )}
    </Show>
  )
}
