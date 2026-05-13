import { Check, Loader2 } from "lucide-solid"
import { createEffect, createMemo, createSignal, Show } from "solid-js"
import { toast } from "sonner-solid"
import { type UsernameResponse, validateDittoUsername } from "@/api/username"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { useSetDittoUsername } from "@/hooks/useUser"
import { getErrorMessage } from "@/types/errors"
import { cn } from "@/lib/utils"

export const DittoUsernameForm = (props: {
  initialUsername?: string
  submitLabel?: string
  class?: string
  onSaved?: (response: UsernameResponse) => void | Promise<void>
}) => {
  const [draft, setDraft] = createSignal(props.initialUsername ?? "")
  const setUsername = useSetDittoUsername()

  createEffect(() => {
    if (!draft() && props.initialUsername) {
      setDraft(props.initialUsername)
    }
  })

  const validationMessage = createMemo(() => validateDittoUsername(draft()))
  const canSubmit = () => !validationMessage() && !setUsername.isPending

  const handleSubmit = async (event: Event) => {
    event.preventDefault()
    if (!canSubmit()) {
      toast.error(validationMessage())
      return
    }

    try {
      if (draft().trim() === (props.initialUsername ?? "").trim()) {
        toast.success("Username unchanged")
        return
      }
      const response = await setUsername.mutateAsync(draft().trim())
      toast.success(`@${response.username} claimed`)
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
            aria-label="Ditto username"
            placeholder="yourname"
          />
        </div>
        <p class="text-xs text-muted-foreground">
          Use 3-20 letters, numbers, or underscores.
        </p>
      </div>
      <Button type="submit" size="sm" class="w-full" disabled={!canSubmit()}>
        <Show
          when={setUsername.isPending}
          fallback={
            <>
              <Check class="h-4 w-4" />
              {props.submitLabel ?? "Save username"}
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
