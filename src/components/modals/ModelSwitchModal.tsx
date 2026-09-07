import { Loader2 } from "lucide-solid"
import { Show } from "solid-js"
import { MAIN_AGENT_ID } from "@/api/modelPolicy"
import { ModelPicker } from "@/components/model-picker/ModelPicker"
import { Button } from "@/components/ui/button"
import {
  Dialog,
  DialogContent,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog"
import { useActiveThreadAgentId } from "@/hooks/useActiveThreadAgentId"
import { useChatAgents } from "@/hooks/useChatAgents"
import { useModelPolicy } from "@/hooks/useModelPolicy"
import { msg, T, useT } from "@/i18n"
import { track } from "@/lib/analytics"
import { restoreFocusAfterModalClose } from "@/lib/modal-accessibility"
import { getPlatformInfo } from "@/lib/platform"
import { cn } from "@/lib/utils"

interface ModelSwitchModalProps {
  isOpen: boolean
  onClose: () => void
  returnFocusTo?: HTMLElement | null
}

/**
 * Quick model switch — a thin dialog around {@link ModelPicker} (compact)
 * bound to the open thread's agent policy. The Main agent's policy is the
 * user's account-wide preference; other agents get their own override the
 * first time you change something here.
 */
export function ModelSwitchModal(props: ModelSwitchModalProps) {
  const t = useT()
  const { isMobile } = getPlatformInfo()
  const agentId = useActiveThreadAgentId()
  const policy = useModelPolicy(agentId)
  const agents = useChatAgents()
  let contentRef: HTMLDivElement | undefined

  const agentName = () => {
    if (agentId() === MAIN_AGENT_ID) return ""
    if (!agents.isSuccess) return ""
    const agent = agents.data?.agents.find((entry) => entry.id === agentId())
    return agent?.name?.trim() ?? ""
  }

  return (
    <Dialog
      open={props.isOpen}
      onOpenChange={(open) => !open && props.onClose()}
    >
      <DialogContent
        ref={(element: HTMLDivElement) => {
          contentRef = element
        }}
        hideCloseButton={isMobile}
        tabIndex={-1}
        onOpenAutoFocus={(event) => {
          if (!isMobile) return
          event.preventDefault()
          requestAnimationFrame(() => contentRef?.focus())
        }}
        onCloseAutoFocus={(event) => {
          event.preventDefault()
          restoreFocusAfterModalClose(props.returnFocusTo)
        }}
        class={cn(
          "flex flex-col gap-0 overflow-hidden p-0",
          // Phones: a full-height sheet (100dvh minus the top safe area) so
          // both control rows and as much list as possible are on screen.
          isMobile
            ? "fixed bottom-0 left-0 right-0 top-auto w-full max-w-none translate-x-0 translate-y-0 rounded-b-none rounded-t-2xl border-t"
            : "max-h-[75vh] max-w-xl"
        )}
        style={
          isMobile
            ? {
                height:
                  "calc(100dvh - env(keyboard-inset-height, 0px) - env(safe-area-inset-top, 0px) - 8px)",
                "max-height":
                  "calc(100dvh - env(keyboard-inset-height, 0px) - env(safe-area-inset-top, 0px) - 8px)",
                "padding-bottom":
                  "calc(env(safe-area-inset-bottom) + env(keyboard-inset-height, 0px))",
              }
            : undefined
        }
        data-model-switch-modal="true"
        data-model-policy-agent={agentId()}
      >
        <DialogHeader class="sticky top-0 z-10 gap-0 space-y-0 border-b bg-background px-4 py-3">
          <DialogTitle class="flex items-baseline gap-2 text-base font-semibold">
            <T>Models</T>
            <Show when={agentName()}>
              {(name) => (
                <span class="truncate text-xs font-normal text-muted-foreground">
                  {t(msg("for {{agent}}"), { agent: name() })}
                </span>
              )}
            </Show>
            <Show when={policy.inherited() && agentId() !== MAIN_AGENT_ID}>
              <span class="rounded-full bg-muted px-1.5 py-px text-[10px] font-medium text-muted-foreground">
                <T>Inherits main</T>
              </span>
            </Show>
          </DialogTitle>
        </DialogHeader>
        <ModelPicker
          variant="compact"
          value={policy.policy()}
          onChange={(next) => {
            track("settings", { action: "update", context: "model" })
            policy.update(next)
          }}
          pendingModel={policy.pendingModel()}
          autoFocusSearch
          class="min-h-0 flex-1"
        />
        {/* Selecting a model keeps the dialog open so reasoning, routing and
            fusion can be adjusted in place; Done (or Escape / the close
            button) dismisses it. Saves are optimistic, so the footer only
            shows a spinner while one is in flight. */}
        <DialogFooter class="shrink-0 flex-row items-center justify-end gap-2 border-t bg-background px-4 py-2">
          <Show when={policy.isSaving()}>
            <Loader2
              class="h-4 w-4 animate-spin text-muted-foreground"
              aria-label={t(msg("Saving"))}
              data-model-switch-saving="true"
            />
          </Show>
          <Button
            type="button"
            size="sm"
            onClick={props.onClose}
            data-model-switch-done="true"
          >
            <T>Done</T>
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}
