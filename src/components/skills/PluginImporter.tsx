import { registerSettingsEscapeStep } from "@/lib/settingsEscapeStep"
import { Loader2 } from "lucide-solid"
import { createEffect, createSignal, createUniqueId, For, Show } from "solid-js"
import type { Company } from "@/api/companies"
import type {
  InstalledPlugin,
  Plugin,
  PluginEntry,
  PluginPin,
  PluginPreview,
  PluginScope,
} from "@/api/plugins"
import { ArrowLeft } from "@/components/shell/AppIcons"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { usePreviewPlugin } from "@/hooks/usePlugins"
import { msg, T, useT } from "@/i18n"
import { toUserFacingError, type UserFacingError } from "@/lib/errors"
import { toast } from "@/lib/toast"
import { InlineError } from "./PluginParts"
import { PluginCatalogBrowser } from "./PluginCatalogBrowser"
import { PluginReview } from "./PluginReview"

/** Public stores worth trying first, one per shape the importer reads. */
export const EXAMPLE_PLUGIN_SOURCES = [
  "wshobson/agents",
  "anthropics/claude-plugins-official",
  "descriptinc/descript-mcp",
] as const

type Request = { source: string; plugin?: string }

type Reviewing = {
  request: Request
  preview: PluginPreview
  plugin: Plugin
  pin: PluginPin
}

/** Moves focus (and the viewport) to a result that just replaced the form's. */
function focusSoon(element: () => HTMLElement | undefined) {
  requestAnimationFrame(() => element()?.focus())
}

/**
 * Paste a GitHub repository, browse what it lists, review one plugin and
 * install it. Nothing installs without the review, and the install sends back
 * exactly the pin the review showed.
 */
