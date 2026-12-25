import { createEffect, createSignal, Show } from "solid-js"
import { Button } from "@/components/ui/button"
import { Textarea } from "@/components/ui/textarea"
import { useAuth } from "@/hooks/useAuth"
import { useDittoCodeSettings } from "@/hooks/useDittoCodeSettings"

const MAX_CUSTOM_INSTRUCTIONS = 4000

/**
 * The Ditto Code scope of Instructions & style (DITTO-2124). It edits the same
 * `preferences.dittoCode.customInstructions` value the Ditto Code page used
 * to, so saved instructions keep applying to every execution unchanged.
 */
export default function DittoCodeInstructionsEditor(props: {
  /** Told when an unsaved draft appears or goes, so the page can hold scope. */
  onDirtyChange?: (dirty: boolean) => void
}) {
  const dittoCode = useDittoCodeSettings()
  // Local draft so typing doesn't fire a save on every keystroke.
  const [draft, setDraft] = createSignal<string | null>(null)
  const value = () => draft() ?? dittoCode.customInstructions
  const dirty = () =>
    draft() !== null && draft() !== dittoCode.customInstructions
  const [message, setMessage] = createSignal("")
  // A block body: an effect's return value is taken as its cleanup.
  createEffect(dirty, (isDirty) => {
    props.onDirtyChange?.(isDirty)
  })
  // A draft belongs to the account it was typed in.
  const { user } = useAuth()
  createEffect(
    () => user()?.uid,
    (uid, previous) => {
      if (previous !== undefined && uid !== previous) {
        setDraft(null)
        setMessage("")
      }
    }
  )
  const save = async () => {
    const saving = value()
    try {
      await dittoCode.save({ customInstructions: saving })
      // Keep anything typed while the save was in flight.
      if (draft() === saving) setDraft(null)
      setMessage("Saved. Ditto Code's next task uses these instructions.")
    } catch {
      setMessage("Could not save Ditto Code instructions. Try again.")
    }
  }
  let field: HTMLTextAreaElement | undefined
  return (
    <div class="space-y-3" data-testid="ditto-code-instructions">
      <p class="text-sm text-muted-foreground">
        Appended to the Ditto Code agent's system prompt for every execution.
        Use it to set conventions, preferred tools, or guardrails.
      </p>
      <Textarea
        ref={(element: HTMLTextAreaElement) => {
          field = element
        }}
        value={value()}
        onInput={(e) => {
          setDraft(e.currentTarget.value)
          setMessage("")
        }}
        maxlength={MAX_CUSTOM_INSTRUCTIONS}
        rows={6}
        aria-label="Ditto Code instructions"
        placeholder="e.g. Always write tests. Prefer pnpm over npm. Keep commits small and descriptive."
      />
      <div class="flex flex-wrap items-center justify-between gap-3">
        <span class="text-xs text-muted-foreground">
          {value().length}/{MAX_CUSTOM_INSTRUCTIONS}
        </span>
        <div class="flex gap-2">
          <Show when={dirty()}>
            <Button
              variant="ghost"
              onClick={() => {
                // This button goes away with the draft (DITTO-4331).
                field?.focus({ preventScroll: true })
                setDraft(null)
              }}
            >
              Discard changes
            </Button>
          </Show>
          <Button disabled={!dirty() || dittoCode.isPending} onClick={save}>
            {dittoCode.isPending ? "Saving…" : "Save instructions"}
          </Button>
        </div>
      </div>
      <Show when={message()}>
        <p role="status" class="text-sm">
          {message()}
        </p>
      </Show>
    </div>
  )
}
