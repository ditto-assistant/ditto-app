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
import { msg, T, useT } from "@/i18n"

/** Shared by the live call and simulator review. Only the caller owns the
 * decision side effect; displaying this component never approves anything. */
export function LiveModeApprovalDialog(props: {
  approval: PendingApproval
  onDecision: (approved: boolean) => void
}) {
  const t = useT()
  const argument = (key: string): string | undefined => {
    const value = props.approval.args[key]
    return typeof value === "string" && value.trim() ? value : undefined
  }
  return (
    <Dialog open onOpenChange={(open) => !open && props.onDecision(false)}>
      <DialogContent role="alertdialog" class="v2-feedback-dialog sm:max-w-md">
        <DialogHeader class="v2-feedback-dialog-header">
          <div class="v2-top-drawer-feedback-heading">
            <span class="v2-top-drawer-feedback-icon">
              <Megaphone size={20} aria-hidden="true" />
            </span>
            <DialogTitle class="v2-top-drawer-feedback-title">
              {props.approval.name === "file_feedback_for_team"
                ? t(msg("Send feedback to the Ditto team?"))
                : t(msg("Allow {{name}}?"), { name: props.approval.name })}
            </DialogTitle>
          </div>
          <DialogDescription
            as="div"
            class="v2-top-drawer-feedback-description"
          >
            <Show when={argument("title")}>
              {(title) => <p class="mt-1 text-sm font-medium">{title()}</p>}
            </Show>
            <Show when={argument("summary")}>
              {(summary) => (
                <p class="mt-0.5 text-sm text-muted-foreground">{summary()}</p>
              )}
            </Show>
            <p class="mt-2 text-sm text-muted-foreground">
              <T>
                Only tapping Approve sends this. Voice commands cannot approve
                it.
              </T>
            </p>
          </DialogDescription>
        </DialogHeader>
        <DialogFooter class="v2-confirmation-actions">
          <Button
            variant="ghost"
            class="v2-notification-action is-primary"
            onClick={() => props.onDecision(true)}
          >
            <T>Approve</T>
          </Button>
          <Button
            variant="ghost"
            class="v2-notification-action"
            onClick={() => props.onDecision(false)}
          >
            <T>Decline</T>
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}
