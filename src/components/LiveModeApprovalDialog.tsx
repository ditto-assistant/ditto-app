import { Megaphone } from "lucide-solid"
import { Show } from "solid-js"
import { Button } from "@/components/ui/button"
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog"
import type { PendingApproval } from "@/contexts/LiveModeContext"
import { isDelegatedApproval } from "@/lib/liveDelegatedApproval"
import { msg, T, useT } from "@/i18n"

/** Shared by the live call and simulator review. Only the caller owns the
 * decision side effect; displaying this component never approves anything. */
export function LiveModeApprovalDialog(props: {
  approval: PendingApproval
  onDecision: (approved: boolean) => void
  /** True only while this platform confirms the screen is visibly on. */
  screenVisible?: boolean
}) {
  const t = useT()
  const argument = (key: string): string | undefined => {
    const value = props.approval.args[key]
    return typeof value === "string" && value.trim() ? value : undefined
  }
  const delegated = () => isDelegatedApproval(props.approval)
  const verbalAllowed = () => props.screenVisible !== false
  return (
    <Dialog open onOpenChange={(open) => !open && props.onDecision(false)}>
      <DialogContent role="alertdialog" class="feedback-dialog sm:max-w-md">
        <DialogHeader class="feedback-dialog-header">
          <div class="top-drawer-feedback-heading">
            <span class="top-drawer-feedback-icon">
              <Megaphone size={20} aria-hidden="true" />
            </span>
            <DialogTitle class="top-drawer-feedback-title">
              {delegated()
                ? t(msg("Approve this action from {{agent}}?"), {
                    agent: argument("agent") ?? t(msg("your agent")),
                  })
                : props.approval.name === "file_feedback_for_team"
                  ? t(msg("Send feedback to the Ditto team?"))
                  : t(msg("Allow {{name}}?"), { name: props.approval.name })}
            </DialogTitle>
          </div>
          <DialogDescription as="div" class="top-drawer-feedback-description">
            <Show when={argument("title")}>
              {(title) => <p class="mt-1 text-sm font-medium">{title()}</p>}
            </Show>
            <Show when={argument("summary")}>
              {(summary) => (
                <p class="mt-0.5 text-sm text-muted-foreground">{summary()}</p>
              )}
            </Show>
            <Show when={delegated() && argument("details")}>
              {(details) => (
                <p class="mt-2 max-h-40 overflow-y-auto whitespace-pre-wrap break-words rounded-md bg-muted px-3 py-2 text-xs text-muted-foreground">
                  {details()}
                </p>
              )}
            </Show>
            <p class="mt-2 text-sm text-muted-foreground">
              <Show
                when={verbalAllowed()}
                fallback={
                  <T>
                    Verbal approval is paused while your screen is off. Tap
                    Approve to continue, or Decline to stop it.
                  </T>
                }
              >
                <Show
                  when={delegated()}
                  fallback={
                    <T>
                      Nothing happens until you tap Approve or clearly say
                      “approve” while your screen is on. Decline, or say
                      “cancel”, to stop it.
                    </T>
                  }
                >
                  <T>
                    Nothing happens until you tap Approve or clearly say “send”
                    or “approve” while your screen is on. Decline, or say
                    “cancel”, to stop it.
                  </T>
                </Show>
              </Show>
            </p>
          </DialogDescription>
        </DialogHeader>
        <DialogFooter class="confirmation-actions">
          <Button
            variant="ghost"
            class="notification-action is-primary"
            onClick={() => props.onDecision(true)}
          >
            <T>Approve</T>
          </Button>
          <Button
            variant="ghost"
            class="notification-action"
            onClick={() => props.onDecision(false)}
          >
            <T>Decline</T>
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}
