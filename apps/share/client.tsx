import { PrivateChat } from "./PrivateChat"
import { createSignal, onCleanup, onSettled, Show } from "solid-js"
import { Portal, render } from "@solidjs/web"
import { Button, buttonVariants } from "@/components/ui/button"
import "./site.css"
import { enableChat } from "./graph.js"

type State = {
  SignedIn: boolean
  CanSubscribe: boolean
  CanAsk: boolean
  Open: string
  Revision: string
  ChatScope: string
  Account: string
}
function Actions(props: { handle: string }) {
  const [state, setState] = createSignal<State>()
  const [error, setError] = createSignal("")
  const [pending, setPending] = createSignal(false)
  const [selected, setSelected] = createSignal("")
  const endpoint =
    "/api/profile?" + new URLSearchParams({ handle: props.handle })
  const login =
    "/auth/sign-in?redirect=" +
    encodeURIComponent(location.pathname + location.search)
  const [chat, setChat] = createSignal("")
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
      if (!signal.aborted) {
        setChat(next.SignedIn && next.CanAsk ? next.ChatScope : "")
        setState(next)
        enableChat(next.SignedIn && next.CanAsk)
      }
    } catch {
      if (!signal.aborted) {
        if (!subscribe || !state()) {
          setState(undefined)
          enableChat(false)
        }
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
    window.addEventListener(
      "pagehide",
      () => {
        clear()
        setChat("")
      },
      opts
    )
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
      <Portal mount={document.getElementById("profile-controls")!}>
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
              <Show when={s().SignedIn && s().Account}>
                <span class="viewer-account">Signed in as {s().Account}</span>
              </Show>
            </>
          )}
        </Show>
      </Portal>
      <div hidden={!state()?.SignedIn || state()?.ChatScope !== chat()}>
        <Show keyed when={chat() && JSON.stringify([chat(), selected()])}>
          {(_key) => (
            <PrivateChat
              handle={props.handle}
              subject={selected()}
              revision={state()?.Revision ?? ""}
              refresh={() => void refresh()}
            />
          )}
        </Show>
      </div>
    </>
  )
}
const host = document.getElementById("profile-actions")
if (host?.dataset.handle && host.dataset.app) {
  const { handle } = host.dataset
  render(() => <Actions handle={handle!} />, host)
}
