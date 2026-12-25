import { type PaygQuote, paygRefill, paygRefillConsent } from "@/api/payg"
import { useQuery, useQueryClient } from "@tanstack/solid-query"
import { useNavigate, useParams } from "@solidjs/router"
import { createEffect, createSignal, For, onCleanup, Show } from "solid-js"
import { ArrowRight, Lock } from "lucide-solid"
import {
  getStorePage,
  installedGraphs,
  startSetup,
} from "@/api/partnerStorefront"
import { StorePitch } from "./StorePitch"
import "./storefront.css"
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
  const [personal, setPersonal] = createSignal(false)
  const client = useQueryClient()
  const installed = useQuery(() => ({
    queryKey: ["storefront-spaces", user()?.uid, id(), ready()],
    enabled: Boolean(user()?.uid && ready() && !personal()),
    queryFn: () => installedGraphs(user()!.uid),
    retry: false,
    gcTime: 0,
  }))
  const spaces = () =>
    queryData(installed)?.knowledgeGraphs.filter(
      (graph) =>
        graph.companySlug === ready() &&
        graph.mode === "company" &&
        graph.canRead &&
        graph.isCompanyMain === false &&
        graph.alias !== ready()
    ) ?? []
  const [pending, setPending] = createSignal(false)
  const storageKey = () => `storefront:${id()}:${user()?.uid}`
  const [quote, setQuote] = createSignal<PaygQuote>()
  const [refill, setRefill] = createSignal(false)
  const [limit, setLimit] = createSignal("50")
  const refillTerms = () => paygRefill(quote())
  const minimum = () => refillTerms().minimumBudgetCents
  const cap = () => Math.round(Number(limit()) * 100)
  const valid = () =>
    /^\d+(\.\d{1,2})?$/.test(limit()) && cap() >= minimum() && cap() <= 1000000
  const choiceKey = () => `storefront-plan:${id()}`
  const personalKey = () => storageKey() + ":personal"
  function choose(value: boolean) {
    setPersonal(value)
    setQuote(undefined)
    setRefill(false)
    setLimit("50")
    setMessage("")
  }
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
    organization = name().trim(),
    flex = personal()
  ) {
    const uid = user()?.uid
    if (!uid) {
      sessionStorage.setItem(choiceKey(), personal() ? "flex" : "team")
      navigate(`/login?redirect=${encodeURIComponent("/build/" + id())}`)
      return
    }
    if (busy() || (!organization && !flex)) return
    const currentQuote = quote()
    if (flex && currentQuote && !resume) {
      if (refill() && !valid()) return
      if (Date.parse(currentQuote.expiresAt) <= Date.now()) {
        choose(true)
        setMessage("Quote expired. Review a fresh quote to continue.")
        return
      }
    }
    const current = generation
    const key = flex ? personalKey() : storageKey()
    setBusy(true)
    setMessage("")
    try {
      const result = flex
        ? await startSetup(id(), "", resume, uid, {
            personal: true,
            ...(!resume && currentQuote
              ? {
                  quoteId: currentQuote.quoteId,
                  ...(refill()
                    ? {
                        autoTopup: paygRefillConsent(
                          paygRefill(currentQuote),
                          cap()
                        ),
                      }
                    : {}),
                }
              : {}),
          })
        : await startSetup(id(), organization, resume, uid)
      if (
        current !== generation ||
        key !== (flex ? personalKey() : storageKey())
      )
        return
      if ("quote" in result) {
        setQuote(result.quote)
        setRefill(false)
      } else if ("checkout" in result) {
        sessionStorage.setItem(key, flex ? "pending" : organization)
        window.location.assign(result.checkout)
      } else if ("pending" in result) {
        setPending(true)
        if (attempt < 5) {
          setMessage("Checking payment…")
          timer = setTimeout(() => void submit(true, attempt + 1), 3000)
        } else {
          setMessage(
            "Payment hasn’t been confirmed yet. If you completed checkout, check again in a moment."
          )
        }
      } else {
        sessionStorage.removeItem(key)
        // A deep link can arrive while the previous graph list is still fresh.
        for (const queryKey of [
          "accessibleKnowledgeGraphs",
          "dedicatedGraphs",
          "companies",
          "entitlements",
        ]) {
          void client.invalidateQueries({
            queryKey: [queryKey],
            refetchType: "all",
          })
        }
        if (
          current === generation &&
          key === (flex ? personalKey() : storageKey())
        )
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
      choose(false)
      setName("")
      setBusy(false)
      setMessage("")
      setReady("")
      setPending(false)
      if (loading || !loaded || !user()?.uid || isNativePlatform()) return
      initializedKey = key
      const flexPending = sessionStorage.getItem(personalKey())
      const saved = sessionStorage.getItem(key)
      choose(
        Boolean(
          flexPending ||
          (!saved &&
            sessionStorage.getItem(choiceKey()) === "flex" &&
            queryData(page)?.flexAvailable)
        )
      )
      sessionStorage.removeItem(choiceKey())
      if (
        new URLSearchParams(window.location.search).get("canceled") === "true"
      ) {
        sessionStorage.removeItem(flexPending ? personalKey() : key)
        setName(saved ?? "")
        setMessage("Checkout canceled. You can start again when ready.")
        return
      }
      if (flexPending) {
        setPending(true)
        void submit(true, 0, "", true)
        return
      }
      if (saved) {
        setName(saved)
        setPending(true)
        void submit(true, 0, saved, false)
      }
    }
  )
  createEffect(
    () =>
      Boolean(queryData(page)) &&
      (pending() || Boolean(ready()) || Boolean(message())),
    (showStatus) => {
      if (showStatus) document.getElementById("setup")?.scrollIntoView?.()
    }
  )
  return (
    <main class="store-page" data-theme-store={queryData(page)?.showcase.theme}>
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
          <div class="store-wrap">
            <StorePitch showcase={data().showcase} spaces={data().spaces} />
            <div id="setup" tabindex={-1} class="store-setup">
              <section class="min-w-0 break-words">
                <p class="store-tag">Your workspace</p>
                <h2>What's included</h2>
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
              <section class="store-payment">
                <Show
                  when={!ready()}
                  fallback={
                    <>
                      <h2 class="mb-4 text-xl font-semibold">
                        {personal()
                          ? "Your personal copy is ready"
                          : "Your organization is ready"}
                      </h2>
                      <div class="mt-5 min-w-0">
                        <For each={spaces()}>
                          {(space) => (
                            <Button
                              class="store-button mb-2 w-full break-words"
                              onClick={() =>
                                navigate(
                                  "/?graph=" + encodeURIComponent(space.alias)
                                )
                              }
                            >
                              Open {space.name || space.alias}{" "}
                              <ArrowRight size={16} />
                            </Button>
                          )}
                        </For>
                        <Button
                          class={
                            spaces().length ? "w-full" : "store-button w-full"
                          }
                          variant={spaces().length ? "outline" : "default"}
                          onClick={() =>
                            navigate("/?graph=" + encodeURIComponent(ready()))
                          }
                        >
                          Open workspace <ArrowRight size={16} />
                        </Button>
                      </div>
                    </>
                  }
                >
                  <h2 class="text-xl font-semibold">Make it yours</h2>
                  <p class="mt-3 text-sm text-muted-foreground">
                    Connect your own services after setup. Schedules start
                    paused.
                  </p>
                  <Show
                    when={!isNativePlatform()}
                    fallback={<p class="mt-5">Complete setup on the web.</p>}
                  >
                    <Show
                      when={
                        data().flexAvailable && data().flexCents && !pending()
                      }
                    >
                      <fieldset
                        class="mt-5 grid gap-2 text-sm"
                        disabled={busy()}
                      >
                        <legend class="sr-only">Choose a workspace</legend>
                        <label class="cursor-pointer rounded-xl border p-3 has-checked:border-current">
                          <input
                            type="radio"
                            name="plan"
                            checked={personal()}
                            onChange={() => choose(true)}
                          />{" "}
                          <strong>Personal · Flex</strong> · $
                          {(data().flexCents ?? 0) / 100} once
                          <span class="mt-1 block">
                            Your own copy. Pay as you go, with optional
                            automatic refills. No team organization.
                          </span>
                        </label>
                        <label class="cursor-pointer rounded-xl border p-3 has-checked:border-current">
                          <input
                            type="radio"
                            name="plan"
                            checked={!personal()}
                            onChange={() => choose(false)}
                          />{" "}
                          <strong>Team · Pro</strong> · $
                          {data().monthlyCents / 100}/month
                          <span class="mt-1 block">
                            A new organization you own. Invite teammates and
                            work together.
                          </span>
                        </label>
                      </fieldset>
                    </Show>
                    <Show
                      when={!personal()}
                      fallback={
                        <Show when={!pending() && quote()}>
                          {(q) => (
                            <div class="mt-4 grid gap-3 text-sm">
                              <p>
                                Deposit ${(q().grossCents / 100).toFixed(2)} for
                                $
                                {(
                                  (q().grossCents - q().feeReserveCents) /
                                  100
                                ).toFixed(2)}{" "}
                                in usage credit. Applicable tax is calculated at
                                checkout.
                              </p>
                              <label>
                                <input
                                  type="checkbox"
                                  disabled={busy()}
                                  checked={refill()}
                                  onChange={(e) =>
                                    setRefill(e.currentTarget.checked)
                                  }
                                />{" "}
                                Save my card and automatically{" "}
                                <Show
                                  when={refillTerms().feeCents > 0}
                                  fallback={
                                    <>
                                      refill ${refillTerms().amountCents / 100}{" "}
                                      plus applicable tax
                                    </>
                                  }
                                >
                                  charge $
                                  {(
                                    (refillTerms().amountCents +
                                      refillTerms().feeCents) /
                                    100
                                  ).toFixed(2)}{" "}
                                  (${refillTerms().amountCents / 100} of credits
                                  plus a $
                                  {(refillTerms().feeCents / 100).toFixed(2)}{" "}
                                  processing fee) plus applicable tax
                                </Show>{" "}
                                when my balance falls below $
                                {refillTerms().thresholdCents / 100} until I
                                turn this off in Billing.
                              </label>
                              <Show when={refill()}>
                                <label>
                                  Monthly refill limit (USD)
                                  <input
                                    type="text"
                                    inputmode="decimal"
                                    class="mt-1 w-full rounded-lg border p-2"
                                    disabled={busy()}
                                    value={limit()}
                                    onInput={(e) =>
                                      setLimit(e.currentTarget.value)
                                    }
                                  />
                                </label>
                                <p>
                                  Includes fees and tax on refills. Excludes
                                  today’s deposit and manual purchases. Enter $
                                  {(minimum() / 100).toFixed(2)} to $10,000.
                                </p>
                              </Show>
                            </div>
                          )}
                        </Show>
                      }
                    >
                      <Show when={!data().flexAvailable}>
                        <p class="mt-6 font-semibold">
                          Ditto Pro ·{" "}
                          {new Intl.NumberFormat("en-US", {
                            style: "currency",
                            currency: "USD",
                          }).format(data().monthlyCents / 100)}
                          /month
                        </p>
                      </Show>
                      <p class="mt-2 text-sm text-muted-foreground">
                        An active Pro plan with room for a new organization is
                        required. Existing eligible subscribers can start
                        immediately. New subscriptions renew monthly until
                        canceled.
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
                    </Show>
                    <Button
                      class="store-button mt-5 w-full"
                      disabled={
                        busy() ||
                        isLoading() ||
                        (personal()
                          ? Boolean(
                              !pending() && quote() && refill() && !valid()
                            )
                          : Boolean(user()?.uid && !name().trim()))
                      }
                      onClick={() => {
                        clearTimeout(timer)
                        void submit(pending(), 5)
                      }}
                    >
                      {busy()
                        ? "Checking…"
                        : pending()
                          ? personal()
                            ? "Check payment"
                            : "Check subscription"
                          : user()?.uid
                            ? personal()
                              ? quote()
                                ? "Continue to Stripe"
                                : "Start personal setup"
                              : "Start setup"
                            : "Sign in or create account"}
                      <ArrowRight size={16} />
                    </Button>
                    <Show when={pending() && !busy()}>
                      <button
                        class="mt-3 text-sm underline"
                        onClick={() => {
                          reset()
                          sessionStorage.removeItem(
                            personal() ? personalKey() : storageKey()
                          )
                          choose(personal())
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
          </div>
        )}
      </Show>
    </main>
  )
}
