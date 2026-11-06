import { ArrowUpRight, Plug } from "lucide-solid"
import { createMemo, For, Show } from "solid-js"
import AppIcon from "@/components/apps/AppIcon"
import { GOOGLE_APPS } from "@/components/apps/GoogleIcons"
import ConnectorLogo from "@/components/connectors/ConnectorLogo"
import { Button } from "@/components/ui/button"
import { useComposioApps } from "@/hooks/useComposioApps"
import { useGoogleStatus } from "@/hooks/useGoogleApps"
import { useNativeApps } from "@/hooks/useNativeApps"
import { msg, useT } from "@/i18n"
import { queryData } from "@/lib/queryData"

interface Theme {
  id: string
  title: string
}
interface Service {
  id: string
  name: string
  iconUrl?: string
  google?: boolean
}
const serviceAliases: Record<string, string> = {
  calendar: "googlecalendar",
  "google-calendar": "googlecalendar",
  drive: "googledrive",
  "google-drive": "googledrive",
  docs: "googledocs",
  "google-docs": "googledocs",
  sheets: "googlesheets",
  "google-sheets": "googlesheets",
}
const serviceKey = (id: string) =>
  serviceAliases[id.toLowerCase()] ?? id.toLowerCase()
const suggestionRules = [
  {
    id: "googlecalendar",
    words: /\b(meetings?|schedule|calendar|appointments?)\b/i,
  },
  { id: "googledrive", words: /\b(documents?|docs|research|files)\b/i },
] as const

/** Literal theme evidence, current catalog availability, and exact service identity only. */
export function homeAppSuggestions(
  themes: readonly Theme[],
  available: readonly Service[],
  connected: ReadonlySet<string>
): Array<Service & { theme: Theme }> {
  return suggestionRules
    .flatMap((rule) => {
      const theme = themes
        .slice(0, 80)
        .find((item) => rule.words.test(item.title))
      const app = available.find((item) => serviceKey(item.id) === rule.id)
      return theme && app && !connected.has(rule.id) ? [{ ...app, theme }] : []
    })
    .slice(0, 2)
}

