import { Loader2 } from "lucide-solid"
import { createSignal, onSettled, Show } from "solid-js"
import type { PluginPreview } from "@/api/plugins"
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog"
import { usePreviewPlugin } from "@/hooks/usePlugins"
import { msg, T, useT } from "@/i18n"
import { toUserFacingError, type UserFacingError } from "@/lib/errors"
import { toast } from "@/lib/toast"
import { InlineError } from "./PluginParts"
import { PluginReview } from "./PluginReview"

/**
 * An official app's skills (the connector skill-bundling contract): the pin
 * comes from Ditto's reviewed bundle, never from the page, and the review is
 * the same one any plugin gets. Optional: connecting the app never waits on it.
 */
export function PluginBundleDialog(props: {
  app: { slug: string; name: string }
  onClose: () => void
}) {
  const t = useT()
  const preview = usePreviewPlugin()
  const [result, setResult] = createSignal<PluginPreview>()
  const [error, setError] = createSignal<UserFacingError | null>(null)
  const [changed, setChanged] = createSignal(false)
  let loads = 0

  const load = async (options: { changed?: boolean } = {}) => {
    const id = ++loads
    setError(null)
    try {
      const next = await preview.mutate({ officialApp: props.app.slug })
      if (id !== loads) return
      setResult(next)
      setChanged(!!options.changed)
    } catch (err) {
      if (id !== loads) return
      setResult(undefined)
      setError(
        toUserFacingError(err, t, {
          operation: t(msg("Couldn't load {{name}}'s skills"), {
            name: props.app.name,
          }),
        })
      )
    }
  }
  onSettled(() => {
    void load()
  })

  return (
    <Dialog open onOpenChange={(open) => !open && props.onClose()}>
      <DialogContent
        class="max-h-[90dvh] overflow-y-auto sm:max-w-2xl"
        data-testid="plugin-bundle-dialog"
      >
        <DialogHeader>
          <DialogTitle>
            {t(msg("Skills from {{name}}"), { name: props.app.name })}
          </DialogTitle>
          <DialogDescription>
            {t(
              msg(
                "{{name}} publishes skills that teach Ditto how to use its app. Review them before they install for your account. The app works with or without them."
              ),
              { name: props.app.name }
            )}
          </DialogDescription>
        </DialogHeader>
        <Show when={error()}>
          {(current) => (
            <InlineError error={current()} onRetry={() => void load()} />
          )}
        </Show>
        <Show when={preview.isPending && !result()}>
          <p
            class="flex items-center gap-2 text-sm text-muted-foreground"
            role="status"
          >
            <Loader2 class="size-4 animate-spin" aria-hidden="true" />
            <T>Reading the reviewed version…</T>
          </p>
        </Show>
        <Show when={changed()}>
          <p class="text-sm" role="status">
            <T>
              The plugin changed after you opened it. This is its current
              version; review it again before installing.
            </T>
          </p>
        </Show>
        <Show when={result()?.plugin}>
          {(plugin) => (
            <PluginReview
              plugin={plugin()}
              install={{ kind: "officialApp", app: props.app.slug }}
              organizations={[]}
              onInstalled={(installed) => {
                toast.success(
                  t(msg("Installed {{name}}"), {
                    name: installed.plugin?.displayName || installed.name,
                  })
                )
                props.onClose()
              }}
              onChanged={() => void load({ changed: true })}
            />
          )}
        </Show>
      </DialogContent>
    </Dialog>
  )
}
