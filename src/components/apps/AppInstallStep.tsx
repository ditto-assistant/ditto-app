import { type Component, createSignal, onCleanup, Show } from "solid-js"
import { Button } from "@/components/ui/button"
import { msg, T, useT, Var } from "@/i18n"
import { toast } from "@/lib/toast"
import { cn } from "@/lib/utils"
import { Check, Copy, ExternalLink } from "lucide-solid"

/**
 * What to do before signing in to an app whose provider refuses everyone until
 * a workspace admin has installed it. monday.com's own page only says "App is
 * not installed" and has no link to install from (DITTO-2063). The person
 * connecting may not be the admin, so the link can also be copied and sent.
 */
export const AppInstallStep: Component<{
  name: string
  installUrl: string
  class?: string
}> = (props) => {
  const t = useT()
  const [copied, setCopied] = createSignal(false)
  let reset: number | undefined
  onCleanup(() => window.clearTimeout(reset))

  const copy = async () => {
    try {
      await navigator.clipboard.writeText(props.installUrl)
    } catch {
      toast.error(t(msg("Couldn't copy the link.")))
      return
    }
    setCopied(true)
    window.clearTimeout(reset)
    reset = window.setTimeout(() => setCopied(false), 2000)
  }

  return (
    <div
      role="group"
      aria-label={t(msg("Install {{name}} first"), { name: props.name })}
      class={cn("min-w-0 rounded-lg bg-muted/45 p-3 sm:p-4", props.class)}
    >
      <p class="text-sm font-semibold text-foreground">
        <T>First time in this workspace?</T>
      </p>
      <p class="mt-0.5 max-w-[65ch] text-sm leading-relaxed text-muted-foreground">
        <T>
          An admin of your <Var>{props.name}</Var> workspace has to install
          Composio, the service Ditto signs in through. This is needed once per
          workspace. If you're not an admin, send them the link.
        </T>
      </p>
      <div class="mt-3 flex flex-wrap items-center gap-2">
        <Button
          as="a"
          variant="outline"
          class="min-h-11"
          href={props.installUrl}
          target="_blank"
          rel="noopener noreferrer"
        >
          <T>
            Install in <Var>{props.name}</Var>
          </T>
          <ExternalLink class="h-4 w-4" aria-hidden="true" />
        </Button>
        <Button
          type="button"
          variant="ghost"
          class="min-h-11"
          onClick={() => void copy()}
        >
          <Show
            when={copied()}
            fallback={<Copy class="h-4 w-4" aria-hidden="true" />}
          >
            <Check class="h-4 w-4" aria-hidden="true" />
          </Show>
          <span aria-live="polite">
            {copied() ? <T>Link copied</T> : <T>Copy link for an admin</T>}
          </span>
        </Button>
      </div>
    </div>
  )
}
