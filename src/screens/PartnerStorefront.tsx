import { useQuery } from "@tanstack/solid-query"
import { useNavigate, useParams } from "@solidjs/router"
import { createEffect, createSignal, For, onCleanup, Show } from "solid-js"
import { ArrowRight, Layers, Lock } from "lucide-solid"
import { getStorePage, startSetup } from "@/api/partnerStorefront"
import { Button } from "@/components/ui/button"
import { useAuth } from "@/hooks/useAuth"
import { isNativePlatform } from "@/lib/platform"
import { queryData } from "@/lib/queryData"
import { getErrorMessage } from "@/types/errors"

export default function PartnerStorefront() {
  const params = useParams()
  const navigate = useNavigate()
  const { user, isLoading } = useAuth()
  const id = () => params.id ?? ""
  const page = useQuery(() => ({
    queryKey: ["partner-storefront", id(), user()?.uid ?? "public"],
    enabled: !isLoading(),
    queryFn: () => getStorePage(id()),
    retry: false,
  }))
  const [name, setName] = createSignal("")
  const [busy, setBusy] = createSignal(false)
  const [message, setMessage] = createSignal("")
  const [ready, setReady] = createSignal("")
  const [pending, setPending] = createSignal(false)
  const storageKey = () => `storefront:${id()}:${user()?.uid}`
  let generation = 0
  let timer: ReturnType<typeof setTimeout> | undefined
  function reset() {
    generation++
    clearTimeout(timer)
  }
  onCleanup(reset)
  async function submit(
    resume = false,
    attempt = 0,
    organization = name().trim()
  ) {
    const uid = user()?.uid
    if (!uid) {
      navigate(`/login?redirect=${encodeURIComponent("/build/" + id())}`)
      return
    }
    if (busy() || !organization) return
    const current = generation
    const key = storageKey()
    setBusy(true)
    setMessage("")
    try {
      const result = await startSetup(id(), organization, resume, uid)
      if (current !== generation || key !== storageKey()) return
      if ("checkout" in result) {
        sessionStorage.setItem(key, organization)
        window.location.assign(result.checkout)
      } else if ("pending" in result) {
        setPending(true)
        if (attempt < 5) {
          setMessage("Checking your subscription…")
          timer = setTimeout(() => void submit(true, attempt + 1), 3000)
        } else {
          setMessage(
            "Payment hasn’t been confirmed yet. If you completed checkout, check again in a moment."
          )
        }
      } else {
        sessionStorage.removeItem(key)
        setReady(result.slug)
      }
    } catch (error) {
      if (current === generation) setMessage(getErrorMessage(error))
    } finally {
      if (current === generation) setBusy(false)
    }
  }
  let initializedKey: string | undefined
  createEffect(
    () => [storageKey(), Boolean(queryData(page)), isLoading()] as const,
    ([key, loaded, loading]) => {
      // A query refresh must not clear a completed or in-flight setup.
      if (initializedKey === key) return
      initializedKey = undefined
      reset()
      setName("")
      setBusy(false)
      setMessage("")
      setReady("")
      setPending(false)
      if (loading || !loaded || !user()?.uid || isNativePlatform()) return
      initializedKey = key
      const saved = sessionStorage.getItem(key)
      if (
        new URLSearchParams(window.location.search).get("canceled") === "true"
      ) {
        sessionStorage.removeItem(key)
        setName(saved ?? "")
        setMessage("Checkout canceled. You can start again when ready.")
        return
      }
      if (saved) {
        setName(saved)
        setPending(true)
        void submit(true, 0, saved)
      }
    }
  )
  return (
    <main class="mx-auto w-full max-w-5xl px-6 py-12 text-foreground sm:py-24">
      <Show
        when={queryData(page)}
        fallback={
          <p role="status">
            {page.isPending
              ? "Loading workspace…"
              : "This workspace is unavailable. Ask the partner for a current link."}
          </p>
        }
      >
        {(data) => (
          <div class="grid items-start gap-10 md:grid-cols-[1.5fr_1fr]">
            <section class="min-w-0 break-words">
              <p class="mb-6 flex items-center gap-2 text-sm font-medium">
                <Layers size={18} />
                Ditto · Built by {data().showcase.builtByName}
              </p>
              <h1 class="text-4xl font-semibold tracking-tight sm:text-5xl">
                {data().showcase.headline}
              </h1>
              <Show when={data().showcase.subtitle}>
                <p class="mt-4 text-xl">{data().showcase.subtitle}</p>
              </Show>
              <p class="mt-5 whitespace-pre-line leading-relaxed text-muted-foreground">
                {data().showcase.summary}
              </p>
              <For each={data().showcase.highlights}>
                {(item) => (
                  <div class="mt-6 border-t pt-4">
                    <h2 class="font-semibold">{item.title}</h2>
                    <p class="text-muted-foreground">{item.description}</p>
                  </div>
                )}
              </For>
              <h2 class="mt-8 font-semibold">Included in your copy</h2>
              <For each={data().spaces}>
                {(space, i) => (
                  <p class="mt-2 text-sm">
                    Space {i() + 1} ·{" "}
                    {[
                      [space.agents, "agent"],
                      [space.docs, "document"],
                      [space.workflows, "workflow"],
                      [space.schedules, "schedule"],
                    ]
                      .filter(([count]) => count)
                      .map(
                        ([count, label]) =>
                          `${count} ${label}${count === 1 ? "" : "s"}`
                      )
                      .join(" · ") || "Empty Space"}
                  </p>
                )}
              </For>
            </section>
            <section class="rounded-2xl border bg-card p-6 shadow-sm">
              <Show
                when={!ready()}
                fallback={
                  <>
                    <h2 class="mb-4 text-xl font-semibold">
                      Your organization is ready
                    </h2>
                    <Button
                      onClick={() =>
                        navigate("/?graph=" + encodeURIComponent(ready()))
                      }
                    >
                      Open workspace <ArrowRight size={16} />
                    </Button>
                  </>
                }
              >
                <h2 class="text-xl font-semibold">Make it yours</h2>
                <p class="mt-3 text-sm text-muted-foreground">
                  You own the new organization. Connect your own services after
                  setup. Schedules start paused.
                </p>
                <Show
                  when={!isNativePlatform()}
                  fallback={<p class="mt-5">Complete setup on the web.</p>}
                >
                  <p class="mt-6 font-semibold">
                    Ditto Pro ·{" "}
                    {new Intl.NumberFormat("en-US", {
                      style: "currency",
                      currency: "USD",
                    }).format(data().monthlyCents / 100)}
                    /month
                  </p>
                  <p class="mt-2 text-sm text-muted-foreground">
                    An active Pro plan with room for a new organization is
                    required. Existing eligible subscribers can start
                    immediately. New subscriptions renew monthly until canceled.
                  </p>
                  <Show when={user()?.uid}>
                    <label class="mt-6 block text-sm font-medium">
                      Organization name
                      <input
                        class="mt-2 w-full rounded-lg border bg-background px-3 py-2"
                        maxlength={80}
                        value={name()}
                        disabled={busy() || pending()}
                        onInput={(e) => setName(e.currentTarget.value)}
                      />
                    </label>
                  </Show>
                  <Button
                    class="mt-5 w-full"
                    disabled={
                      busy() ||
                      isLoading() ||
                      Boolean(user()?.uid && !name().trim())
                    }
                    onClick={() => {
                      clearTimeout(timer)
                      void submit(pending(), 5)
                    }}
                  >
                    {busy()
                      ? "Checking…"
                      : pending()
                        ? "Check subscription"
                        : user()?.uid
                          ? "Start setup"
                          : "Sign in or create account"}
                    <ArrowRight size={16} />
                  </Button>
                  <Show when={pending() && !busy()}>
                    <button
                      class="mt-3 text-sm underline"
                      onClick={() => {
                        reset()
                        sessionStorage.removeItem(storageKey())
                        setPending(false)
                        setMessage("")
                      }}
                    >
                      Return to setup
                    </button>
                  </Show>
                  <p role="status" class="mt-3 text-sm">
                    {message()}
                  </p>
                </Show>
                <p class="mt-5 flex items-center gap-2 text-xs text-muted-foreground">
                  <Lock size={14} />
                  Your account stays private from the partner.
                </p>
              </Show>
            </section>
          </div>
        )}
      </Show>
    </main>
  )
}
