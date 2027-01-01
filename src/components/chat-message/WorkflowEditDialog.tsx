import { queryData } from "@/lib/queryData"
import {
  Component,
  createEffect,
  createSignal,
  Match,
  onSettled,
  Switch,
  untrack,
} from "solid-js"
import type { Automation } from "@/api/automations"
import { Button } from "@/components/ui/button"
import { Dialog, DialogContent, DialogTitle } from "@/components/ui/dialog"
import { Loader2 } from "@/components/shell/AppIcons"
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
  // Read again even when a copy is at hand: Ditto may have changed the workflow
  // in this very chat, and editing the old copy would undo that.
  const openedAt = Date.now()
  onSettled(() => void recipe.refetch())
  // Seeded once, from an effect: a refetch must not reset an edit in progress,
  // and a render-time read would suspend the chat this card sits in.
  const [seed, setSeed] = createSignal<WorkflowEditSeed>()
  createEffect(
    () => ({
      recipe: queryData(recipe),
      readAt: recipe.dataUpdatedAt,
      recipeId: props.recipeId,
    }),
    ({ recipe: r, readAt, recipeId }) => {
      if (!seed() && r && r.id === recipeId && readAt >= openedAt)
        setSeed(
          workflowEditSeed(
            r,
            untrack(() => props.automation)
          )
        )
    }
  )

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
        // On a phone the editor takes the whole screen, clear of the notch
        // and home bar, the way the Workflows page gives it the full width.
        class="portal-scope max-h-[90dvh] overflow-y-auto overscroll-contain sm:max-w-3xl max-sm:top-0 max-sm:left-0 max-sm:h-dvh max-sm:max-h-none max-sm:max-w-none max-sm:translate-x-0 max-sm:translate-y-0 max-sm:content-start max-sm:rounded-none max-sm:border-0 max-sm:px-4 max-sm:pt-[calc(1rem+env(safe-area-inset-top,0px))] max-sm:pb-[calc(1rem+env(safe-area-inset-bottom,0px))]"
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
                seedInputs={s().inputs}
                seedDescription={s().description}
                seedPlan={s().plan}
                seedAdvancedSpec={s().advancedSpec}
                seedSchedule={s().schedule}
                seedRunsInChat={s().runsInChat}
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
