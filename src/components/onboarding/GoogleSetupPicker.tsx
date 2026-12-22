import { createEffect, createMemo, createSignal, For, Show } from "solid-js"
import type { ComposioConnection } from "@/api/composio"
import { useGoogleWorkspaceBundle } from "@/components/apps/GoogleWorkspaceBundle"
import { GOOGLE_SUPER_SLUG } from "@/components/apps/googleWorkspace"
import { GOOGLE_APP_ICONS } from "@/components/apps/GoogleIcons"
import AppIcon from "@/components/apps/AppIcon"
import { ChatComposioConnectButton } from "@/components/chat-message/ChatComposioConnectButton"
import ConnectorLogo from "@/components/connectors/ConnectorLogo"
import { Check, ChevronDown } from "@/components/shell/AppIcons"
import { Button } from "@/components/ui/button"
import { useAuth } from "@/hooks/useAuth"
import {
  markComposioAuthorizationReturned,
  pendingComposioAppConnect,
} from "@/hooks/useComposioConnectionCompletion"
import { msg, T, useT } from "@/i18n"

const usable = (c: ComposioConnection) =>
  c.status === "ACTIVE" && !c.needsReconnect
const starter = (slug: string) => slug === "gmail" || slug === "googlecalendar"

export default function GoogleSetupPicker(props: {
  onSkip: () => void
  onComplete: (slugs: string[]) => void
}) {
  const t = useT()
  const { user } = useAuth()
  const bundle = useGoogleWorkspaceBundle()
  const [expanded, setExpanded] = createSignal(false)
  const [started, setStarted] = createSignal(false)
  const [selected, setSelected] = createSignal(
    new Set(["gmail", "googlecalendar"])
  )
  const apps = createMemo(() =>
    bundle
      .summary()
      .apps.filter(
        (a) =>
          a.slug !== GOOGLE_SUPER_SLUG &&
          (a.connectionStatus === "connected"
            ? a.connections.some(usable)
            : ["available", "connecting"].includes(a.connectionStatus))
      )
  )
  const pending = (slug: string) =>
    user()?.uid ? pendingComposioAppConnect(user()!.uid, slug) : undefined
  // COOP can sever the popup before it signals the opener. A verified
  // ACTIVE entry for this exact attempt is sufficient to resume /complete.
  // A different already-connected account must never consume the attempt.
  const verifiedPending = createMemo(() =>
    apps().flatMap((app) => {
      const row = pending(app.slug)
      return row &&
        app.connectionStatus === "connected" &&
        app.connections.some((c) => c.id === row.id && usable(c))
        ? [row.id]
        : []
    })
  )
  createEffect(
    () => ({ uid: user()?.uid, ids: verifiedPending() }),
    ({ uid, ids }) => {
      if (uid) for (const id of ids) markComposioAuthorizationReturned(uid, id)
    }
  )
  const busy = () =>
    verifiedPending().length > 0 ||
    apps().some(
      (a) =>
        pending(a.slug)?.authorizing ||
        (a.connectionStatus === "connecting" && !pending(a.slug)?.notFinished)
    )
  const connected = () =>
    apps()
      .filter((a) => a.connectionStatus === "connected")
      .map((a) => a.slug)
  const remaining = () =>
    apps().filter((a) => a.connectionStatus !== "connected")
  const queue = () => remaining().filter((a) => selected().has(a.slug))
  const all = () =>
    remaining().length > 0 && queue().length === remaining().length
  const visible = () =>
    apps().filter(
      (a) => starter(a.slug) || expanded() || a.connectionStatus === "connected"
    )
  const toggle = (slug: string) =>
    setSelected((prev) => {
      const next = new Set(prev)
      if (next.has(slug)) next.delete(slug)
      else next.add(slug)
      return next
    })
  // Catalog refresh can beat completion verification. Keep its observer mounted
  // until the pending row settles and the inline offer has been recorded.
  createEffect(
    () => ({
      done: connected(),
      waiting: busy() || (started() && queue().length > 0),
    }),
    ({ done, waiting }) => {
      if (done.length && !waiting) props.onComplete(done)
    }
  )
  return (
    <section
      class="w-full min-w-0 rounded-2xl border border-border bg-card p-4 text-card-foreground"
      data-testid="chat-app-connections"
      aria-label="Google"
    >
      <div class="mb-2 flex items-center gap-2 font-semibold">
        <ConnectorLogo provider="google" size={22} decorative />
        Google
      </div>
      <Show
        when={!bundle.isError()}
        fallback={
          <Button variant="ghost" onClick={() => bundle.refetch()}>
            <T>Try again</T>
          </Button>
        }
      >
        <Show
          when={apps().length}
          fallback={
            <div class="py-4 text-sm text-muted-foreground" role="status">
              <Show
                when={bundle.isPending()}
                fallback={<T>We couldn't load your Google apps.</T>}
              >
                <T>Loading…</T>
              </Show>
            </div>
          }
        >
          <div class="max-h-[min(38dvh,22rem)] overflow-y-auto overscroll-contain">
            <For each={visible()}>
              {(app) => {
                const Icon = GOOGLE_APP_ICONS[app.slug.replace(/^google/, "")]
                const done = () => app.connectionStatus === "connected"
                const checked = () => done() || selected().has(app.slug)
                return (
                  <button
                    type="button"
                    role="switch"
                    aria-label={app.name}
                    aria-checked={checked() ? "true" : "false"}
                    disabled={done() || busy()}
                    class="flex min-h-12 w-full items-center gap-3 rounded-lg px-1 py-2 text-left text-sm active:bg-muted"
                    onClick={() => toggle(app.slug)}
                  >
                    {Icon ? (
                      <Icon size={23} />
                    ) : (
                      <AppIcon
                        url={app.iconUrl}
                        alt=""
                        fallbackLabel={app.name}
                        loading="eager"
                        class="size-6 rounded-none bg-transparent"
                      />
                    )}
                    <span class="min-w-0 flex-1 break-words">
                      {app.name.replace(/^Google /, "")}
                    </span>
                    <Show
                      when={!done()}
                      fallback={
                        <Check
                          class="size-5 text-[var(--status-positive)]"
                          aria-hidden="true"
                        />
                      }
                    >
                      <span
                        aria-hidden="true"
                        class={[
                          "flex h-6 w-11 shrink-0 items-center rounded-full p-0.5",
                          checked()
                            ? "justify-end bg-primary"
                            : "justify-start bg-muted-foreground/50",
                        ]}
                      >
                        <span class="size-5 rounded-full bg-background shadow-sm" />
                      </span>
                    </Show>
                  </button>
                )
              }}
            </For>
          </div>
          <Show when={apps().some((a) => !starter(a.slug))}>
            <div class="flex items-center justify-between gap-1 border-t border-border text-sm">
              <button
                type="button"
                class="inline-flex min-h-11 items-center gap-1"
                aria-expanded={expanded() ? "true" : "false"}
                onClick={() => setExpanded(!expanded())}
              >
                <T>More apps</T>
                <ChevronDown
                  class={["size-4", { "rotate-180": expanded() }]}
                  aria-hidden="true"
                />
              </button>
              <Show when={expanded()}>
                <button
                  type="button"
                  class="min-h-11 font-medium"
                  disabled={busy()}
                  onClick={() =>
                    setSelected(
                      new Set(all() ? [] : remaining().map((a) => a.slug))
                    )
                  }
                >
                  <Show when={all()} fallback={<T>Select all</T>}>
                    <T>Clear all</T>
                  </Show>
                </button>
              </Show>
            </div>
          </Show>
          <Show
            when={!busy()}
            fallback={
              <div role="status" class="py-3 text-center text-sm">
                <T>Connecting</T>…
              </div>
            }
          >
            <Show
              keyed
              when={queue()[0]}
              fallback={
                <Show when={!connected().length}>
                  <Button class="mt-2 min-h-11 w-full rounded-xl" disabled>
                    <T>Connect</T>
                  </Button>
                </Show>
              }
            >
              {(app) => (
                <ChatComposioConnectButton
                  slug={app.slug}
                  name={app.name}
                  reply={false}
                  onStart={() => setStarted(true)}
                  class="mt-2 w-full rounded-xl bg-primary text-primary-foreground hover:bg-primary/90 hover:text-primary-foreground"
                >
                  <span class="truncate">
                    {t(msg("Connect {{appName}}"), { appName: app.name })}
                  </span>
                  <Show when={connected().length + queue().length > 1}>
                    <span class="rounded-full bg-background/15 px-2 text-xs">
                      {connected().length + 1} /{" "}
                      {connected().length + queue().length}
                    </span>
                  </Show>
                </ChatComposioConnectButton>
              )}
            </Show>
          </Show>
        </Show>
      </Show>
      <div data-testid="setup-inbox-actions" class="mt-1 flex justify-center">
        <Show
          when={connected().length}
          fallback={
            <Button
              type="button"
              variant="ghost"
              class="min-h-11"
              data-testid="setup-inbox-decline"
              onClick={() => props.onSkip()}
            >
              <T>No, I'm good</T>
            </Button>
          }
        >
          <Button
            type="button"
            variant="ghost"
            class="min-h-11"
            disabled={busy()}
            onClick={() => props.onComplete(connected())}
          >
            <T>Done</T>
          </Button>
        </Show>
      </div>
    </section>
  )
}
