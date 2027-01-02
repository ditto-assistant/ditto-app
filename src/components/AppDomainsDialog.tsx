import { removesListItem } from "@/lib/doubleClick"
import { useQuery, useQueryClient } from "@tanstack/solid-query"
import {
  Check,
  Cloud,
  Copy,
  ExternalLink,
  Globe,
  RefreshCw,
  Sparkles,
  Trash2,
} from "lucide-solid"
import { createEffect, createSignal, For, Show, untrack } from "solid-js"
import {
  addAppDomain,
  type AppDomain,
  type AppDomainAllowance,
  type AppDomainDNSSetup,
  type AppDomainRecord,
  appDomainsQueryKey,
  type AppDomainTarget,
  appDomainTargetKey,
  applyCloudflareDomainDNS,
  checkAppDomain,
  listAppDomains,
  parseDomainInput,
  removeAppDomain,
  suggestPlatformLabel,
} from "@/api/appDomains"
import { ViewPlansButton } from "@/components/billing/ViewPlansButton"
import { Badge } from "@/components/ui/badge"
import { Button } from "@/components/ui/button"
import {
  createDialogFailure,
  DialogFailure,
} from "@/components/ui/DialogFailure"
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog"
import { Input } from "@/components/ui/input"
import { msg, T, useT, Var } from "@/i18n"
import { createCopyFeedback } from "@/lib/createCopyFeedback"
import { queryData } from "@/lib/queryData"

interface AppDomainsDialogProps {
  open: boolean
  onClose: () => void
  /** null while closed; captured when the dialog was opened. */
  target: AppDomainTarget | null
  projectName: string
  /** Closes a window that hosts this dialog and would cover Settings. */
  onViewPlans?: () => void
}

type AddMode = "platform" | "custom"

const formatMonthlyUSD = (cents: number) => `$${(cents / 100).toFixed(2)}`

function isCustomPlanLocked(a?: AppDomainAllowance): boolean {
  if (!a) return false
  if (a.customDomainsAllowed !== undefined) {
    return !a.customDomainsAllowed
  }
  return a.customIncluded === 0 && !a.canPayExtra
}

function hasStaticPlatformPair(a?: AppDomainAllowance): boolean {
  return (
    a !== undefined &&
    a.staticPlatformUsed !== undefined &&
    a.staticPlatformLimit !== undefined
  )
}

function hasDynamicPlatformPair(a?: AppDomainAllowance): boolean {
  return (
    a !== undefined &&
    a.dynamicPlatformUsed !== undefined &&
    a.dynamicPlatformLimit !== undefined
  )
}

/**
 * Publish a Ditto Code app on <name>.heyditto.app or a domain the person
 * owns (DITTO-3548). Only rendered behind the app_custom_domains flag.
 */
