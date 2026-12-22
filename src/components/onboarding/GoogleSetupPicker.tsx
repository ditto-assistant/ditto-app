import { createEffect, createMemo, createSignal, For, Show } from "solid-js"
import type { ComposioConnection } from "@/api/composio"
import { useGoogleWorkspaceBundle } from "@/components/apps/GoogleWorkspaceBundle"
import { GOOGLE_SUPER_SLUG } from "@/components/apps/googleWorkspace"
import { ChatComposioConnectButton } from "@/components/chat-message/ChatComposioConnectButton"
import { ChevronDown } from "@/components/shell/AppIcons"
import { Button } from "@/components/ui/button"
import { useAuth } from "@/hooks/useAuth"
import {
  markComposioAuthorizationReturned,
  pendingComposioAppConnect,
} from "@/hooks/useComposioConnectionCompletion"
import { msg, T, useT } from "@/i18n"

const usable = (c: ComposioConnection) =>
  c.status === "ACTIVE" && !c.needsReconnect
// Google Workspace product marks from workspace.google.com. These are
// examples of services, never a list of grants for the connected account.
const services = [
  "Gmail",
  "Calendar",
  "Drive",
  "Docs",
  "Sheets",
  "Slides",
  "Meet",
]

export default function GoogleSetupPicker(props: {
  onSkip: () => void
  onComplete: () => void
}) {
  const t = useT()
  const { user } = useAuth()
  const bundle = useGoogleWorkspaceBundle()
  const [expanded, setExpanded] = createSignal(false)
  const apps = createMemo(() =>
    bundle
      .summary()
      .apps.filter(
        (a) =>
          a.slug === GOOGLE_SUPER_SLUG &&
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
  // A different active account cannot complete a pending sign-in.
  createEffect(
    () =>
      !bundle.isError() &&
      !bundle.isPending() &&
      !busy() &&
      !pending(GOOGLE_SUPER_SLUG) &&
      apps()[0]?.connectionStatus === "connected",
    (ready) => {
      if (ready) props.onComplete()
    }
  )
  return (
    <section
      class="w-full min-w-0 rounded-2xl border border-border bg-card p-4 text-card-foreground"
      data-testid="chat-app-connections"
      aria-label="Google"
    >
      <button
        type="button"
        aria-label={t(msg("Google services")) + ", " + services.join(", ")}
        class="mb-3 flex w-full min-w-0 items-center gap-1 rounded-lg text-left"
        aria-expanded={expanded() ? "true" : "false"}
        onClick={() => setExpanded(!expanded())}
      >
        <span class="min-w-0 flex-1">
          <span class="block text-[17px] font-semibold">
            <T>Google services</T>
          </span>
          <Show when={!expanded()}>
            <span class="isolate mt-2 flex" aria-hidden="true">
              <For each={services}>
                {(name, index) => (
                  <span
                    class="flex aspect-square w-[18%] max-w-[42px] items-center justify-center rounded-full bg-zinc-100 ring-2 ring-card not-first:-ml-[4%]"
                    style={{ "z-index": services.length - index() }}
                  >
                    <img
                      class="size-[70%]"
                      alt=""
                      src={"/google-services/" + name.toLowerCase() + ".svg"}
                    />
                  </span>
                )}
              </For>
            </span>
          </Show>
        </span>
        <ChevronDown
          class={["size-5 shrink-0", { "rotate-180": expanded() }]}
          aria-hidden="true"
        />
      </button>
      <Show when={expanded()}>
        <ul class="mb-3 grid grid-cols-3 min-[375px]:grid-cols-4 gap-y-3 text-center text-xs">
          <For each={services}>
            {(name) => (
              <li class="min-w-0 wrap-anywhere">
                <img
                  class="mx-auto mb-1 size-7"
                  alt=""
                  src={"/google-services/" + name.toLowerCase() + ".svg"}
                />
                {name}
              </li>
            )}
          </For>
        </ul>
        <p class="mb-3 text-sm text-muted-foreground">
          <T>
            Google shows the full permission list. Ditto can only use the access
            you approve.
          </T>
        </p>
      </Show>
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
                fallback={<T>Unavailable for this account</T>}
              >
                <T>Loading…</T>
              </Show>
            </div>
          }
        >
          <Show
            when={
              !busy() &&
              (apps()[0]?.connectionStatus !== "connected" ||
                pending(GOOGLE_SUPER_SLUG)?.notFinished)
            }
            fallback={
              <div role="status" class="py-3 text-center text-sm">
                <T>Connecting</T>…
              </div>
            }
          >
            <ChatComposioConnectButton
              slug={GOOGLE_SUPER_SLUG}
              name={t(msg("Google services"))}
              reply={false}
              class="min-h-11 w-full px-1 rounded-xl bg-primary text-primary-foreground hover:bg-primary/90 hover:text-primary-foreground"
            >
              <T>Connect Google services</T>
            </ChatComposioConnectButton>
          </Show>
        </Show>
      </Show>
      <div data-testid="setup-inbox-actions" class="mt-1 flex justify-center">
        <Button
          type="button"
          variant="ghost"
          class="min-h-11"
          data-testid="setup-inbox-decline"
          onClick={() => props.onSkip()}
        >
          <T>Maybe later</T>
        </Button>
      </div>
    </section>
  )
}
