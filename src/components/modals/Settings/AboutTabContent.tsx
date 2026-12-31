import { App } from "@capacitor/app"
import { BookOpen, ExternalLink } from "@/components/shell/AppIcons"
import {
  Component,
  createSignal,
  For,
  Loading,
  onCleanup,
  onSettled,
  Show,
} from "solid-js"
import {
  ALL_VERSIONS_NEWEST_FIRST,
  type VersionEntry,
} from "@/components/WhatsNew/versionsList"
import "@/components/WhatsNew/WhatsNew.css"
import { Button } from "@/components/ui/button"
import {
  SettingsGroup,
  SettingsPage,
} from "@/components/shell/SettingsPrimitives"
import {
  Collapsible,
  CollapsibleContent,
  CollapsibleTrigger,
} from "@/components/ui/collapsible"
import Spinner from "@/components/ui/Spinner"
import { msg, T, useT, Var } from "@/i18n"
import { track } from "@/lib/analytics"
import { isComposingKey } from "@/lib/isComposingKey"
import { isNativePlatform } from "@/lib/platform"
import { APP_VERSION as appVersion } from "@/lib/appVersion"

import { DesktopUpdatesSection } from "./DesktopUpdatesSection"

const DOCS_URL = "https://heyditto.ai/docs"
const RELEASE_PAGE_SIZE = 20

// A held Enter would skip pages or immediately collapse a newly opened note.
function preventRepeatedEnter(event: KeyboardEvent) {
  if (event.key === "Enter" && event.repeat && !isComposingKey(event))
    event.preventDefault()
}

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
        onKeyDown={preventRepeatedEnter}
        class="settings-release-trigger flex w-full items-center justify-between gap-3 px-4 py-3 text-left text-sm font-medium transition-colors hover:bg-muted/50"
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
      <CollapsibleContent class="settings-release-content border-t border-border px-4 pb-4 pt-1">
        <Loading
          fallback={
            <div class="flex items-center justify-center py-6">
              <Spinner size="sm" />
            </div>
          }
        >
          <LazyComp />
        </Loading>
      </CollapsibleContent>
    </Collapsible>
  )
}

const AboutTabContent: Component = () => {
  const [nativeAppVersion, setNativeAppVersion] = createSignal<string | null>(
    null
  )
  const [start, setStart] = createSignal(0)
  const total = ALL_VERSIONS_NEWEST_FIRST.length
  const end = () => Math.min(start() + RELEASE_PAGE_SIZE, total)
  const visibleVersionEntries = () =>
    ALL_VERSIONS_NEWEST_FIRST.slice(start(), end())
  let disposed = false

  onSettled(() => {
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

  return (
    <SettingsPage>
      <SettingsGroup title={<T>Ditto</T>}>
        <div class="settings-row">
          <span class="settings-row-copy">
            <span class="settings-row-title">
              <T>Ditto version</T>
            </span>
            <span class="settings-row-description">v{appVersion}</span>
          </span>
        </div>

        <Show when={nativeAppVersion()}>
          {(version) => (
            <div class="settings-row">
              <span class="settings-row-copy">
                <span class="settings-row-title">
                  <T>App version</T>
                </span>
                <span class="settings-row-description">v{version()}</span>
              </span>
            </div>
          )}
        </Show>

        <a
          href={DOCS_URL}
          target="_blank"
          rel="noopener noreferrer"
          onClick={handleDocsClick}
          class="settings-row group text-sm transition-colors hover:bg-muted/50"
        >
          <span class="settings-row-icon">
            <BookOpen class="size-4" />
          </span>
          <span class="settings-row-copy">
            <span class="settings-row-title">
              <T>Documentation</T>
            </span>
            <span class="settings-row-description">heyditto.ai/docs</span>
          </span>
          <ExternalLink class="size-4 text-muted-foreground transition-colors group-hover:text-foreground" />
        </a>
      </SettingsGroup>

      <DesktopUpdatesSection />
      <SettingsGroup
        title={<T>Release notes</T>}
        description={
          <T>
            Notes cover user-facing changes and may appear after an update. Some
            builds have no separate notes.
          </T>
        }
        action={
          <span class="text-xs text-muted-foreground">
            <T>
              <Var>{ALL_VERSIONS_NEWEST_FIRST.length}</Var> versions
            </T>
          </span>
        }
      >
        <Show when={total > RELEASE_PAGE_SIZE}>
          <div class="flex flex-wrap items-center gap-3 py-2">
            <Button
              variant="outline"
              onKeyDown={preventRepeatedEnter}
              disabled={start() === 0}
              onClick={() =>
                setStart((value) => Math.max(0, value - RELEASE_PAGE_SIZE))
              }
            >
              <T>Newer versions</T>
            </Button>
            <span role="status" class="text-sm text-muted-foreground">
              <T>
                <Var>{start() + 1}</Var>–<Var>{end()}</Var> of{" "}
                <Var>{total}</Var>
              </T>
            </span>
            <Button
              variant="outline"
              onKeyDown={preventRepeatedEnter}
              disabled={end() >= total}
              onClick={() => setStart(end())}
            >
              <T>Older versions</T>
            </Button>
          </div>
        </Show>
        <div class="settings-release-list">
          <For each={visibleVersionEntries()}>
            {(entry, i) => <VersionRow entry={entry} defaultOpen={i() === 0} />}
          </For>
        </div>
      </SettingsGroup>
    </SettingsPage>
  )
}

export default AboutTabContent
