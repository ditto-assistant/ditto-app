import { createSignal, onCleanup, onSettled, Show } from "solid-js"
import { render } from "@solidjs/web"
import { Button, buttonVariants } from "@/components/ui/button"
import "./site.css"
import "./graph.js"

type State = {
  SignedIn: boolean
  CanSubscribe: boolean
  CanAsk: boolean
  Open: string
  Revision: string
  Account: string
}
function Actions(props: { handle: string; app: string }) {
  const [state, setState] = createSignal<State>()
  const [error, setError] = createSignal("")
  const [pending, setPending] = createSignal(false)
  const [selected, setSelected] = createSignal("")
  const endpoint =
    "/api/profile?" + new URLSearchParams({ handle: props.handle })
  const login =
    "/auth/sign-in?redirect=" +
    encodeURIComponent(location.pathname + location.search)
  function trial() {
    const url = new URL("/temporary", props.app)
    url.searchParams.set("trySpace", props.handle)
    if (selected()) url.searchParams.set("subject", selected())
    return url.href
  }
  const [active, setActive] = createSignal<AbortController>()
  function clear() {
    active()?.abort()
    setState(undefined)
    setError("")
    setPending(false)
  }
  async function refresh(subscribe = false) {
    if (subscribe && (!state()?.CanSubscribe || pending())) return
    active()?.abort()
    const request = new AbortController()
    setActive(request)
    const { signal } = request
    setError("")
    setPending(true)
    try {
      const response = await fetch(
        subscribe ? endpoint.replace("?", "/subscribe?") : endpoint,
        {
          signal,
          cache: "no-store",
          redirect: "error",
          ...(subscribe
            ? {
                method: "POST",
                headers: { "Content-Type": "application/json" },
                body: JSON.stringify({ Revision: state()?.Revision }),
              }
            : {}),
        }
      )
      if (!response.ok) {
        if ([401, 403, 409].includes(response.status)) setState(undefined)
        throw new Error()
      }
      const next: State = await response.json()
      if (!signal.aborted) setState(next)
    } catch {
      if (!signal.aborted) {
        if (!subscribe) setState(undefined)
        setError(
          subscribe
            ? "Couldn’t confirm subscription. Refresh to check."
            : "Couldn’t load this profile’s actions."
        )
      }
    } finally {
      if (!signal.aborted) setPending(false)
    }
  }
  onSettled(() => {
    const events = new AbortController()
    const opts = { signal: events.signal }
    window.addEventListener("pagehide", clear, opts)
    window.addEventListener(
      "pageshow",
      (e) => {
        if (e.persisted) void refresh()
      },
      opts
    )
    document.addEventListener(
      "visibilitychange",
      () => (document.hidden ? clear() : void refresh()),
      opts
    )
    document
      .getElementById("public-space-graph")
      ?.addEventListener(
        "ditto:space-select",
        (event) => setSelected((event as CustomEvent).detail?.id ?? ""),
        opts
      )
    void refresh()
    onCleanup(() => {
      events.abort()
      active()?.abort()
    })
  })
  return (
    <>
      <Show when={error()}>
        <p role="alert">{error()}</p>
        <Button variant="outline" onClick={() => void refresh()}>
          Refresh
        </Button>
      </Show>
      <Show when={state()}>
        {(s) => (
          <>
            <div class="actions">
              <Show
                when={s().SignedIn}
                fallback={
                  <Show when={s().CanSubscribe || s().CanAsk}>
                    <a class={buttonVariants() + " try"} href={login}>
                      Sign in to{" "}
                      {s().CanSubscribe
                        ? "subscribe or ask Ditto"
                        : "ask Ditto"}
                    </a>
                  </Show>
                }
              >
                <Show when={s().Open}>
                  <a class={buttonVariants() + " try"} href={s().Open}>
                    Open in Ditto ↗
                  </a>
                </Show>
                <Show when={s().CanAsk && !s().Open}>
                  <a class={buttonVariants() + " try"} href={trial()}>
                    Ask Ditto privately ↗
                  </a>
                </Show>
                <Show when={s().CanSubscribe}>
                  <Button
                    class="subscribe"
                    disabled={pending()}
                    onClick={() => void refresh(true)}
                  >
                    {pending() ? "Subscribing…" : "Subscribe"}
                  </Button>
                </Show>
              </Show>
            </div>
            <Show when={s().SignedIn && s().CanAsk && !s().Open}>
              <p>
                Try {selected() ? "this topic" : "this Space"} in a temporary
                chat with your Ditto. Uses your credits. No subscription needed.
              </p>
            </Show>
            <Show when={s().SignedIn && s().Account}>
              <p>Signed in as {s().Account}</p>
            </Show>
          </>
        )}
      </Show>
    </>
  )
}
const host = document.getElementById("profile-actions")
if (host?.dataset.handle && host.dataset.app) {
  const { handle, app } = host.dataset
  render(() => <Actions handle={handle!} app={app!} />, host)
}
