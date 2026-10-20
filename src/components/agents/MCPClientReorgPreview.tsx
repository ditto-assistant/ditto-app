import { createMutation } from "@tanstack/solid-query"
import { createEffect, createSignal, For, Show } from "solid-js"
import {
  type MCPClientReorgItem,
  previewMCPClientReorg,
} from "@/api/mcpCleanup"
import { Button } from "@/components/ui/button"
import { useActiveGraphKgID } from "@/hooks/useActiveGraph"
import { useAuth } from "@/hooks/useAuth"
import { msg, T, useT } from "@/i18n"
import { notifyError } from "@/lib/errors"

/** This component deliberately has no approve/apply action. */
export default function MCPClientReorgPreview() {
  const kg = useActiveGraphKgID()
  const { user } = useAuth()
  const t = useT()
  const [items, setItems] = createSignal<MCPClientReorgItem[]>([])
  const [cursor, setCursor] = createSignal("")
  const [scanned, setScanned] = createSignal(0)
  const [started, setStarted] = createSignal(false)
  let generation = 0
  createEffect(() => {
    void kg()
    void user()?.uid
    generation++
    setItems([])
    setCursor("")
    setScanned(0)
    setStarted(false)
  })
  const preview = createMutation(() => ({
    mutationFn: (input: {
      kg: string | undefined
      uid: string | undefined
      after: string
      generation: number
    }) => previewMCPClientReorg(input.kg, input.after),
    onSuccess: (result, input) => {
      if (
        input.generation !== generation ||
        input.kg !== kg() ||
        input.uid !== user()?.uid
      )
        return
      setItems((previous) => [...previous, ...result.items])
      setCursor(result.nextCursor)
      setScanned((count) => count + result.scanned)
      setStarted(true)
    },
    onError: (error: unknown, input) => {
      if (
        input.generation !== generation ||
        input.kg !== kg() ||
        input.uid !== user()?.uid
      )
        return
      notifyError(error, t, {
        operation: msg("Couldn't preview MCP organization"),
        where: "mcp-client-reorg-preview",
      })
    },
  }))
  return (
    <section
      aria-label={t(msg("Client reorganization preview"))}
      class="space-y-3 rounded-lg border border-border p-3"
    >
      <p class="text-sm">
        <T>
          Preview how existing MCP memories would be organized into connected
          app threads. This preview does not move memories or create agents.
        </T>
      </p>
      <Button
        variant="outline"
        disabled={
          preview.isPending || kg() === undefined || (started() && !cursor())
        }
        onClick={() =>
          kg() !== undefined &&
          preview.mutate({
            kg: kg(),
            uid: user()?.uid,
            after: cursor(),
            generation,
          })
        }
      >
        <Show when={!preview.isPending} fallback={<T>Preparing preview…</T>}>
          <Show when={cursor()} fallback={<T>Preview client organization</T>}>
            <T>Continue preview</T>
          </Show>
        </Show>
      </Button>
      <Show when={started()}>
        <p role="status" class="text-xs text-muted-foreground">
          <T>Memories inspected:</T> {scanned()}. <T>No changes applied.</T>
        </p>
      </Show>
      <For each={items()}>
        {(item) => (
          <div class="space-y-1 border-t border-border pt-2 text-sm">
            <p class="font-medium">{item.title}</p>
            <p>
              {item.client?.name ?? t(msg("Needs review"))} · {item.threadTitle}
            </p>
            <p class="text-xs text-muted-foreground">{item.reason}</p>
          </div>
        )}
      </For>
    </section>
  )
}
