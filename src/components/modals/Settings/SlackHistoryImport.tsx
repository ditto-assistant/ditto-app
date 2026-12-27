import { History, Loader2 } from "lucide-solid"
import { Component, createSignal, Show } from "solid-js"
import { type Connection, importConnectionHistory } from "@/api/connectors"
import { Button } from "@/components/ui/button"
import { msg, T, useT } from "@/i18n"
import { notifyError } from "@/lib/errors"

/**
 * Imports the last 90 days of Slack. New connections do this by themselves;
 * accounts connected before the import existed start it here.
 */
const SlackHistoryImport: Component<{
  connection: Connection
  onRefresh: () => void
}> = (props) => {
  const t = useT()
  const [pending, setPending] = createSignal(false)
  const [finished, setFinished] = createSignal(false)
  const importing = () => pending() || props.connection.isCatchingUp

  const start = async () => {
    if (importing()) return
    setPending(true)
    setFinished(false)
    try {
      const { ok, err } = await importConnectionHistory(props.connection.id)
      if (err || !ok) {
        notifyError(err, t, {
          operation: t(msg("Couldn't import your Slack history")),
        })
        return
      }
      setFinished(!ok.started && ok.connection?.isCatchingUp === false)
      props.onRefresh()
    } finally {
      setPending(false)
    }
  }

  return (
    <div class="flex flex-wrap items-center justify-between gap-2 rounded-lg border p-3">
      <div class="min-w-0 flex-1 basis-48 space-y-1">
        <p class="text-sm font-medium">
          <T>Older messages</T>
        </p>
        <p class="text-xs text-muted-foreground" role="status">
          <Show
            when={!importing()}
            fallback={
              <T>
                Importing the last 90 days. Slack limits the speed, so this can
                take hours. You can close this window.
              </T>
            }
          >
            <Show
              when={!props.connection.historyIncomplete}
              fallback={
                <T>
                  The import finished, but Slack no longer lets Ditto read some
                  conversations.
                </T>
              }
            >
              <Show
                when={!finished()}
                fallback={<T>The last 90 days are already imported.</T>}
              >
                <T>Add channel and direct messages from the last 90 days.</T>
              </Show>
            </Show>
          </Show>
        </p>
      </div>
      <Button
        size="sm"
        variant="outline"
        disabled={importing()}
        aria-busy={importing() ? "true" : "false"}
        onClick={() => void start()}
      >
        <Show
          when={importing()}
          fallback={<History class="h-3.5 w-3.5" aria-hidden="true" />}
        >
          <Loader2 class="h-3.5 w-3.5 animate-spin" aria-hidden="true" />
        </Show>
        <Show when={importing()} fallback={<T>Import 90 days</T>}>
          <T>Importing…</T>
        </Show>
      </Button>
    </div>
  )
}

export default SlackHistoryImport
