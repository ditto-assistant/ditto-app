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
import {
  V2SettingsGroup,
  V2SettingsPage,
} from "@/components/v2/V2SettingsPrimitives"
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
const INITIAL_RELEASE_NOTES = 8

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
        class="v2-settings-release-trigger flex w-full items-center justify-between gap-3 px-4 py-3 text-left text-sm font-medium transition-colors hover:bg-muted/50"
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
      <CollapsibleContent class="v2-settings-release-content border-t border-border px-4 pb-4 pt-1">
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
  const [showAllVersions, setShowAllVersions] = createSignal(false)
  const visibleVersionEntries = () =>
    showAllVersions()
      ? ALL_VERSIONS_NEWEST_FIRST
      : ALL_VERSIONS_NEWEST_FIRST.slice(0, INITIAL_RELEASE_NOTES)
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
    <V2SettingsPage>
      <V2SettingsGroup title={<T>Ditto</T>}>
        <div class="v2-settings-row">
          <span class="v2-settings-row-copy">
            <span class="v2-settings-row-title">
              <T>Ditto version</T>
            </span>
            <span class="v2-settings-row-description">v{appVersion}</span>
          </span>
          <span class="v2-settings-row-action">
            <Button variant="outline" size="sm" onClick={handleWhatsNewClick}>
              <Sparkles class="size-4" />
              <T>What's new</T>
            </Button>
          </span>
        </div>

        <Show when={nativeAppVersion()}>
          {(version) => (
            <div class="v2-settings-row">
              <span class="v2-settings-row-copy">
                <span class="v2-settings-row-title">
                  <T>App version</T>
                </span>
                <span class="v2-settings-row-description">v{version()}</span>
              </span>
            </div>
          )}
        </Show>

        <a
          href={DOCS_URL}
          target="_blank"
          rel="noopener noreferrer"
          onClick={handleDocsClick}
          class="v2-settings-row group text-sm transition-colors hover:bg-muted/50"
        >
          <span class="v2-settings-row-icon">
            <BookOpen class="size-4" />
          </span>
          <span class="v2-settings-row-copy">
            <span class="v2-settings-row-title">
              <T>Documentation</T>
            </span>
            <span class="v2-settings-row-description">heyditto.ai/docs</span>
          </span>
          <ExternalLink class="size-4 text-muted-foreground transition-colors group-hover:text-foreground" />
        </a>
      </V2SettingsGroup>

      <V2SettingsGroup
        title={<T>Release notes</T>}
        action={
          <span class="text-xs text-muted-foreground">
            <T>
              <Var>{ALL_VERSIONS_NEWEST_FIRST.length}</Var> versions
            </T>
          </span>
        }
      >
        <div class="v2-settings-release-list">
          <For each={visibleVersionEntries()}>
            {(entry, i) => <VersionRow entry={entry} defaultOpen={i() === 0} />}
          </For>
          <Show when={ALL_VERSIONS_NEWEST_FIRST.length > INITIAL_RELEASE_NOTES}>
            <Button
              variant="outline"
              class="mt-4 min-h-11 w-full sm:w-auto"
              aria-expanded={showAllVersions()}
              onClick={() => setShowAllVersions((value) => !value)}
            >
              <Show
                when={showAllVersions()}
                fallback={
                  <T>
                    Show all <Var>{ALL_VERSIONS_NEWEST_FIRST.length}</Var>{" "}
                    versions
                  </T>
                }
              >
                <T>Show recent versions</T>
              </Show>
            </Button>
          </Show>
        </div>
      </V2SettingsGroup>
    </V2SettingsPage>
  )
}

export default AboutTabContent