export default function AppDomainsDialog(props: AppDomainsDialogProps) {
  const t = useT()
  const queryClient = useQueryClient()
  const [mode, setMode] = createSignal<AddMode>("platform")
  const [userPickedMode, setUserPickedMode] = createSignal(false)
  const [platformInput, setPlatformInput] = createSignal("")
  const [customInput, setCustomInput] = createSignal("")
  const [busy, setBusy] = createSignal<string | null>(null)
  const [cfFormOpenFor, setCfFormOpenFor] = createSignal<string | null>(null)
  const [cfToken, setCfToken] = createSignal("")
  const [pendingConnectDomainId, setPendingConnectDomainId] = createSignal<
    string | null
  >(null)
  const [pendingFocusCheck, setPendingFocusCheck] = createSignal(false)

  const resetOnClose = () => {
    setUserPickedMode(false)
    setPendingFocusCheck(false)
    setPendingConnectDomainId(null)
    setPlatformInput("")
    setCustomInput("")
    setCfFormOpenFor(null)
    setCfToken("")
  }

  const close = () => {
    // A draft typed for one app must not be submitted to the next app this
    // dialog opens for.
    resetOnClose()
    props.onClose()
  }

  createEffect(
    () => ({
      open: props.open,
      domainId: pendingConnectDomainId(),
    }),
    ({ open, domainId }) => {
      if (!open || !domainId) return
      const onFocus = () => {
        if (busy() !== null) {
          setPendingFocusCheck(true)
          return
        }
        setPendingFocusCheck(false)
        setPendingConnectDomainId(null)
        checkById(domainId)
      }
      window.addEventListener("focus", onFocus)
      return () => window.removeEventListener("focus", onFocus)
    }
  )

  createEffect(
    () => ({
      open: props.open,
      domainId: pendingConnectDomainId(),
      queued: pendingFocusCheck(),
      currentBusy: busy(),
    }),
    ({ open, domainId, queued, currentBusy }) => {
      if (!open || !domainId || !queued || currentBusy !== null) return
      setPendingFocusCheck(false)
      setPendingConnectDomainId(null)
      untrack(() => checkById(domainId))
    }
  )

  const domainsQuery = useQuery(() => {
    const target = props.target
    return {
      queryKey: target
        ? appDomainsQueryKey(target)
        : (["app-domains", "closed"] as const),
      queryFn: () => listAppDomains(target as AppDomainTarget),
      enabled: props.open && target !== null,
      staleTime: 10_000,
    }
  })
  const data = () => queryData(domainsQuery)
  const domains = () => data()?.domains ?? []
  const platformDomain = () => data()?.platformDomain ?? "heyditto.app"
  const allowance = (): AppDomainAllowance | undefined => data()?.allowance

  // Default to the free heyditto.app tab when this app doesn't have one yet,
  // or to Custom domain when a free address is already claimed and custom
  // domains are available on the account's plan (only once per open/target so
  // switching tabs manually is never overwritten).
  let initializedFor = ""
  createEffect(
    () => {
      const target = props.target
      const loaded = data()
      const customLocked = isCustomPlanLocked(loaded?.allowance)
      return {
        open: props.open,
        key: target ? appDomainTargetKey(target) : "",
        ready: loaded !== undefined,
        hasPlatform:
          loaded?.domains.some((d) => d.kind === "platform") ?? false,
        customLocked,
        picked: userPickedMode(),
      }
    },
    ({ open, key, ready, hasPlatform, customLocked, picked }) => {
      if (!open) {
        initializedFor = ""
        resetOnClose()
        return
      }
      if (!key || !ready || initializedFor === key) return
      initializedFor = key
      if (!picked) {
        setMode(hasPlatform && !customLocked ? "custom" : "platform")
      }
    }
  )

  const result = createDialogFailure(
    () => props.open && props.target && appDomainTargetKey(props.target)
  )

  const refresh = () => {
    const target = props.target
    if (target) {
      void queryClient.invalidateQueries({
        queryKey: appDomainsQueryKey(target),
      })
    }
  }

  const run = async (
    key: string,
    operation: string,
    work: (done: (title: string) => void) => Promise<unknown>
  ) => {
    if (busy()) return
    setBusy(key)
    const report = result.begin()
    try {
      await work(report.done)
      refresh()
    } catch (err) {
      report(err, { operation, where: "App domains" })
    } finally {
      setBusy(null)
    }
  }

  const parsedPlatform = () => {
    const parsed = parseDomainInput(platformInput(), platformDomain())
    return parsed && "subdomain" in parsed ? parsed.subdomain : null
  }

  const parsedCustom = () => {
    const parsed = parseDomainInput(customInput(), platformDomain())
    return parsed && "hostname" in parsed ? parsed.hostname : null
  }

  const suggestedSlug = () => {
    const slug = suggestPlatformLabel(props.projectName)
    if (!slug) return ""
    const full = `${slug}.${platformDomain()}`
    if (domains().some((d) => d.hostname === full)) return ""
    return slug
  }

  const isStaticTarget = () => props.target?.kind === "artifact"

  const effectivePlatformUsed = () => {
    const a = allowance()
    if (!a) return 0
    if (isStaticTarget() && hasStaticPlatformPair(a)) {
      return a.staticPlatformUsed!
    }
    if (!isStaticTarget() && hasDynamicPlatformPair(a)) {
      return a.dynamicPlatformUsed!
    }
    return a.platformUsed
  }

  const effectivePlatformLimit = () => {
    const a = allowance()
    if (!a) return 0
    if (isStaticTarget() && hasStaticPlatformPair(a)) {
      return a.staticPlatformLimit!
    }
    if (!isStaticTarget() && hasDynamicPlatformPair(a)) {
      return a.dynamicPlatformLimit!
    }
    return a.platformLimit
  }

  const platformAtLimit = () => {
    const a = allowance()
    return (
      a !== undefined && effectivePlatformUsed() >= effectivePlatformLimit()
    )
  }

  const customRequiresPaidPlan = () => isCustomPlanLocked(allowance())

  const customAtHardLimit = () => {
    const a = allowance()
    return a !== undefined && a.customUsed >= a.customHardLimit
  }

  const customNeedsExtraCharge = () => {
    const a = allowance()
    return (
      a !== undefined &&
      !customRequiresPaidPlan() &&
      a.customUsed >= a.customIncluded
    )
  }

  const extraPriceLabel = () =>
    formatMonthlyUSD(allowance()?.extraCustomMonthlyCents ?? 50)

  const claimPlatform = (event: SubmitEvent) => {
    event.preventDefault()
    const target = props.target
    const subdomain = parsedPlatform()
    if (!target || !subdomain || platformAtLimit()) return
    void run(
      "add-platform",
      t(msg("Couldn't claim the address")),
      async (done) => {
        const added = await addAppDomain(target, { subdomain })
        setPlatformInput("")
        done(
          added.status === "active"
            ? t(msg("{{host}} is live"), { host: added.hostname })
            : t(msg("Claimed {{host}}. It will be live shortly."), {
                host: added.hostname,
              })
        )
      }
    )
  }

  const addCustom = (event: SubmitEvent) => {
    event.preventDefault()
    const target = props.target
    const hostname = parsedCustom()
    if (
      !target ||
      !hostname ||
      customRequiresPaidPlan() ||
      customAtHardLimit()
    ) {
      return
    }
    const acceptExtraCharge = customNeedsExtraCharge()
    void run("add-custom", t(msg("Couldn't add the domain")), async (done) => {
      const added = await addAppDomain(target, {
        hostname,
        acceptExtraCharge,
      })
      setCustomInput("")
      done(
        added.dnsSetup?.provider === "cloudflare"
          ? t(
              msg(
                "Added {{host}}. Cloudflare was detected — verify in one click below."
              ),
              { host: added.hostname }
            )
          : t(msg("Added {{host}}. Set the DNS records below, then check."), {
              host: added.hostname,
            })
      )
    })
  }

  const checkById = (domainId: string) => {
    const target = props.target
    if (!target) return
    void run(
      `check:${domainId}`,
      t(msg("Couldn't check the domain")),
      async (done) => {
        const updated = await checkAppDomain(target, domainId)
        if (updated.status === "active") {
          done(t(msg("{{host}} is live"), { host: updated.hostname }))
        }
      }
    )
  }

  const check = (domain: AppDomain) => checkById(domain.id)

  const openDomainConnect = (domain: AppDomain, url: string) => {
    window.open(url, "_blank", "noopener,noreferrer")
    // Auto-check as soon as the user switches back from authorizing in their
    // DNS provider tab so verification feels instant.
    setPendingFocusCheck(false)
    setPendingConnectDomainId(domain.id)
  }

  const submitCloudflareToken = (event: SubmitEvent, domain: AppDomain) => {
    event.preventDefault()
    const target = props.target
    const token = cfToken().trim()
    if (!target || !token) return
    void run(
      `cf:${domain.id}`,
      t(msg("Couldn't configure DNS in Cloudflare")),
      async (done) => {
        try {
          const applied = await applyCloudflareDomainDNS(
            target,
            domain.id,
            token
          )
          setCfFormOpenFor(null)
          if (applied.domain.status === "active") {
            done(t(msg("{{host}} is live"), { host: applied.domain.hostname }))
          } else if (applied.domain.status === "provisioning") {
            done(
              t(
                msg(
                  "Cloudflare DNS records added and verified — issuing HTTPS certificate."
                )
              )
            )
          } else if (applied.appliedRecords === 0) {
            done(
              t(
                msg(
                  "Cloudflare DNS records are already in place. Click Check again in a moment once DNS propagates."
                )
              )
            )
          } else {
            done(
              t(
                msg(
                  "Cloudflare DNS records added. Click Check again in a moment once DNS propagates."
                )
              )
            )
          }
        } finally {
          setCfToken("")
        }
      }
    )
  }

  const remove = (domain: AppDomain) => {
    const target = props.target
    if (!target) return
    void run(
      `remove:${domain.id}`,
      t(msg("Couldn't remove the domain")),
      async () => {
        await removeAppDomain(target, domain.id)
        if (pendingConnectDomainId() === domain.id) {
          setPendingFocusCheck(false)
          setPendingConnectDomainId(null)
        }
        if (cfFormOpenFor() === domain.id) {
          setCfFormOpenFor(null)
          setCfToken("")
        }
      }
    )
  }

  return (
    <Dialog
      open={props.open}
      onOpenChange={(open) => {
        if (!open) close()
      }}
    >
      <DialogContent class="max-w-lg max-h-[90vh] overflow-y-auto">
        <DialogHeader class="text-left">
          <DialogTitle>
            <T>Custom domains</T>
          </DialogTitle>
          <DialogDescription>
            <T>
              Claim a free <Var>{platformDomain()}</Var> address for{" "}
              <Var>{props.projectName}</Var>, or connect a domain you own.
            </T>
          </DialogDescription>
          <p class="text-sm text-muted-foreground">
            <T>
              Ditto doesn't show visitors your name or handle here. They see
              only what you put on the page.
            </T>
          </p>
        </DialogHeader>

        <div
          role="group"
          aria-label={t(msg("Domain type"))}
          class="grid grid-cols-2 gap-1 rounded-lg border border-border bg-muted/40 p-1"
        >
          <button
            type="button"
            aria-pressed={mode() === "platform" ? "true" : "false"}
            class={`rounded-md px-3 py-1.5 text-xs font-medium transition-colors ${
              mode() === "platform"
                ? "bg-background text-foreground shadow-xs"
                : "text-muted-foreground hover:text-foreground"
            }`}
            onClick={() => {
              setUserPickedMode(true)
              setMode("platform")
            }}
          >
            <T>
              Free <Var>{platformDomain()}</Var>
            </T>
          </button>
          <button
            type="button"
            aria-pressed={mode() === "custom" ? "true" : "false"}
            class={`rounded-md px-3 py-1.5 text-xs font-medium transition-colors ${
              mode() === "custom"
                ? "bg-background text-foreground shadow-xs"
                : "text-muted-foreground hover:text-foreground"
            }`}
            onClick={() => {
              setUserPickedMode(true)
              setMode("custom")
            }}
          >
            <T>Custom domain</T>
          </button>
        </div>

        <Show
          when={mode() === "platform"}
          fallback={
            <form class="space-y-2" onSubmit={addCustom}>
              <label
                class="block text-sm font-medium"
                for="app-custom-domain-input"
              >
                <T>Your domain</T>
              </label>
              <div class="flex gap-2">
                <Input
                  id="app-custom-domain-input"
                  class="min-w-0 flex-1"
                  value={customInput()}
                  onInput={(event) => setCustomInput(event.currentTarget.value)}
                  placeholder={t(msg("app.example.com or example.com"))}
                  autocomplete="off"
                  spellcheck={false}
                  disabled={customRequiresPaidPlan() || customAtHardLimit()}
                  aria-describedby="app-custom-domain-hint"
                />
                <Button
                  type="submit"
                  disabled={
                    !parsedCustom() ||
                    busy() !== null ||
                    customRequiresPaidPlan() ||
                    customAtHardLimit() ||
                    (customNeedsExtraCharge() &&
                      allowance()?.canPayExtra === false)
                  }
                  class="min-h-11 shrink-0 md:min-h-9"
                >
                  <Show when={customNeedsExtraCharge()} fallback={<T>Add</T>}>
                    <T>
                      Add (<Var>{extraPriceLabel()}</Var>/mo)
                    </T>
                  </Show>
                </Button>
              </div>
              <div
                id="app-custom-domain-hint"
                class="space-y-1 text-xs text-muted-foreground"
              >
                <Show when={parsedCustom()}>
                  {(host) => <p class="font-mono">https://{host()}</p>}
                </Show>
                <Show when={allowance()}>
                  {(al) => (
                    <Show
                      when={customRequiresPaidPlan()}
                      fallback={
                        <Show
                          when={customAtHardLimit()}
                          fallback={
                            <Show
                              when={customNeedsExtraCharge()}
                              fallback={
                                <p>
                                  <T>
                                    <Var>{al().customUsed}</Var> of{" "}
                                    <Var>{al().customIncluded}</Var> included
                                    custom domains used on{" "}
                                    <Var>{al().planName}</Var>. Extra custom
                                    domains are <Var>{extraPriceLabel()}</Var>
                                    /month from Ditto credits.
                                  </T>
                                </p>
                              }
                            >
                              <p class="rounded-md border border-border bg-muted/40 p-2 text-foreground">
                                <T>
                                  All <Var>{al().customIncluded}</Var> included
                                  custom domains on <Var>{al().planName}</Var>{" "}
                                  are used. Adding another costs{" "}
                                  <Var>{extraPriceLabel()}</Var>/month from your
                                  Ditto credits.
                                </T>
                              </p>
                            </Show>
                          }
                        >
                          <p>
                            <T>
                              Account limit of <Var>{al().customHardLimit}</Var>{" "}
                              custom domains reached. Remove an unused domain
                              first.
                            </T>
                          </p>
                        </Show>
                      }
                    >
                      <div class="space-y-2 rounded-md border border-border bg-muted/40 p-2 text-foreground">
                        <p>
                          <T>
                            Custom domains require a paid Ditto plan. Upgrade
                            your plan or use a free{" "}
                            <Var>{platformDomain()}</Var> address.
                          </T>
                        </p>
                        <ViewPlansButton
                          leave={(open) => {
                            close()
                            props.onViewPlans?.()
                            open()
                          }}
                        />
                      </div>
                    </Show>
                  )}
                </Show>
              </div>
            </form>
          }
        >
          <form class="space-y-2" onSubmit={claimPlatform}>
            <label
              class="block text-sm font-medium"
              for="app-platform-domain-input"
            >
              <T>Pick a free address</T>
            </label>
            <div class="flex gap-2">
              <div class="flex min-w-0 flex-1 items-center rounded-md border border-input bg-background focus-within:ring-2 focus-within:ring-ring">
                <input
                  id="app-platform-domain-input"
                  type="text"
                  class="min-w-0 flex-1 bg-transparent px-3 py-2 text-sm outline-none placeholder:text-muted-foreground disabled:opacity-50"
                  value={platformInput()}
                  onInput={(event) =>
                    setPlatformInput(event.currentTarget.value)
                  }
                  placeholder={suggestedSlug() || t(msg("my-app"))}
                  autocomplete="off"
                  spellcheck={false}
                  disabled={platformAtLimit()}
                  aria-describedby="app-platform-domain-hint"
                />
                <span class="shrink-0 select-none border-l border-border bg-muted/40 px-2.5 py-2 font-mono text-xs text-muted-foreground">
                  .{platformDomain()}
                </span>
              </div>
              <Button
                type="submit"
                disabled={
                  !parsedPlatform() || busy() !== null || platformAtLimit()
                }
                class="min-h-11 shrink-0 md:min-h-9"
              >
                <T>Claim</T>
              </Button>
            </div>
            <Show
              when={
                suggestedSlug() && !platformInput().trim() && !platformAtLimit()
              }
            >
              <div class="flex items-center gap-2">
                <button
                  type="button"
                  class="inline-flex items-center gap-1.5 rounded-full border border-border bg-muted/40 px-2.5 py-1 text-xs text-foreground transition-colors hover:bg-muted"
                  onClick={() => setPlatformInput(suggestedSlug())}
                >
                  <Sparkles class="h-3 w-3 text-muted-foreground" />
                  <T>
                    Use{" "}
                    <Var>
                      {suggestedSlug()}.{platformDomain()}
                    </Var>
                  </T>
                </button>
              </div>
            </Show>
            <div
              id="app-platform-domain-hint"
              class="space-y-1 text-xs text-muted-foreground"
            >
              <Show when={parsedPlatform()}>
                {(slug) => (
                  <p class="font-mono">
                    https://{slug()}.{platformDomain()}
                  </p>
                )}
              </Show>
              <Show
                when={allowance()}
                fallback={
                  <p>
                    <T>Free with HTTPS — live immediately, no DNS setup.</T>
                  </p>
                }
              >
                {(al) => (
                  <Show
                    when={platformAtLimit()}
                    fallback={
                      <p>
                        <Show
                          when={isStaticTarget() && hasStaticPlatformPair(al())}
                          fallback={
                            <Show
                              when={
                                !isStaticTarget() &&
                                hasDynamicPlatformPair(al())
                              }
                              fallback={
                                <T>
                                  Free with HTTPS, live immediately.{" "}
                                  <Var>{effectivePlatformUsed()}</Var> of{" "}
                                  <Var>{effectivePlatformLimit()}</Var> free
                                  addresses used on <Var>{al().planName}</Var>.
                                </T>
                              }
                            >
                              <T>
                                Free with HTTPS, live immediately.{" "}
                                <Var>{effectivePlatformUsed()}</Var> of{" "}
                                <Var>{effectivePlatformLimit()}</Var> free app
                                addresses used on <Var>{al().planName}</Var>.
                              </T>
                            </Show>
                          }
                        >
                          <T>
                            Free with HTTPS, live immediately.{" "}
                            <Var>{effectivePlatformUsed()}</Var> of{" "}
                            <Var>{effectivePlatformLimit()}</Var> free static
                            addresses used on <Var>{al().planName}</Var>.
                          </T>
                        </Show>
                      </p>
                    }
                  >
                    <p>
                      <T>
                        You've used all <Var>{effectivePlatformLimit()}</Var>{" "}
                        free <Var>{platformDomain()}</Var> addresses for this
                        type on <Var>{al().planName}</Var>. Remove one or
                        upgrade your plan.
                      </T>
                    </p>
                  </Show>
                )}
              </Show>
            </div>
          </form>
        </Show>

        <DialogFailure failure={result.current()} />

        <Show
          when={!domainsQuery.isError}
          fallback={
            <p role="status" class="text-sm text-muted-foreground">
              <T>Domains could not be loaded. Close and try again.</T>
            </p>
          }
        >
          <Show when={data() && !data()?.edgeConfigured}>
            <p class="rounded-md border border-border bg-muted/40 p-3 text-xs text-muted-foreground">
              <T>
                <Var>{platformDomain()}</Var> addresses work now. Domains you
                own can be verified, but cannot go live until secure connections
                for custom domains are switched on.
              </T>
            </p>
          </Show>
          <ul class="space-y-3" aria-label={t(msg("Domains"))}>
            <For each={domains()} keyed={(domain) => domain.id}>
              {(domain) => (
                <li class="space-y-3 rounded-lg border border-border p-3">
                  <div class="flex items-start gap-2">
                    <Globe class="mt-0.5 h-4 w-4 shrink-0 text-muted-foreground" />
                    <div class="min-w-0 flex-1">
                      <Show
                        when={domain().status === "active"}
                        fallback={
                          <span class="select-text break-all text-sm font-medium">
                            {domain().hostname}
                          </span>
                        }
                      >
                        <a
                          href={domain().url}
                          target="_blank"
                          rel="noopener noreferrer"
                          class="inline-flex max-w-full items-center gap-1 break-all text-sm font-medium hover:underline"
                        >
                          {domain().hostname}
                          <ExternalLink class="h-3 w-3 shrink-0" />
                        </a>
                      </Show>
                      <div class="mt-1 flex flex-wrap items-center gap-1.5">
                        <StatusBadge status={domain().status} />
                        <Show when={domain().isPaidExtra}>
                          <Badge variant="outline">
                            <Show
                              when={allowance()}
                              fallback={<T>Extra domain</T>}
                            >
                              <T>
                                <Var>{extraPriceLabel()}</Var>/mo
                              </T>
                            </Show>
                          </Badge>
                        </Show>
                      </div>
                    </div>
                    <Show
                      when={
                        domain().kind === "custom" &&
                        domain().status !== "active"
                      }
                    >
                      <Button
                        size="sm"
                        variant="outline"
                        class="min-h-11 md:min-h-8"
                        disabled={busy() !== null}
                        onClick={() => check(domain())}
                      >
                        <RefreshCw
                          class={`h-3.5 w-3.5 ${busy() === `check:${domain().id}` ? "animate-spin" : ""}`}
                        />
                        <T>Check</T>
                      </Button>
                    </Show>
                    <Button
                      ref={removesListItem}
                      size="sm"
                      variant="ghost"
                      class="min-h-11 min-w-11 md:min-h-8 md:min-w-8"
                      disabled={busy() !== null}
                      aria-label={t(msg("Remove {{host}}"), {
                        host: domain().hostname,
                      })}
                      onClick={() => remove(domain())}
                    >
                      <Trash2 class="h-4 w-4" />
                    </Button>
                  </div>

                  <Show when={domain().billingUnpaidSince}>
                    <p role="status" class="text-xs text-muted-foreground">
                      <T>
                        Credit renewal is overdue for this extra custom domain.
                        Add Ditto credits to keep billing current.
                      </T>
                    </p>
                  </Show>

                  <Show when={domain().lastError}>
                    {(problem) => (
                      <p role="status" class="text-xs text-muted-foreground">
                        {problem()}
                      </p>
                    )}
                  </Show>

                  <Show
                    when={
                      domain().kind === "custom" && domain().status !== "active"
                    }
                  >
                    <div class="space-y-2.5">
                      <Show when={domain().dnsSetup}>
                        {(setup) => (
                          <DNSSetupCard
                            domain={domain()}
                            setup={setup()}
                            busy={busy()}
                            cfFormOpen={cfFormOpenFor() === domain().id}
                            cfToken={cfToken()}
                            onToggleCFForm={() => {
                              setCfToken("")
                              setCfFormOpenFor((cur) =>
                                cur === domain().id ? null : domain().id
                              )
                            }}
                            onCFTokenInput={setCfToken}
                            onOpenDomainConnect={(url) =>
                              openDomainConnect(domain(), url)
                            }
                            onSubmitCFToken={(event) =>
                              submitCloudflareToken(event, domain())
                            }
                          />
                        )}
                      </Show>

                      <div class="space-y-2">
                        <p class="text-xs font-medium">
                          <Show
                            when={domain().dnsSetup}
                            fallback={
                              <T>Add these records at your DNS provider</T>
                            }
                          >
                            <T>Or add these records manually</T>
                          </Show>
                        </p>
                        <For
                          each={domain().records}
                          keyed={(record) => `${record.type}:${record.name}`}
                        >
                          {(record) => <RecordRow record={record()} />}
                        </For>
                        <p class="text-xs text-muted-foreground">
                          <T>
                            If your domain is on Cloudflare, set the CNAME to
                            DNS only (grey cloud) so the certificate can be
                            issued.
                          </T>
                        </p>
                      </div>
                    </div>
                  </Show>
                </li>
              )}
            </For>
          </ul>
          <Show when={data() && domains().length === 0}>
            <p class="text-sm text-muted-foreground">
              <T>No domains yet.</T>
            </p>
          </Show>
        </Show>
      </DialogContent>
    </Dialog>
  )
}

function DNSSetupCard(props: {
  domain: AppDomain
  setup: AppDomainDNSSetup
  busy: string | null
  cfFormOpen: boolean
  cfToken: string
  onToggleCFForm: () => void
  onCFTokenInput: (val: string) => void
  onOpenDomainConnect: (url: string) => void
  onSubmitCFToken: (event: SubmitEvent) => void
}) {
  const t = useT()
  return (
    <div class="space-y-2 rounded-md border border-border bg-muted/40 p-3">
      <div class="flex flex-wrap items-center justify-between gap-2">
        <div class="flex items-center gap-1.5 text-xs font-medium">
          <Cloud class="h-3.5 w-3.5 text-muted-foreground" />
          <T>
            <Var>{props.setup.providerName}</Var> detected
          </T>
        </div>

        <Show
          when={props.setup.domainConnectUrl}
          fallback={
            <Show when={props.setup.tokenCreateUrl}>
              <Button
                type="button"
                size="sm"
                variant={props.cfFormOpen ? "secondary" : "default"}
                class="min-h-9 md:min-h-8"
                disabled={props.busy !== null}
                onClick={() => props.onToggleCFForm()}
              >
                <Show
                  when={props.cfFormOpen}
                  fallback={
                    <T>
                      Verify in <Var>{props.setup.providerName}</Var>
                    </T>
                  }
                >
                  <T>Hide setup</T>
                </Show>
              </Button>
            </Show>
          }
        >
          {(dcUrl) => (
            <Button
              type="button"
              size="sm"
              class="min-h-9 md:min-h-8"
              disabled={props.busy !== null}
              onClick={() => props.onOpenDomainConnect(dcUrl())}
            >
              <T>
                One-click verify in <Var>{props.setup.providerName}</Var>
              </T>
              <ExternalLink class="h-3.5 w-3.5" />
            </Button>
          )}
        </Show>
      </div>

      <Show when={props.setup.domainConnectUrl}>
        <p class="text-xs text-muted-foreground">
          <T>
            Approve the DNS records in <Var>{props.setup.providerName}</Var> in
            one click. Ditto checks your domain automatically when you return.
          </T>
        </p>
      </Show>

      <Show
        when={
          !props.setup.domainConnectUrl &&
          props.setup.tokenCreateUrl &&
          props.cfFormOpen
        }
      >
        <form
          class="space-y-2 border-t border-border pt-2"
          onSubmit={(event) => props.onSubmitCFToken(event)}
        >
          <p class="text-xs text-muted-foreground">
            <T>
              Create a pre-scoped DNS token in Cloudflare, then paste it once so
              Ditto can add the DNS-only (grey cloud) CNAME and verification TXT
              record automatically.
            </T>
          </p>
          <div>
            <a
              href={props.setup.tokenCreateUrl}
              target="_blank"
              rel="noopener noreferrer"
              class="inline-flex items-center gap-1.5 rounded-md border border-border bg-background px-2.5 py-1.5 text-xs font-medium text-foreground transition-colors hover:bg-muted"
            >
              <T>1. Create DNS token in Cloudflare</T>
              <ExternalLink class="h-3 w-3" />
            </a>
          </div>
          <div class="flex gap-2">
            <Input
              type="password"
              class="min-w-0 flex-1"
              value={props.cfToken}
              onInput={(event) =>
                props.onCFTokenInput(event.currentTarget.value)
              }
              placeholder={t(msg("2. Paste Cloudflare API token"))}
              autocomplete="off"
              spellcheck={false}
              aria-label={t(msg("Cloudflare API token"))}
            />
            <Button
              type="submit"
              size="sm"
              class="min-h-10 shrink-0 md:min-h-9"
              disabled={!props.cfToken.trim() || props.busy !== null}
            >
              <Show
                when={props.busy === `cf:${props.domain.id}`}
                fallback={<T>Add records & verify</T>}
              >
                <T>Applying…</T>
              </Show>
            </Button>
          </div>
          <p class="text-[11px] text-muted-foreground">
            <T>Used once in memory and never saved.</T>
          </p>
        </form>
      </Show>
    </div>
  )
}

function StatusBadge(props: { status: AppDomain["status"] }) {
  return (
    <Show
      when={props.status === "active"}
      fallback={
        <Badge variant="secondary">
          <Show
            when={props.status === "provisioning"}
            fallback={<T>Waiting for DNS</T>}
          >
            <T>Issuing certificate</T>
          </Show>
        </Badge>
      }
    >
      <Badge variant="success">
        <T>Live</T>
      </Badge>
    </Show>
  )
}

function RecordRow(props: { record: AppDomainRecord }) {
  const t = useT()
  return (
    <div class="rounded-md bg-muted/40 p-2 text-xs">
      <div class="mb-1 flex items-center gap-2">
        <span class="rounded bg-background px-1.5 py-0.5 font-mono">
          {props.record.type}
        </span>
        <Show when={props.record.verified}>
          <span class="inline-flex items-center gap-1 text-[var(--status-positive)]">
            <Check class="h-3 w-3" />
            <T>Found</T>
          </span>
        </Show>
      </div>
      <dl class="grid grid-cols-[auto_1fr_auto] items-center gap-x-2 gap-y-1">
        <dt class="text-muted-foreground">
          <T>Name</T>
        </dt>
        <dd class="min-w-0 break-all font-mono">{props.record.name}</dd>
        <CopyButton label={t(msg("Copy name"))} value={props.record.name} />
        <dt class="text-muted-foreground">
          <T>Value</T>
        </dt>
        <dd class="min-w-0 break-all font-mono">{props.record.value}</dd>
        <CopyButton label={t(msg("Copy value"))} value={props.record.value} />
      </dl>
      <Show when={props.record.note}>
        {(note) => <p class="mt-1 text-muted-foreground">{note()}</p>}
      </Show>
    </div>
  )
}

function CopyButton(props: { label: string; value: string }) {
  const t = useT()
  const feedback = createCopyFeedback()
  return (
    <>
      <button
        type="button"
        class="flex h-8 w-8 items-center justify-center rounded-md text-muted-foreground hover:bg-muted hover:text-foreground focus-visible:outline-2"
        aria-label={props.label}
        title={props.label}
        onClick={() => void feedback.copy(props.value)}
      >
        <Show
          when={feedback.copied(props.value)}
          fallback={<Copy class="h-3.5 w-3.5" />}
        >
          <Check class="h-3.5 w-3.5 text-[var(--status-positive)]" />
        </Show>
        <span class="sr-only" role="status">
          {feedback.copied(props.value) ? t(msg("Copied")) : ""}
        </span>
      </button>
      <Show when={feedback.outcome(props.value) === "failed"}>
        <p role="alert" class="col-span-3 text-destructive">
          {t(msg("Couldn't copy. Select the text and copy it manually."))}
        </p>
      </Show>
    </>
  )
}