export function PluginImporter(props: {
  /** Team organizations the person can install for. */
  organizations: readonly Company[]
  onInstalled?: (installed: InstalledPlugin, scope: PluginScope) => void
}) {
  const t = useT()
  const inputId = createUniqueId()
  const hintId = createUniqueId()
  const preview = usePreviewPlugin()
  const [source, setSource] = createSignal("")
  // The marketplace list and the text it was read from: choosing an entry
  // reads that source again even if the field has been edited since.
  const [catalog, setCatalog] = createSignal<{
    preview: PluginPreview
    source: string
  }>()
  const [reviewing, setReviewing] = createSignal<Reviewing>()
  // The catalog entry being read, by reference: a marketplace can repeat a
  // name, and only the row that was chosen shows as loading.
  const [loadingEntry, setLoadingEntry] = createSignal<PluginEntry>()
  const [error, setError] = createSignal<UserFacingError | null>(null)
  const [changed, setChanged] = createSignal(false)
  let resultHeading: HTMLElement | undefined
  let reviewHeading: HTMLElement | undefined
  let sourceInput: HTMLInputElement | undefined
  // Only the latest request may land: a slow answer to an earlier paste must
  // not replace a newer one.
  let latest = 0
  let lastRequest: Request | undefined
  let lastEntry: PluginEntry | undefined

  const run = async (
    request: Request,
    options: { changed?: boolean; entry?: PluginEntry } = {}
  ) => {
    const id = ++latest
    lastRequest = request
    lastEntry = options.entry
    setError(null)
    setLoadingEntry(options.entry)
    try {
      const result = await preview.mutate(request)
      if (id !== latest) return
      setChanged(!!options.changed)
      if (result.plugin && result.pin) {
        // A catalog of one has nothing to go back to.
        if (!request.plugin) setCatalog(undefined)
        setReviewing({
          request,
          preview: result,
          plugin: result.plugin,
          pin: result.pin,
        })
        focusSoon(() => reviewHeading)
      } else {
        setReviewing(undefined)
        setCatalog({ preview: result, source: request.source })
        focusSoon(() => resultHeading)
      }
    } catch (err) {
      if (id !== latest) return
      setError(
        toUserFacingError(err, t, {
          operation: request.plugin
            ? t(msg("Couldn't read {{name}}"), { name: request.plugin })
            : t(msg("Couldn't read that repository")),
        })
      )
    } finally {
      if (id === latest) setLoadingEntry(undefined)
    }
  }

  const submit = (value = source()) => {
    const trimmed = value.trim()
    if (!trimmed || preview.isPending) return
    setSource(trimmed)
    // The catalog on screen stays until a new preview replaces it, so a
    // failed paste does not cost the list being browsed.
    setReviewing(undefined)
    void run({ source: trimmed })
  }

  const choose = (entry: PluginEntry) => {
    const listed = catalog()
    if (!listed || preview.isPending) return
    void run({ source: listed.source, plugin: entry.name }, { entry })
  }

  const back = () => {
    setReviewing(undefined)
    setChanged(false)
    setError(null)
    // A source that was a single plugin has no list to go back to.
    focusSoon(() => (catalog() ? resultHeading : sourceInput))
  }
  // Escape goes back to the list before it leaves Settings (DITTO-4389).
  createEffect(
    () => !!reviewing(),
    (open) => {
      if (!open) return
      return registerSettingsEscapeStep(back)
    }
  )

  const installed = (install: InstalledPlugin, scope: PluginScope) => {
    const name = install.plugin?.displayName || install.name
    toast.success(
      scope.scope === "company"
        ? t(msg("Installed {{name}} for your organization"), { name })
        : t(msg("Installed {{name}}"), { name })
    )
    setReviewing(undefined)
    setChanged(false)
    // The review that held focus is gone: back to the list it came from, or
    // to the field for a source that was a single plugin.
    if (catalog()) focusSoon(() => resultHeading)
    else focusSoon(() => sourceInput)
    props.onInstalled?.(install, scope)
  }

  return (
    <div class="grid min-w-0 gap-5">
      <form
        class="grid min-w-0 gap-2"
        onSubmit={(event) => {
          event.preventDefault()
          submit()
        }}
      >
        <label for={inputId} class="text-sm font-medium">
          <T>GitHub repository</T>
        </label>
        <div class="flex min-w-0 flex-wrap gap-2">
          <Input
            ref={(element) => {
              sourceInput = element
            }}
            id={inputId}
            name="plugin-source"
            class="min-h-11 min-w-0 flex-1 basis-64 md:min-h-9"
            value={source()}
            placeholder={t(msg("owner/repo or a github.com link"))}
            autocomplete="off"
            autocapitalize="off"
            spellcheck={false}
            aria-describedby={hintId}
            onInput={(event) => setSource(event.currentTarget.value)}
          />
          <Button
            type="submit"
            class="min-h-11 md:min-h-9"
            disabled={!source().trim() || preview.isPending}
            aria-busy={preview.isPending && !loadingEntry() ? "true" : "false"}
          >
            <Show when={preview.isPending && !loadingEntry()}>
              <Loader2 class="size-4 animate-spin" aria-hidden="true" />
            </Show>
            <T>Preview</T>
          </Button>
        </div>
        <p id={hintId} class="text-xs text-muted-foreground">
          <T>
            A marketplace, a single plugin or a folder of SKILL.md files from
            Claude Code, Codex or Cursor. Public repositories only.
          </T>
        </p>
        <div class="flex flex-wrap items-center gap-x-2 gap-y-1 text-xs">
          <span class="text-muted-foreground">
            <T>Try</T>
          </span>
          <For each={EXAMPLE_PLUGIN_SOURCES}>
            {(example) => (
              <Button
                type="button"
                variant="link"
                size="sm"
                class="h-auto min-h-11 px-1 font-mono text-xs md:min-h-6"
                disabled={preview.isPending}
                onClick={() => submit(example)}
              >
                {example}
              </Button>
            )}
          </For>
        </div>
      </form>

      <Show when={error()}>
        {(current) => (
          <InlineError
            error={current()}
            onRetry={() => {
              if (lastRequest) void run(lastRequest, { entry: lastEntry })
            }}
          />
        )}
      </Show>

      <Show when={catalog()}>
        {(listed) => (
          <div class="grid min-w-0 gap-3" hidden={!!reviewing()}>
            <h3
              ref={(element) => {
                resultHeading = element
              }}
              tabindex="-1"
              class="text-sm font-semibold outline-none"
            >
              <T>Choose a plugin to review</T>
            </h3>
            <PluginCatalogBrowser
              catalog={listed().preview.catalog}
              loadingEntry={loadingEntry()}
              busy={preview.isPending}
              onChoose={choose}
            />
          </div>
        )}
      </Show>

      <Show when={reviewing()}>
        {(current) => (
          <div class="grid min-w-0 gap-3">
            <div class="flex flex-wrap items-center justify-between gap-2">
              <h3
                ref={(element) => {
                  reviewHeading = element
                }}
                tabindex="-1"
                class="text-sm font-semibold outline-none"
              >
                <T>Review before installing</T>
              </h3>
              <Show when={catalog()}>
                <Button
                  type="button"
                  variant="outline"
                  size="sm"
                  class="min-h-11 md:min-h-8"
                  onClick={back}
                >
                  <ArrowLeft class="size-4" aria-hidden="true" />
                  <T>Back to the list</T>
                </Button>
              </Show>
            </div>
            <Show when={changed()}>
              <p class="text-sm" role="status">
                <T>
                  This plugin changed upstream after you opened it. This is its
                  latest version; review it again before installing.
                </T>
              </p>
            </Show>
            <PluginReview
              plugin={current().plugin}
              catalog={current().preview.catalog}
              install={{ kind: "pin", pin: current().pin }}
              organizations={props.organizations}
              onInstalled={installed}
              onChanged={() => void run(current().request, { changed: true })}
            />
          </div>
        )}
      </Show>
    </div>
  )
}
