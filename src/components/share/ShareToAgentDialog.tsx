import { createMemo, For, onCleanup, Show } from "solid-js"
import type { ChatAgent } from "@/api/chatAgents"
import AgentAvatar from "@/components/shell/AgentAvatar"
import { PERSONAL_MAIN_AGENT } from "@/components/shell/agentPane"
import { Button } from "@/components/ui/button"
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog"
import { msg, T, useT } from "@/i18n"
import {
  type IncomingShare,
  incomingShareText,
} from "@/lib/shareTarget/incomingShare"
import type { ShareTarget } from "@/lib/shareTarget/shareTargets"

const PREVIEW_IMAGES = 4

/**
 * "Share to…" — the agent picker shown when something was shared into Ditto
 * without naming an agent (DITTO-3110). Agents are listed like contacts in a
 * messaging app's share sheet; picking one opens its chat with the share
 * waiting in the composer.
 */
export default function ShareToAgentDialog(props: {
  open: boolean
  share: IncomingShare | undefined
  targets: readonly ShareTarget[]
  agents: readonly ChatAgent[]
  onPick: (target: ShareTarget) => void
  onCancel: () => void
}) {
  const t = useT()
  const text = () => (props.share ? incomingShareText(props.share) : "")
  const images = createMemo(() => {
    const files = props.share?.files ?? []
    const previews = files
      .filter((file) => file.type.startsWith("image/"))
      .slice(0, PREVIEW_IMAGES)
      .map((file) => ({ name: file.name, url: URL.createObjectURL(file) }))
    onCleanup(() =>
      previews.forEach((preview) => URL.revokeObjectURL(preview.url))
    )
    return previews
  })
  const otherFiles = () =>
    (props.share?.files ?? []).filter((file) => !file.type.startsWith("image/"))
  const avatarAgent = (target: ShareTarget): ChatAgent =>
    props.agents.find((agent) => agent.id === target.agentId) ??
    (target.main
      ? PERSONAL_MAIN_AGENT
      : {
          ...PERSONAL_MAIN_AGENT,
          id: target.agentId,
          kind: "chat",
          name: target.name,
        })

  return (
    <Dialog
      open={props.open}
      onOpenChange={(open) => {
        if (!open) props.onCancel()
      }}
    >
      <DialogContent data-testid="share-to-agent-dialog">
        <DialogHeader>
          <DialogTitle>
            <T>Share to…</T>
          </DialogTitle>
          <DialogDescription>
            <T>
              Pick an agent. It opens with this in your message, ready for you
              to review and send.
            </T>
          </DialogDescription>
        </DialogHeader>

        <section
          aria-label={t(msg("What you're sharing"))}
          class="space-y-2 rounded-lg border border-border bg-muted/40 p-3"
          data-testid="share-to-agent-preview"
        >
          <Show when={images().length > 0}>
            <div class="flex gap-2 overflow-x-auto">
              <For each={images()}>
                {(image) => (
                  <img
                    src={image.url}
                    alt={image.name}
                    class="size-16 shrink-0 rounded-md object-cover"
                  />
                )}
              </For>
            </div>
          </Show>
          <Show when={otherFiles().length > 0}>
            <ul class="space-y-1 text-sm">
              <For each={otherFiles()}>
                {(file) => <li class="truncate">{file.name}</li>}
              </For>
            </ul>
          </Show>
          <Show when={text()}>
            <p class="line-clamp-3 whitespace-pre-wrap break-words text-sm text-muted-foreground">
              {text()}
            </p>
          </Show>
        </section>

        <ul
          aria-label={t(msg("Agents"))}
          class="-mx-2 max-h-[50vh] space-y-1 overflow-y-auto px-2"
        >
          <For
            each={props.targets}
            fallback={
              <li class="text-sm text-muted-foreground">
                <T>No agents yet</T>
              </li>
            }
          >
            {(target) => (
              <li>
                <button
                  type="button"
                  class="flex min-h-11 w-full items-center gap-3 rounded-lg px-2 py-2 text-left hover:bg-accent focus-visible:outline-2 focus-visible:outline-ring"
                  data-testid="share-to-agent-target"
                  onClick={() => props.onPick(target)}
                >
                  <AgentAvatar agent={avatarAgent(target)} size={36} />
                  <span class="min-w-0 truncate font-medium">
                    {target.name}
                  </span>
                </button>
              </li>
            )}
          </For>
        </ul>

        <DialogFooter>
          <Button variant="outline" onClick={() => props.onCancel()}>
            <T>Cancel</T>
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}
