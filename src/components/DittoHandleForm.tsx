import { Check, Loader2 } from "lucide-solid"
import { createEffect, createMemo, createSignal, Show } from "solid-js"
import { toast } from "sonner-solid"
import { type HandleResponse, validateDittoHandle } from "@/api/handle"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { useSetDittoHandle } from "@/hooks/useUser"
import { getErrorMessage } from "@/types/errors"
import { cn } from "@/lib/utils"

export const DittoHandleForm = (props: {
  initialHandle?: string
  submitLabel?: string
  class?: string
  onSaved?: (response: HandleResponse) => void | Promise<void>
}) => {
  const [draft, setDraft] = createSignal(props.initialHandle ?? "")
  const setHandle = useSetDittoHandle()

  createEffect(() => {
    if (!draft() && props.initialHandle) {
      setDraft(props.initialHandle)
    }
  })

  const validationMessage = createMemo(() => validateDittoHandle(draft()))
  const canSubmit = () => !validationMessage() && !setHandle.isPending

  const handleSubmit = async (event: Event) => {
    event.preventDefault()
    if (!canSubmit()) {
      toast.error(validationMessage())
      return
    }

    try {
      if (draft().trim() === (props.initialHandle ?? "").trim()) {
        toast.success("Handle unchanged")
        return
      }
      const response = await setHandle.mutateAsync(draft().trim())
      toast.success(`@${response.handle} claimed`)
      await props.onSaved?.(response)
    } catch (error) {
      toast.error(getErrorMessage(error))
    }
  }

  return (
    <form class={cn("space-y-3", props.class)} onSubmit={handleSubmit}>
      <div class="space-y-1.5">
        <div class="relative">
          <span class="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-sm text-muted-foreground">
            @
          </span>
          <Input
            value={draft()}
            onInput={(event) => setDraft(event.currentTarget.value)}
            class="h-10 pl-7 font-mono"
            autocapitalize="none"
            autocomplete="off"
            spellcheck={false}
            aria-label="Ditto handle"
            placeholder="yourname"
          />
        </div>
        <p class="text-xs text-muted-foreground">
          Use 3-20 letters, numbers, or underscores.
        </p>
      </div>
      <Button type="submit" size="sm" class="w-full" disabled={!canSubmit()}>
        <Show
          when={setHandle.isPending}
          fallback={
            <>
              <Check class="h-4 w-4" />
              {props.submitLabel ?? "Save handle"}
            </>
          }
        >
          <Loader2 class="h-4 w-4 animate-spin" />
          Saving
        </Show>
      </Button>
    </form>
  )
}
