import { App } from "@capacitor/app"
import { BookOpen, ExternalLink, Sparkles } from "@/components/v2/V2AppIcons"
import {
  Component,
  createSignal,
  For,
  onCleanup,
  onMount,
  Show,
  Suspense,
} from "solid-js"
import {
  ALL_VERSIONS_NEWEST_FIRST,
  type VersionEntry,
} from "@/components/WhatsNew/versionsList"
import "@/components/WhatsNew/WhatsNew.css"
import { Button } from "@/components/ui/button"
import { Card, CardContent } from "@/components/ui/card"
import {
  Collapsible,
  CollapsibleContent,
  CollapsibleTrigger,
} from "@/components/ui/collapsible"
import Spinner from "@/components/ui/Spinner"
import useWhatsNew from "@/hooks/useWhatsNew"
import { msg, T, useT, Var } from "@/i18n"
import { track } from "@/lib/analytics"
import { isNativePlatform } from "@/lib/platform"
import { version as appVersion } from "../../../../package.json"

const DOCS_URL = "https://heyditto.ai/docs"

const VersionRow: Component<{
  entry: VersionEntry
  defaultOpen: boolean
}> = (props) => {
  const t = useT()
  const [open, setOpen] = createSignal(props.defaultOpen)
  const isCurrent = () => props.entry.version === appVersion
  const LazyComp = props.entry.Component

  return (
    <Collapsible
      open={open()}
      onOpenChange={(next) => {
        setOpen(next)
        if (next) {
          track("whats_new", {
            action: "view",
            context: props.entry.version,
            entry: "settings",
          })
        }
      }}
    >
      <CollapsibleTrigger
        class="flex w-full items-center justify-between gap-3 rounded-md border border-border bg-background/60 px-4 py-3 text-left text-sm font-medium transition-colors hover:bg-muted/50 data-[expanded]:rounded-b-none data-[expanded]:border-b-0"
        aria-label={t(msg("Release notes for v{{version}}"), {
          version: props.entry.version,
        })}
      >
        <span class="flex items-center gap-2">
          <span class="font-semibold">v{props.entry.version}</span>
          <Show when={isCurrent()}>
            <span class="rounded-full bg-primary/10 px-2 py-0.5 text-xs font-medium text-primary">
              <T>Current</T>
            </span>
          </Show>
        </span>
        <span
          aria-hidden="true"
          class="text-base leading-none text-muted-foreground"
        >
          {open() ? "−" : "+"}
        </span>
      </CollapsibleTrigger>
      <CollapsibleContent class="rounded-b-md border border-border bg-background/40 px-4 pb-4 pt-1">
        <Suspense
          fallback={
            <div class="flex items-center justify-center py-6">
              <Spinner size="sm" />
            </div>
          }
        >
          <LazyComp />
        </Suspense>
      </CollapsibleContent>
    </Collapsible>
  )
}

const AboutTabContent: Component = () => {
  const { openWhatsNew } = useWhatsNew()
  const [nativeAppVersion, setNativeAppVersion] = createSignal<string | null>(
    null
  )
  let disposed = false

  onMount(() => {
    if (!isNativePlatform()) return

    void App.getInfo()
      .then((info) => {
        if (!disposed && info.version) {
          setNativeAppVersion(info.version)
        }
      })
      .catch((error) => {
        console.warn("Failed to load native app version", error)
      })
  })

  onCleanup(() => {
    disposed = true
  })

  const handleDocsClick = () => {
    track("settings", { action: "navigate", context: "about_docs" })
  }

  const handleWhatsNewClick = () => {
    openWhatsNew(appVersion, true)
  }

  return (
    <div class="space-y-6 px-5 py-5">
      <Card>
        <CardContent class="grid min-w-0 max-w-full gap-4 py-4 sm:grid-cols-[minmax(0,1fr)_auto] sm:items-center">
          <div class="grid min-w-0 max-w-full gap-3 sm:grid-cols-2">
            <div>
              <p class="text-[10px] font-semibold uppercase tracking-wide text-muted-foreground">
                <T>Ditto version</T>
              </p>
              <p class="mt-1 text-lg font-semibold">v{appVersion}</p>
            </div>
            <Show when={nativeAppVersion()}>
              {(version) => (
                <div>
                  <p class="text-[10px] font-semibold uppercase tracking-wide text-muted-foreground">
                    <T>App version</T>
                  </p>
                  <p class="mt-1 text-lg font-semibold">v{version()}</p>
                </div>
              )}
            </Show>
          </div>
          <Button
            variant="outline"
            size="sm"
            onClick={handleWhatsNewClick}
            class="h-auto min-h-8 w-full min-w-0 whitespace-normal text-center sm:w-auto sm:self-center sm:whitespace-nowrap"
          >
            <Sparkles class="mr-2 size-4" />
            <T>What's new in this version</T>
          </Button>
        </CardContent>
      </Card>

      <a
        href={DOCS_URL}
        target="_blank"
        rel="noopener noreferrer"
        onClick={handleDocsClick}
        class="flex items-center justify-between gap-3 rounded-md border border-border bg-background/60 px-4 py-3 text-sm transition-colors hover:bg-muted/50"
      >
        <span class="flex items-center gap-3">
          <span class="flex size-8 items-center justify-center rounded-md bg-muted text-muted-foreground">
            <BookOpen class="size-4" />
          </span>
          <span class="flex flex-col">
            <span class="font-medium text-foreground">
              <T>Documentation</T>
            </span>
            <span class="text-xs text-muted-foreground">heyditto.ai/docs</span>
          </span>
        </span>
        <ExternalLink class="size-4 text-muted-foreground" />
      </a>

      <section>
        <div class="mb-3 flex items-baseline justify-between">
          <h3 class="text-sm font-semibold text-foreground">
            <T>Release notes</T>
          </h3>
          <span class="text-xs text-muted-foreground">
            <T>
              <Var>{ALL_VERSIONS_NEWEST_FIRST.length}</Var> versions
            </T>
          </span>
        </div>
        <div class="space-y-2">
          <For each={ALL_VERSIONS_NEWEST_FIRST}>
            {(entry, i) => <VersionRow entry={entry} defaultOpen={i() === 0} />}
          </For>
        </div>
      </section>
    </div>
  )
}

export default AboutTabContent