/** A personal-account summary. All connection management stays in the existing Apps surface. */
export default function HomeConnectedApps(props: {
  onOpenApps: () => void
  themes?: readonly Theme[]
}) {
  const t = useT()
  const native = useNativeApps()
  const google = useGoogleStatus()
  const catalog = useComposioApps(() => ({ status: "connected", limit: 100 }))
  const candidateIds = createMemo(() =>
    suggestionRules
      .filter((rule) =>
        props.themes?.slice(0, 80).some((theme) => rule.words.test(theme.title))
      )
      .map((rule) => rule.id)
  )
  const candidates = useComposioApps(() => ({
    slugs: candidateIds(),
    limit: 2,
    enabled: candidateIds().length > 0,
  }))
  const nativeData = () =>
    native.isPlaceholderData ? undefined : queryData(native)
  const catalogData = () =>
    catalog.isPlaceholderData ? undefined : queryData(catalog)
  const googleData = () => queryData(google)
  const services = createMemo(() => {
    const found = new Map<string, Service>()
    const add = (service: Service) => found.set(serviceKey(service.id), service)
    for (const app of nativeData()?.apps ?? [])
      if (
        app.enabled &&
        !app.statusUnavailable &&
        app.connectionStatus === "connected"
      )
        add({ id: app.id, name: app.name, iconUrl: app.iconUrl })
    for (const page of catalogData()?.pages ?? [])
      for (const app of page.apps)
        if (app.connectionStatus === "connected")
          add({ id: app.slug, name: app.name, iconUrl: app.iconUrl })
    const workspace = googleData()
    if (workspace?.isConnected && workspace.accounts.length > 0)
      for (const app of GOOGLE_APPS)
        if (workspace[app.settingsKey])
          add({ id: app.id, name: app.name, google: true })
    return [...found.values()]
  })
  const failed = () =>
    native.isError ||
    catalog.isError ||
    google.isError ||
    !!nativeData()?.apps.some((app) => app.statusUnavailable)
  const ready = () => !!nativeData() && !!catalogData() && !!googleData()
  const incomplete = () => !!catalogData()?.pages.at(-1)?.nextCursor
  const count = () =>
    incomplete()
      ? Math.max(services().length, catalogData()?.pages[0]?.total ?? 0)
      : services().length
  const suggestions = createMemo(() => {
    if (
      !ready() ||
      failed() ||
      incomplete() ||
      candidates.isPlaceholderData ||
      !candidates.isSuccess
    )
      return []
    const available =
      candidates.data?.pages.flatMap((page) =>
        page.apps
          .filter((app) => app.connectionStatus === "available")
          .map((app) => ({
            id: app.slug,
            name: app.name,
            iconUrl: app.iconUrl,
          }))
      ) ?? []
    return homeAppSuggestions(
      props.themes ?? [],
      available,
      new Set(services().map((app) => serviceKey(app.id)))
    )
  })
  const headline = () =>
    failed()
      ? t(msg("Connection status unavailable"))
      : !ready()
        ? t(msg("Checking your connections…"))
        : count() > 0
          ? t(msg("{{count}}+ apps connected"), { count: count() })
          : t(msg("Connect the apps you use"))

  return (
    <section
      aria-label={t(msg("Your apps"))}
      class="w-full rounded-2xl border border-border/60 bg-muted/20 p-4"
    >
      <div class="flex flex-wrap items-center justify-between gap-3">
        <div class="flex min-w-0 items-center gap-3">
          <span class="flex size-10 shrink-0 items-center justify-center rounded-xl border border-border/50 bg-background text-muted-foreground">
            <Plug class="size-4" aria-hidden="true" />
          </span>
          <div class="min-w-0">
            <h2 class="text-xs font-medium text-muted-foreground">
              {t(msg("Your apps"))}
            </h2>
            <p
              class="mt-0.5 text-sm font-semibold"
              aria-live="polite"
              title={
                ready() && count() > 0
                  ? t(
                      msg(
                        "Connections currently available to Home. View Apps for all your connections."
                      )
                    )
                  : undefined
              }
            >
              {headline()}
            </p>
          </div>
        </div>
        <Button
          type="button"
          variant="outline"
          size="sm"
          class="min-h-11 shrink-0 gap-2 rounded-xl"
          onClick={() => props.onOpenApps()}
        >
          {ready() && !failed() && count() === 0
            ? t(msg("Connect an app"))
            : t(msg("View apps"))}
          <ArrowUpRight class="size-3.5" aria-hidden="true" />
        </Button>
      </div>
      <Show when={services().length > 0}>
        <ul
          class="mt-3 flex flex-wrap items-center gap-2"
          aria-label={t(msg("Connected services shown"))}
        >
          <For each={services().slice(0, 6)}>
            {(app) => (
              <li class="flex max-w-40 items-center gap-1.5 rounded-full border border-border/50 bg-background px-2.5 py-1 text-xs">
                <Show
                  when={app.google}
                  fallback={
                    <AppIcon
                      url={app.iconUrl}
                      alt=""
                      fallbackLabel={app.name}
                      class="size-4 rounded-sm"
                    />
                  }
                >
                  <ConnectorLogo provider="google" size={16} decorative />
                </Show>
                <span class="truncate">{app.name}</span>
              </li>
            )}
          </For>
        </ul>
      </Show>
      <p class="mt-2 text-xs leading-relaxed text-muted-foreground">
        {failed()
          ? t(msg("Open Apps to check or reconnect."))
          : ready() && count() > 0
            ? t(msg("Connected to your personal account."))
            : t(msg("Bring more context into Ditto with the apps you use."))}
      </p>
      <Show when={suggestions().length > 0}>
        <div class="mt-3 flex flex-col gap-1 border-t border-border/50 pt-2">
          <For each={suggestions()}>
            {(app) => (
              <Button
                type="button"
                variant="ghost"
                class="h-auto min-h-11 w-full justify-between gap-3 rounded-lg px-2 py-2 text-left"
                onClick={() => props.onOpenApps()}
              >
                <span class="flex min-w-0 items-center gap-2">
                  <AppIcon
                    url={app.iconUrl}
                    alt=""
                    fallbackLabel={app.name}
                    class="size-6 rounded-md"
                  />
                  <span class="min-w-0">
                    <span class="block text-xs font-medium">
                      {t(msg("Explore {{app}}"), { app: app.name })}
                    </span>
                    <span class="block truncate text-xs font-normal text-muted-foreground">
                      {t(msg("Suggested from “{{theme}}”"), {
                        theme: app.theme.title,
                      })}
                    </span>
                  </span>
                </span>
                <ArrowUpRight
                  class="size-3.5 shrink-0 text-muted-foreground"
                  aria-hidden="true"
                />
              </Button>
            )}
          </For>
        </div>
      </Show>
    </section>
  )
}
