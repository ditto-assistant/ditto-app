import { Pencil, Trash2 } from "lucide-solid"
import { type Component, createMemo, createSignal, For, Show } from "solid-js"
import type { GraphKey } from "@/api/appStore"
import type { MCPTool } from "@/api/mcpTools"
import { Button } from "@/components/ui/button"
import { useConfirmationDialog } from "@/hooks/useConfirmationDialog"
import {
  useGraphKeys,
  useMCPTools,
  useRevokeGraphKey,
  useUpdateGraphKeyTools,
} from "@/hooks/useAppStore"
import ToolPicker from "./ToolPicker"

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
  const keys = useGraphKeys(() => props.appId)
  const mcpTools = useMCPTools()
  const updateTools = useUpdateGraphKeyTools()
  const revoke = useRevokeGraphKey()
  const { showConfirmationDialog } = useConfirmationDialog()

  const confirmRevoke = (k: GraphKey) => {
    showConfirmationDialog({
      title: "Revoke key",
      content: `Revoke "${k.name || `Key #${k.keyID}`}"? Any CI/agent using it stops working immediately. This can't be undone.`,
      confirmLabel: "Revoke",
      variant: "destructive",
      onConfirm: () => revoke.mutate({ appId: props.appId, keyId: k.keyID }),
    })
  }

  const allTools = createMemo<MCPTool[]>(() =>
    mcpTools.isLoading ? [] : (mcpTools.data?.tools ?? [])
  )
  const allNames = createMemo(() => allTools().map((t) => t.name))
  const list = createMemo<GraphKey[]>(() =>
    keys.isLoading ? [] : (keys.data?.keys ?? [])
  )

  const [editFor, setEditFor] = createSignal<number | null>(null)
  const [sel, setSel] = createSignal<string[]>([])

  const startEdit = (keyID: number, tools: string[] | null | undefined) => {
    // Empty tools = "all"; seed the picker with the full set so the user sees it.
    setSel(tools && tools.length ? [...tools] : [...allNames()])
    setEditFor(keyID)
  }
  const toggle = (name: string) =>
    setSel((s) =>
      s.includes(name) ? s.filter((x) => x !== name) : [...s, name]
    )
  const save = (keyID: number) => {
    const all = allNames()
    // Don't save against an unloaded catalog — the all-vs-subset comparison
    // would be meaningless and could wrongly clear the key's tools.
    if (all.length === 0) return
    // "All" only when every catalog tool is selected (compare names, not just
    // count — a count match with a changed catalog would over-broaden the key).
    const isAll =
      sel().length === all.length && all.every((t) => sel().includes(t))
    const tools = isAll ? [] : sel()
    updateTools.mutate(
      { keyId: keyID, tools },
      { onSuccess: () => setEditFor(null) }
    )
  }

  return (
    <Show when={list().length > 0}>
      <div class="mt-2 space-y-1.5">
        <p class="text-[11px] font-medium text-muted-foreground">Keys</p>
        <For each={list()}>
          {(k) => (
            <div class="rounded border border-border/60 p-2">
              <div class="flex items-center justify-between gap-2">
                <div class="min-w-0">
                  <p class="truncate text-xs">{k.name || `Key #${k.keyID}`}</p>
                  <p class="truncate text-[11px] text-muted-foreground">
                    {k.tools && k.tools.length
                      ? `${k.tools.length} tools`
                      : "all tools"}
                    <Show when={shortDate(k.createdAt)}>
                      {" · "}created {shortDate(k.createdAt)}
                    </Show>
                  </p>
                </div>
                <div class="flex shrink-0 items-center gap-1">
                  <Button
                    variant="ghost"
                    size="sm"
                    onClick={() =>
                      editFor() === k.keyID
                        ? setEditFor(null)
                        : startEdit(k.keyID, k.tools)
                    }
                  >
                    <Pencil class="h-3 w-3" /> Edit tools
                  </Button>
                  <Button
                    variant="ghost"
                    size="sm"
                    class="text-muted-foreground hover:text-destructive"
                    disabled={revoke.isPending}
                    onClick={() => confirmRevoke(k)}
                    aria-label="Revoke key"
                    title="Revoke this key"
                  >
                    <Trash2 class="h-3 w-3" />
                  </Button>
                </div>
              </div>
              <Show when={editFor() === k.keyID}>
                <div class="mt-2">
                  <ToolPicker
                    tools={allTools()}
                    selected={(n) => sel().includes(n)}
                    onToggle={toggle}
                  />
                  <div class="mt-2 flex justify-end">
                    <Button
                      size="sm"
                      disabled={updateTools.isPending}
                      onClick={() => save(k.keyID)}
                    >
                      Save
                    </Button>
                  </div>
                </div>
              </Show>
            </div>
          )}
        </For>
      </div>
    </Show>
  )
}

export default GraphKeysList
