import { Check, Loader2 } from "lucide-solid"
import {
  createEffect,
  createMemo,
  createSignal,
  createUniqueId,
  Show,
} from "solid-js"
import { toast } from "@/lib/toast"
import {
  HANDLE_INPUT_MAX_LENGTH,
  handleFromInput,
  type HandleResponse,
  validateDittoHandle,
} from "@/api/handle"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { useSetDittoHandle } from "@/hooks/useUser"
import { msg, T, useT } from "@/i18n"
import { getErrorMessage } from "@/types/errors"
import { cn } from "@/lib/utils"

export const DittoHandleForm = (props: {
  initialHandle?: string
  submitLabel?: string
  class?: string
  onSaved?: (response: HandleResponse) => void | Promise<void>
}) => {
  const t = useT()
  const [draft, setDraft] = createSignal(props.initialHandle ?? "")
  const setHandle = useSetDittoHandle()

  createEffect(
    () => [draft(), props.initialHandle] as const,
    ([current, initial]) => {
      if (!current && initial) setDraft(initial)
    }
  )

  const validationMessage = createMemo(() => validateDittoHandle(draft(), t))
  const hintId = createUniqueId()
  // An untouched empty field says how to fill it, not that it is wrong.
  const shownProblem = () => (draft().trim() ? validationMessage() : "")
  const canSubmit = () => !validationMessage() && !setHandle.isPending

  const handleSubmit = async (event: Event) => {
    event.preventDefault()
    if (!canSubmit()) {
      toast.error(validationMessage())
      return
    }

    try {
      if (draft().trim() === (props.initialHandle ?? "").trim()) {
        toast.success(t(msg("Handle unchanged")))
        return
      }
      const response = await setHandle.mutate(draft().trim())
      toast.success(t(msg("@{{handle}} claimed"), { handle: response.handle }))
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
            onInput={(event) => {
              // Drop a typed "@" here so it never counts against the cap.
              const value = handleFromInput(event.currentTarget.value)
              if (value !== event.currentTarget.value)
                event.currentTarget.value = value
              setDraft(value)
            }}
            class="h-10 pl-7 font-mono"
            maxlength={HANDLE_INPUT_MAX_LENGTH}
            aria-invalid={shownProblem() ? "true" : undefined}
            aria-describedby={hintId}
            autocapitalize="none"
            autocomplete="off"
            spellcheck={false}
            aria-label={t(msg("Ditto handle"))}
            placeholder={t(msg("yourname"))}
          />
        </div>
        <p
          id={hintId}
          class={cn(
            "text-xs",
            shownProblem() ? "text-destructive" : "text-muted-foreground"
          )}
        >
          <Show
            when={shownProblem()}
            fallback={<T>Use 3-20 letters, numbers, or underscores.</T>}
          >
            {(problem) => problem()}
          </Show>
        </p>
      </div>
      <Button type="submit" size="sm" class="w-full" disabled={!canSubmit()}>
        <Show
          when={setHandle.isPending}
          fallback={
            <>
              <Check class="h-4 w-4" />
              {props.submitLabel ?? t(msg("Save handle"))}
            </>
          }
        >
          <Loader2 class="h-4 w-4 animate-spin" />
          <T>Saving</T>
        </Show>
      </Button>
    </form>
  )
}
