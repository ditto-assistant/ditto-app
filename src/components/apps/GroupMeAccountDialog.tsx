import ConnectorLogo from "@/components/connectors/ConnectorLogo"
import { Show } from "solid-js"
import { useNativeApps } from "@/hooks/useNativeApps"
import { useRetainedQueryData } from "@/hooks/useRetainedQueryData"
import { T } from "@/i18n"
import { Button } from "@/components/ui/button"
import { SettingsAppDialog } from "@/components/modals/Settings/SettingsAppShell"
import NativeAppConnectionDialog from "./NativeAppConnectionDialog"

/** Reuse the existing account lifecycle and OAuth UI from the chat dialog. */
export default function GroupMeAccountDialog(props: { onClose: () => void }) {
  const query = useNativeApps()
  const data = useRetainedQueryData(query)
  const app = () => data()?.apps.find((entry) => entry.id === "groupme")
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
      {(account) => (
        <NativeAppConnectionDialog
          app={account()}
          open
          onOpenChange={close}
          onRetry={() => void query.refetch()}
          onManageChat={props.onClose}
        />
      )}
    </Show>
  )
}
