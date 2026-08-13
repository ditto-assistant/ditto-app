import { ListTree, Pencil, Trash2 } from "@/components/v2/V2AppIcons"
import { type Component, createMemo, createSignal, For, Show } from "solid-js"
import type { GraphKey } from "@/api/appStore"
import { Button } from "@/components/ui/button"
import ErrorState from "@/components/ui/ErrorState"
import { useConfirmationDialog } from "@/hooks/useConfirmationDialog"
import { useGraphKeys, useRevokeGraphKey } from "@/hooks/useAppStore"
import { msg, T, useT, Var } from "@/i18n"
import GraphKeyThreadEditor from "./GraphKeyThreadEditor"
import GraphKeyToolEditor from "./GraphKeyToolEditor"

// Short, human date for distinguishing same-named keys, e.g. "Jun 21".
function shortDate(iso: string): string {
  if (!iso) return ""
  const d = new Date(iso)
  if (Number.isNaN(d.getTime())) return ""
  return d.toLocaleDateString(undefined, {
    year: "numeric",
    month: "short",
    day: "numeric",
  })
}

// GraphKeysList — lists a dedicated graph's existing keys and lets the owner edit
// each key's MCP tool surface, reusing the same ToolPicker as the create flow.
const GraphKeysList: Component<{ appId: string }> = (props) => {
  const t = useT()
  const keys = useGraphKeys(() => props.appId)
  const revoke = useRevokeGraphKey()
  const { showConfirmationDialog } = useConfirmationDialog()

  const confirmRevoke = (k: GraphKey) => {
    showConfirmationDialog({
      title: t(msg("Revoke key")),
      content: t(
        msg(
          'Revoke "{{name}}"? Any CI/agent using it stops working immediately. This can\'t be undone.'
        ),
        { name: k.name || t(msg("Key #{{id}}"), { id: k.keyID }) }
      ),
      confirmLabel: t(msg("Revoke")),
      variant: "destructive",
      onConfirm: () => revoke.mutate({ appId: props.appId, keyId: k.keyID }),
    })
  }

  const list = createMemo<GraphKey[]>(() =>
    keys.isPending ? [] : (keys.data?.keys ?? [])
  )

  const [editFor, setEditFor] = createSignal<number | null>(null)
  const [threadsFor, setThreadsFor] = createSignal<number | null>(null)

  return (
    <>
      <Show when={keys.isError && list().length === 0}>
        <div class="mt-2 space-y-1.5">
          <p class="text-[11px] font-medium text-muted-foreground">
            <T>Keys</T>
          </p>
          <ErrorState
            class="p-2"
            title={t(msg("Couldn't load keys"))}
            message={t(msg("Your graph keys couldn't be fetched."))}
            onRetry={() => keys.refetch()}
          />
        </div>
      </Show>
      <Show when={list().length > 0}>
        <div class="mt-2 space-y-1.5">
          <p class="text-[11px] font-medium text-muted-foreground">
            <T>Keys</T>
          </p>
          <For each={list()}>
            {(k) => (
              <div class="rounded border border-border/60 p-2">
                <div class="flex items-center justify-between gap-2">
                  <div class="min-w-0">
                    <p class="truncate text-xs">
                      {k.name || t(msg("Key #{{id}}"), { id: k.keyID })}
                    </p>
                    <p class="truncate text-[11px] text-muted-foreground">
                      {k.tools && k.tools.length
                        ? t(msg("{{count}} tools"), { count: k.tools.length })
                        : t(msg("all tools"))}
                      <Show when={shortDate(k.createdAt)}>
                        {" · "}
                        <T>
                          created <Var>{shortDate(k.createdAt)}</Var>
                        </T>
                      </Show>
                    </p>
                  </div>
                  <div class="flex shrink-0 items-center gap-1">
                    <Button
                      variant="ghost"
                      size="sm"
                      onClick={() => {
                        setThreadsFor(null)
                        setEditFor(editFor() === k.keyID ? null : k.keyID)
                      }}
                    >
                      <Pencil class="h-3 w-3" /> <T>Edit tools</T>
                    </Button>
                    <Button
                      variant="ghost"
                      size="sm"
                      onClick={() => {
                        setEditFor(null)
                        setThreadsFor(threadsFor() === k.keyID ? null : k.keyID)
                      }}
                    >
                      <ListTree class="h-3 w-3" /> <T>Threads</T>
                    </Button>
                    <Button
                      variant="ghost"
                      size="sm"
                      class="text-muted-foreground hover:text-destructive"
                      disabled={revoke.isPending}
                      onClick={() => confirmRevoke(k)}
                      aria-label={t(msg("Revoke key"))}
                      title={t(msg("Revoke this key"))}
                    >
                      <Trash2 class="h-3 w-3" />
                    </Button>
                  </div>
                </div>
                <Show when={editFor() === k.keyID}>
                  <div class="mt-2">
                    <GraphKeyToolEditor
                      keyId={k.keyID}
                      initialTools={k.tools}
                      onSaved={() => setEditFor(null)}
                    />
                  </div>
                </Show>
                <Show when={threadsFor() === k.keyID}>
                  <div class="mt-2">
                    <GraphKeyThreadEditor
                      appId={props.appId}
                      keyId={k.keyID}
                      onSaved={() => setThreadsFor(null)}
                    />
                  </div>
                </Show>
              </div>
            )}
          </For>
        </div>
      </Show>
    </>
  )
}

export default GraphKeysList
