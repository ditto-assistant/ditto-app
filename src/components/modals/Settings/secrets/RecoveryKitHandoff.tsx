import { createEffect, createSignal, onCleanup } from "solid-js"
import { Button } from "@/components/ui/button"
import {
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog"
import { msg, T, useT } from "@/i18n"
import { copyTextToClipboard } from "@/lib/clipboard"
import { toast } from "@/lib/toast"
import RecoveryKit from "./RecoveryKit"

interface RecoveryKitHandoffProps {
  code: string
  onDone: () => void
}

/**
 * One-time presentation of a newly issued replacement recovery kit.
 *
 * The backend keeps only a wrapping made from this code, never the code itself,
 * so dismissing before saving would leave the user without a copy of the only
 * recovery kit that now works. Require an explicit acknowledgement before Done
 * unlocks, and move focus to the heading when the previous form is replaced.
 */
export default function RecoveryKitHandoff(props: RecoveryKitHandoffProps) {
  const t = useT()
  const [saved, setSaved] = createSignal(false)

  createEffect(
    () => props.code,
    () => {
      setSaved(false)
    }
  )

  // The replacement code on screen is the only copy that will ever exist. Ask
  // before reloading or closing the tab for as long as this handoff is shown.
  const warnBeforeUnload = (e: BeforeUnloadEvent) => {
    e.preventDefault()
    e.returnValue = ""
  }
  window.addEventListener("beforeunload", warnBeforeUnload)
  onCleanup(() => window.removeEventListener("beforeunload", warnBeforeUnload))

  const copyCode = async () => {
    const copied = await copyTextToClipboard(props.code)
    if (copied) {
      toast.success(t(msg("Recovery code copied")))
      return
    }
    toast.error(t(msg("Couldn't copy. Select the code and copy it manually.")))
  }

  return (
    <div>
      <DialogHeader>
        <DialogTitle
          ref={(el: HTMLHeadingElement) => queueMicrotask(() => el.focus())}
          tabindex="-1"
          class="outline-none"
        >
          <T>Save your new recovery kit</T>
        </DialogTitle>
        <DialogDescription>
          <T>
            Your previous recovery code no longer works. Download the PDF or
            copy this code to your password manager now. Ditto shows it only
            once.
          </T>
        </DialogDescription>
      </DialogHeader>

      <RecoveryKit code={props.code} />

      <code
        class="mt-4 block w-full select-all break-all rounded-md bg-muted p-3 font-mono text-sm"
        data-testid="reissued-recovery-code"
      >
        {props.code}
      </code>

      <div class="mt-4 flex gap-2">
        <Button
          type="button"
          variant="outline"
          class="min-h-11 flex-1"
          onClick={() => void copyCode()}
        >
          <T>Copy code</T>
        </Button>
      </div>

      <label class="mt-4 flex items-start gap-2 text-sm">
        <input
          type="checkbox"
          class="mt-0.5"
          checked={saved()}
          onChange={(e) => setSaved(e.currentTarget.checked)}
          data-testid="reissued-recovery-ack"
        />
        <span>
          <T>I've saved my new recovery kit somewhere safe.</T>
        </span>
      </label>

      <DialogFooter class="mt-4">
        <Button
          type="button"
          class="min-h-11 w-full"
          disabled={!saved()}
          onClick={() => props.onDone()}
        >
          <T>Done</T>
        </Button>
      </DialogFooter>
    </div>
  )
}
