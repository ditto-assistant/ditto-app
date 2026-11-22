import { ArrowUpRight, Plug } from "lucide-solid"
import { createEffect, createMemo, createSignal, For, Show } from "solid-js"
import AppIcon from "@/components/apps/AppIcon"
import { createAppRecommendationFilter } from "@/components/apps/appRecommendations"
import { GOOGLE_APPS } from "@/components/apps/GoogleIcons"
import ConnectorLogo from "@/components/connectors/ConnectorLogo"
import { Button } from "@/components/ui/button"
import { useComposioApps } from "@/hooks/useComposioApps"
import { useAppRecommendations } from "@/hooks/useAppRecommendations"
import { useAuth } from "@/hooks/useAuth"
import { useFeature } from "@/hooks/useFeatures"
import { useGoogleStatus } from "@/hooks/useGoogleApps"
import { useNativeApps } from "@/hooks/useNativeApps"
import { msg, useT } from "@/i18n"
import { retainedQueryData } from "@/lib/queryData"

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
/** A personal-account summary. All connection management stays in the existing Apps surface. */
export default function HomeConnectedApps(props: {
  onOpenApps: () => void
  personalScope: boolean
}) {
  const t = useT()
  const { user } = useAuth()
  const recommendationsEnabled = useFeature("app_recommendations")
  const [requestedFor, setRequestedFor] = createSignal<string | null>(null)
  const personalRecommendations = () =>
    props.personalScope && recommendationsEnabled() && !!user()?.uid
  const requested = () =>
    personalRecommendations() && requestedFor() === user()?.uid
  const recommendationScope = createMemo(() =>
    JSON.stringify([user()?.uid, props.personalScope, recommendationsEnabled()])
  )
  createEffect(recommendationScope, (_next, previous) => {
    if (previous !== undefined) setRequestedFor(null)
  })
  const recommendations = useAppRecommendations(requested)
  const recommendationFilter = createAppRecommendationFilter()
  const native = useNativeApps()
  const google = useGoogleStatus()
  const catalog = useComposioApps(() => ({ status: "connected", limit: 100 }))
  const nativeData = () =>
    native.isPlaceholderData ? undefined : retainedQueryData(native)
  const catalogData = () =>
    catalog.isPlaceholderData ? undefined : retainedQueryData(catalog)
  const googleData = () => retainedQueryData(google)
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
    !!nativeData()?.apps.some((app) => app.enabled && app.statusUnavailable)
  const ready = () => !!nativeData() && !!catalogData() && !!googleData()
  const incomplete = () => !!catalogData()?.pages.at(-1)?.nextCursor
  const count = () =>
    incomplete()
      ? Math.max(services().length, catalogData()?.pages[0]?.total ?? 0)
      : services().length
  const recommendationData = () =>
    requested() && recommendations.isSuccess ? recommendations.data : undefined
  const suggestions = createMemo(() => {
    const data = recommendationData()
    if (!data || !ready() || failed())
      return recommendationFilter(undefined, [], [], [], "", "")
    return recommendationFilter(
      user()?.uid,
      data.apps,
      catalogData()?.pages.flatMap((page) => page.apps) ?? [],
      [
        ...services().map((app) => ({
          slug: serviceKey(app.id),
          connected: true,
        })),
        ...(nativeData()?.apps ?? [])
          .filter((app) => app.connectionStatus === "connecting")
          .map((app) => ({
            slug: serviceKey(app.id),
            connected: false,
            connecting: true,
          })),
      ],
      "",
      ""
    ).slice(0, 2)
  })
  const requestSuggestions = () => {
    if (!personalRecommendations() || !ready() || failed()) return
    if (requested()) void recommendations.refetch()
    else setRequestedFor(user()!.uid)
  }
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
      <Show when={personalRecommendations()}>
        <div class="mt-3 border-t border-border/50 pt-2">
          <Show when={!requested() || recommendations.isError}>
            <Button
              type="button"
              variant="ghost"
              size="sm"
              class="min-h-11 gap-2 rounded-lg px-2 text-xs"
              disabled={!ready() || failed()}
              onClick={requestSuggestions}
            >
              {requested()
                ? t(msg("Try suggestions again"))
                : t(msg("Suggest apps for me"))}
              <ArrowUpRight class="size-3.5" aria-hidden="true" />
            </Button>
          </Show>
          <Show when={requested()}>
            <p
              class="px-2 py-1 text-xs leading-relaxed text-muted-foreground"
              role="status"
            >
              {recommendations.isError
                ? t(
                    msg("Suggestions couldn't load. You can still browse Apps.")
                  )
                : !recommendationData()
                  ? t(msg("Finding apps for you…"))
                  : failed()
                    ? t(
                        msg(
                          "Open Apps to review your connections before trying suggestions again."
                        )
                      )
                    : !ready()
                      ? t(msg("Checking your connections…"))
                      : suggestions().length === 0
                        ? t(msg("No new app suggestions right now."))
                        : recommendationData()?.basis === "personalized"
                          ? t(
                              msg("Based on your memories and work with Ditto.")
                            )
                          : t(msg("Popular apps to try."))}
            </p>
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
                      <Show
                        when={recommendationData()?.basis === "personalized"}
                      >
                        <span class="block text-xs font-normal text-muted-foreground">
                          {app.recommendationReason === "mentioned"
                            ? t(msg("You mentioned this app in your memories."))
                            : t(msg("Fits the work you do with Ditto."))}
                        </span>
                      </Show>
                    </span>
                  </span>
                  <ArrowUpRight
                    class="size-3.5 shrink-0 text-muted-foreground"
                    aria-hidden="true"
                  />
                </Button>
              )}
            </For>
          </Show>
        </div>
      </Show>
    </section>
  )
}
