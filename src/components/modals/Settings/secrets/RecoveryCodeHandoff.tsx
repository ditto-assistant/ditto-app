import { createSignal, JSX, onCleanup, onMount } from "solid-js"
import { toast } from "sonner-solid"
import { Button } from "@/components/ui/button"
import { msg, T, useT } from "@/i18n"
import { holdRecoveryCodeOnScreen } from "@/lib/recoveryCodeOnScreen"
import RecoveryKit from "./RecoveryKit"

interface RecoveryCodeHandoffProps {
  code: string
  /** The heading, e.g. "Save your recovery kit". Receives focus on mount. */
  title: JSX.Element
  /** What this code is and what happened to any previous one. */
  intro: JSX.Element
  /** Fired only after both acknowledgements are ticked. */
  onDone: () => void
}

/**
 * Puts a freshly issued recovery code in front of the user and refuses to let
 * it go until they have said, twice, that they saved it.
 *
 * Shared by first-time setup and by "replace my recovery kit", which are the
 * only two moments a code ever exists in plaintext. Everything here exists
 * because the code is shown exactly once:
 *
 * - While mounted it holds `recoveryCodeOnScreen`, so in-app dismissals that do
 *   not know about the code (the Settings Escape hotkey, a dialog's close
 *   affordances) stand down, and it asks the BROWSER to confirm a reload or a
 *   closed tab.
 * - "I've saved it" is a claim about the present; the second checkbox is about
 *   what happens if that claim is wrong. It must not overstate: the keyring
 *   keeps a server wrapping of the key, so standard-tier encrypted memories stay
 *   readable through Ditto. What is lost is the user's own ability to unlock the
 *   vault, and with it anything sealed in it.
 * - Focus lands on the heading: the form that produced the code has just been
 *   replaced, so focus would otherwise fall to <body> and a screen reader would
 *   announce nothing.
 */
export default function RecoveryCodeHandoff(props: RecoveryCodeHandoffProps) {
  const t = useT()
  const [saved, setSaved] = createSignal(false)
  const [understoodLoss, setUnderstoodLoss] = createSignal(false)

  onMount(() => {
    const release = holdRecoveryCodeOnScreen()
    const guard = (e: BeforeUnloadEvent) => {
      e.preventDefault()
      e.returnValue = ""
    }
    window.addEventListener("beforeunload", guard)
    onCleanup(() => {
      window.removeEventListener("beforeunload", guard)
      release()
    })
  })

  const copyRecovery = async () => {
    try {
      await navigator.clipboard.writeText(props.code)
      toast.success(t(msg("Recovery code copied")))
    } catch {
      // Clipboard can be unavailable (insecure context, denied permission).
      // The code is on screen and selectable, so this is not fatal — but say
      // so rather than silently doing nothing.
      toast.error(
        t(msg("Couldn't copy. Select the code and copy it manually."))
      )
    }
  }

  return (
    <div data-testid="recovery-code-handoff">
      <h3
        ref={(el) => queueMicrotask(() => el.focus())}
        tabindex="-1"
        class="text-base font-semibold outline-none"
      >
        {props.title}
      </h3>
      <p class="mt-2 text-sm text-muted-foreground">{props.intro}</p>
      <RecoveryKit code={props.code} />
      <code
        class="mt-4 block w-full select-all break-all rounded-md bg-muted p-3 font-mono text-sm"
        data-testid="secrets-recovery-code"
      >
        {props.code}
      </code>
      <div class="mt-4 flex gap-2">
        <Button variant="outline" class="flex-1" onClick={copyRecovery}>
          <T>Copy code</T>
        </Button>
      </div>
      <label class="mt-4 flex items-start gap-2 text-sm">
        <input
          type="checkbox"
          class="mt-0.5"
          checked={saved()}
          onChange={(e) => setSaved(e.currentTarget.checked)}
          data-testid="secrets-recovery-ack"
        />
        <span>
          <T>I've saved my recovery code somewhere safe.</T>
        </span>
      </label>
      <label class="mt-2 flex items-start gap-2 text-sm">
        <input
          type="checkbox"
          class="mt-0.5"
          checked={understoodLoss()}
          onChange={(e) => setUnderstoodLoss(e.currentTarget.checked)}
          data-testid="secrets-recovery-loss-ack"
        />
        <span>
          <T>
            I understand that if I lose both my passphrase and this recovery
            code, I can't unlock my vault again. Encrypted memories stay
            readable in Ditto, but anything I sealed in my vault is gone for
            good.
          </T>
        </span>
      </label>
      <Button
        class="mt-4 w-full"
        disabled={!saved() || !understoodLoss()}
        onClick={() => props.onDone()}
      >
        <T>Continue</T>
      </Button>
    </div>
  )
}
