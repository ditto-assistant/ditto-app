import {
  Component,
  createEffect,
  createSignal,
  Match,
  Switch,
  untrack,
} from "solid-js"
import type { Automation } from "@/api/automations"
import { Button } from "@/components/ui/button"
import { Dialog, DialogContent, DialogTitle } from "@/components/ui/dialog"
import { Loader2 } from "@/components/v2/V2AppIcons"
import { WorkflowEditor } from "@/components/workflows/WorkflowEditor"
import {
  workflowEditSeed,
  type WorkflowEditSeed,
} from "@/components/workflows/workflowEditSeed"
import { useRecipe } from "@/hooks/useRecipes"
import { T } from "@/i18n"
import { runAfterSurfaceLeave } from "@/lib/surfaceLeaveGuard"

/**
 * The workflow editor, opened over the chat from a workflow card so editing a
 * workflow doesn't leave the conversation. It is the same editor the Workflows
 * page uses, seeded the same way.
 */
const WorkflowEditDialog: Component<{
  recipeId: string
  // The schedule that triggers the workflow, when it has one.
  automation?: Automation
  onClose: () => void
}> = (props) => {
  const recipe = useRecipe(() => props.recipeId)
  // Seeded once, from an effect: a refetch must not reset an edit in progress,
  // and a render-time read would suspend the chat this card sits in.
  const [seed, setSeed] = createSignal<WorkflowEditSeed>()
  createEffect(() => {
    if (seed() || !recipe.isSuccess) return
    const r = recipe.data
    if (r && r.id === props.recipeId)
      setSeed(
        workflowEditSeed(
          r,
          untrack(() => props.automation)
        )
      )
  })

  // Through the leave guard, like the editor's own Cancel: a save in flight
  // finishes before the editor goes away.
  const close = () => runAfterSurfaceLeave(() => props.onClose())

  return (
    <Dialog
      open
      onOpenChange={(open) => {
        if (!open) close()
      }}
    >
      <DialogContent
        hideCloseButton
        class="max-h-[90dvh] overflow-y-auto sm:max-w-3xl"
        // A stray click beside the editor must not throw away an edit.
        onInteractOutside={(e) => e.preventDefault()}
      >
        <DialogTitle class="sr-only">
          <T>Edit workflow</T>
        </DialogTitle>
        <Switch
          fallback={
            <p
              class="flex items-center gap-2 text-sm text-muted-foreground"
              role="status"
            >
              <Loader2 size={14} class="animate-spin" />{" "}
              <T>Loading workflow…</T>
            </p>
          }
        >
          <Match when={seed()}>
            {(s) => (
              <WorkflowEditor
                seedName={s().name}
                seedSteps={s().steps}
                seedAdvancedSpec={s().advancedSpec}
                seedSchedule={s().schedule}
                existing={s().existing}
                onDone={props.onClose}
              />
            )}
          </Match>
          <Match when={recipe.isError}>
            <div class="flex flex-col items-start gap-3" role="alert">
              <p class="text-sm">
                <T>Couldn't load this workflow. Try again in a moment.</T>
              </p>
              <Button size="sm" variant="outline" onClick={props.onClose}>
                <T>Close</T>
              </Button>
            </div>
          </Match>
        </Switch>
      </DialogContent>
    </Dialog>
  )
}

export default WorkflowEditDialog
