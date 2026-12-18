import { useQuery } from "@tanstack/solid-query"
import { useNavigate } from "@solidjs/router"
import { BookOpen, Check } from "lucide-solid"
import { Match, Show, Switch } from "solid-js"
import { z } from "zod"
import { Button } from "@/components/ui/button"
import { Card, CardContent } from "@/components/ui/card"
import { useAuth } from "@/hooks/useAuth"
import { useSubscribeKnowledgeGraph } from "@/hooks/useKnowledgeGraphs"
import { T } from "@/i18n"
import { fetchDittoAPIOrThrow } from "@/lib/fetchDittoAPI"
import { queryData } from "@/lib/queryData"
import { subscriptionDestination, subscriptionHandle } from "@/lib/spaceLink"

const summary = z.object({ title: z.string(), description: z.string() })

export default function PublicSpace(props: { handle: string }) {
  const { user, isLoading } = useAuth()
  const navigate = useNavigate()
  const handle = () => subscriptionHandle(props.handle)
  const info = useQuery(() => ({
    queryKey: ["public-space", handle()],
    enabled: Boolean(handle()),
    queryFn: () =>
      fetchDittoAPIOrThrow(
        "/api/v4/public-spaces/summary?" +
          new URLSearchParams({ handle: handle() ?? "" }),
        summary,
        { method: "GET" }
      ),
    retry: false,
    gcTime: 0,
  }))
  const subscribe = useSubscribeKnowledgeGraph()
  const submit = () => {
    const target = handle()
    if (!target || isLoading() || subscribe.isPending) return
    if (!user()?.uid) {
      navigate(
        "/login?redirect=" + encodeURIComponent(subscriptionDestination(target))
      )
      return
    }
    void subscribe.mutate(target).catch(() => {})
  }
  return (
    <main class="mx-auto flex min-h-dvh w-full max-w-md items-center px-5 py-10">
      <Card class="w-full">
        <CardContent class="space-y-5 break-words p-6">
          <div class="flex items-center gap-2 text-sm font-medium text-muted-foreground">
            <BookOpen class="size-4" /> <T>Ditto Space</T>
          </div>
          <Switch>
            <Match when={!handle() || info.isError}>
              <h1 class="text-xl font-semibold">
                <T>This Space is unavailable</T>
              </h1>
              <p>
                <T>
                  Check the link or ask the owner if the Space is still public.
                </T>
              </p>
              <Show when={handle()}>
                <Button variant="outline" onClick={() => void info.refetch()}>
                  <T>Try again</T>
                </Button>
              </Show>
            </Match>
            <Match when={info.isPending}>
              <p role="status">
                <T>Loading Space…</T>
              </p>
            </Match>
            <Match when={queryData(info)}>
              <header>
                <h1 class="text-2xl font-semibold">
                  {queryData(info)?.title || "@" + handle()}
                </h1>
                <Show when={queryData(info)?.title}>
                  <p class="text-sm text-muted-foreground">@{handle()}</p>
                </Show>
              </header>
              <Show when={queryData(info)?.description}>
                <p class="whitespace-pre-line">
                  {queryData(info)?.description}
                </p>
              </Show>
              <p class="text-sm text-muted-foreground">
                <T>
                  Your agents can search this Space’s existing and future notes.
                  You can unsubscribe in Settings.
                </T>
              </p>
              <Show
                when={subscribe.isSuccess}
                fallback={
                  <Button
                    class="w-full"
                    disabled={isLoading() || subscribe.isPending}
                    onClick={submit}
                  >
                    <Show
                      when={user()?.uid}
                      fallback={<T>Sign in to subscribe</T>}
                    >
                      <T>Subscribe</T>
                    </Show>
                  </Button>
                }
              >
                <p role="status" class="flex items-center gap-2">
                  <Check class="size-4" />
                  <T>Subscribed</T>
                </p>
                <Button class="w-full" onClick={() => navigate("/")}>
                  <T>Open Ditto</T>
                </Button>
              </Show>
            </Match>
          </Switch>
        </CardContent>
      </Card>
    </main>
  )
}
