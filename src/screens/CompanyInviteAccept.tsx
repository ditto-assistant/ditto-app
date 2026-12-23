import { useQuery, useQueryClient } from "@tanstack/solid-query"
import { useLocation, useNavigate, useParams } from "@solidjs/router"
import {
  ArrowRight,
  BookOpen,
  Bot,
  Building2,
  Check,
  CheckCircle,
  FileText,
  Headphones,
  KeyRound,
  Layers,
  Loader2,
  Lock,
  Shield,
  Sparkles,
  Users,
  XCircle,
} from "lucide-solid"
import {
  createEffect,
  createMemo,
  createSignal,
  For,
  Match,
  onCleanup,
  Show,
  Switch,
} from "solid-js"
import {
  type CompanyInviteShowcase,
  getCompanyInviteLinkInfo,
} from "@/api/companies"
import { ActingAccountChooser } from "@/components/ActingAccountChooser"
import { Button } from "@/components/ui/button"
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card"
import { useAuth } from "@/hooks/useAuth"
import { useCompanies, useRedeemCompanyInviteLink } from "@/hooks/useCompanies"
import { msg, T, useT, Var } from "@/i18n"
import {
  composeDocumentTitle,
  DEFAULT_DOCUMENT_TITLE,
} from "@/lib/documentTitle"
import { queryData } from "@/lib/queryData"
import { DittoHTTPError, getErrorMessage } from "@/types/errors"

function hasShowcaseContent(
  showcase?: CompanyInviteShowcase | null
): showcase is CompanyInviteShowcase {
  if (!showcase) return false
  return Boolean(
    showcase.headline?.trim() ||
    showcase.subtitle?.trim() ||
    showcase.summary?.trim() ||
    showcase.builtByName?.trim() ||
    showcase.ctaLabel?.trim() ||
    (showcase.highlights && showcase.highlights.length > 0) ||
    showcase.showOrgStats
  )
}

function HighlightIcon(props: { name?: string }) {
  return (
    <Switch fallback={<Check class="h-5 w-5 text-cyan-400" />}>
      <Match when={props.name === "shield"}>
        <Shield class="h-5 w-5 text-cyan-400" />
      </Match>
      <Match when={props.name === "headphones"}>
        <Headphones class="h-5 w-5 text-cyan-400" />
      </Match>
      <Match when={props.name === "sparkles"}>
        <Sparkles class="h-5 w-5 text-cyan-400" />
      </Match>
      <Match when={props.name === "lock"}>
        <Lock class="h-5 w-5 text-cyan-400" />
      </Match>
      <Match when={props.name === "users"}>
        <Users class="h-5 w-5 text-cyan-400" />
      </Match>
      <Match when={props.name === "book"}>
        <BookOpen class="h-5 w-5 text-cyan-400" />
      </Match>
    </Switch>
  )
}

// CompanyInviteAccept is the standalone landing page for a shareable company
// invite link (/companies/join/:token).
//
// Plain links redirect logged-out visitors straight to /login?redirect=... so
// existing sign-in copy ("Create an account to join {company}") works unchanged.
// Partner white-glove showcase links render their custom branded landing page
// publicly BEFORE sign-in, with a single CTA to sign in and claim the org.
export default function CompanyInviteAccept() {
  const t = useT()
  const params = useParams()
  const location = useLocation()
  const navigate = useNavigate()
  const { user, isLoading: authLoading } = useAuth()
  const queryClient = useQueryClient()
  const token = () => params.token ?? ""
  const [accountChangePending, setAccountChangePending] = createSignal(false)

  const isSignedIn = createMemo(() => Boolean(user()?.uid))

  // Public lookup of the company name + optional showcase copy & safe stats.
  // A token the backend doesn't know answers 404; that resolves to `null`
  // (the link is not valid). Any other failure throws, so the page can offer
  // a retry instead of an invite it couldn't check.
  const info = useQuery(() => ({
    queryKey: ["company-invite-info", token()],
    queryFn: async () => {
      const r = await getCompanyInviteLinkInfo(token())
      if (r.err) {
        if (r.err instanceof DittoHTTPError && r.err.status === 404) {
          return null
        }
        throw r.err
      }
      return r.ok ?? null
    },
    enabled: !!token(),
    retry: false,
  }))
  const inviteInfo = () => queryData(info)
  // The lookup answered, but there is no invite behind this token.
  const linkNotFound = createMemo(
    () => !token() || (info.isSuccess && inviteInfo() == null)
  )
  // The latest lookup failed (network, server), so validity is unknown. A
  // failed refetch counts too: an earlier answer is no longer trusted.
  const lookupFailed = createMemo(() => info.isError)
  const showcase = createMemo(() => {
    const sc = inviteInfo()?.showcase
    return hasShowcaseContent(sc) ? sc : null
  })
  const isOwnerHandoff = createMemo(() => Boolean(inviteInfo()?.isOwnerHandoff))
  const companyLabel = createMemo(() => {
    const i = inviteInfo()
    if (!i) return t(msg("this company"))
    return (
      i.companyName ||
      (i.companySlug ? `@${i.companySlug}` : t(msg("this company")))
    )
  })

  // Plain (non-showcase) links keep the existing behavior: logged-out visitors
  // go straight to /login?redirect=/companies/join/:token. A link with no
  // invite behind it, or one that couldn't be checked, says so here instead:
  // signing in wouldn't change the answer.
  createEffect(
    () => ({
      authLoading: authLoading(),
      signedIn: isSignedIn(),
      infoPending: info.isPending,
      hasShowcase: Boolean(showcase()),
      unusable: linkNotFound() || lookupFailed(),
      dest: `${location.pathname}${location.search}${location.hash}`,
    }),
    (state) => {
      if (
        state.authLoading ||
        state.signedIn ||
        state.infoPending ||
        state.hasShowcase ||
        state.unusable
      ) {
        return
      }
      navigate(`/login?redirect=${encodeURIComponent(state.dest)}`, {
        replace: true,
      })
    }
  )

  // Signed-in membership check (only relevant when authenticated).
  const companies = useCompanies()
  const existingMembership = createMemo(() => {
    if (!isSignedIn()) return undefined
    const slug = inviteInfo()?.companySlug?.toLowerCase()
    if (!slug || companies.isPending) return undefined
    return (queryData(companies)?.companies ?? []).find(
      (c) => c.slug.toLowerCase() === slug
    )
  })
  const isOwner = createMemo(() => existingMembership()?.role === "owner")
  const canUpgradeToOwner = createMemo(
    () =>
      isOwnerHandoff() &&
      Boolean(existingMembership()) &&
      !isOwner() &&
      inviteInfo()?.valid !== false
  )
  const openCompany = () => {
    const slug = existingMembership()?.slug || inviteInfo()?.companySlug
    navigate(slug ? `/?graph=${encodeURIComponent(slug)}` : "/")
  }

  const signInToClaim = () => {
    const dest = `${location.pathname}${location.search}${location.hash}`
    navigate(`/login?redirect=${encodeURIComponent(dest)}`)
  }

  const redeem = useRedeemCompanyInviteLink()

  const join = async () => {
    if (
      !user()?.uid ||
      info.isPending ||
      linkNotFound() ||
      lookupFailed() ||
      companies.isPending ||
      accountChangePending()
    ) {
      return
    }
    const inviteToken = token()
    try {
      const res = await redeem.mutate(inviteToken)
      const slug = res?.companySlug || inviteInfo()?.companySlug
      queryClient.invalidateQueries({ queryKey: ["companies"] })
      navigate(slug ? `/?graph=${encodeURIComponent(slug)}` : "/")
    } catch {
      // Error surfaced via redeem.error below; nothing else to do here.
    }
  }

  const statItems = createMemo(() => {
    const stats = inviteInfo()?.stats
    if (!stats || inviteInfo()?.valid === false) return []
    const items: Array<{ label: string; value: number; icon: string }> = []
    if (stats.spaceCount > 0) {
      items.push({
        label:
          stats.spaceCount === 1
            ? t(msg("Private Space"))
            : t(msg("Private Spaces")),
        value: stats.spaceCount,
        icon: "spaces",
      })
    }
    if (stats.audioLessonCount > 0) {
      items.push({
        label:
          stats.audioLessonCount === 1
            ? t(msg("Protected Audio Lesson"))
            : t(msg("Protected Audio Lessons")),
        value: stats.audioLessonCount,
        icon: "audio",
      })
    }
    if (stats.documentCount > 0) {
      items.push({
        label:
          stats.documentCount === 1
            ? t(msg("Resource & Guide"))
            : t(msg("Resources & Guides")),
        value: stats.documentCount,
        icon: "docs",
      })
    }
    if (stats.agentCount > 0) {
      items.push({
        label:
          stats.agentCount === 1
            ? t(msg("AI Course Coach"))
            : t(msg("AI Agents")),
        value: stats.agentCount,
        icon: "agents",
      })
    }
    return items
  })

  const primaryCtaText = createMemo(() => {
    const custom = showcase()?.ctaLabel?.trim()
    if (custom) return custom
    if (isOwnerHandoff()) {
      return isSignedIn()
        ? `Claim & Open ${companyLabel()}`
        : `Sign In to Claim ${companyLabel()}`
    }
    return isSignedIn()
      ? `Join ${companyLabel()}`
      : `Sign In to Join ${companyLabel()}`
  })

  // This page renders outside the shell, so it names the tab itself
  // (WCAG 2.4.2), as NotFound does.
  const documentTitle = createMemo(() => {
    if (linkNotFound()) {
      return composeDocumentTitle([t(msg("Invite link not valid"))])
    }
    if (!inviteInfo()) {
      return composeDocumentTitle([t(msg("Company invite"))])
    }
    return composeDocumentTitle([
      isOwnerHandoff()
        ? t(msg("Claim {{company}}"), { company: companyLabel() })
        : t(msg("Join {{company}}"), { company: companyLabel() }),
    ])
  })
  createEffect(documentTitle, (title) => {
    if (document.title !== title) document.title = title
  })
  onCleanup(() => {
    document.title = DEFAULT_DOCUMENT_TITLE
  })

  return (
    <Switch>
      <Match when={showcase()}>
        {(sc) => (
          <div class="flex min-h-screen flex-col items-center justify-center bg-gradient-to-b from-background via-background to-muted/30 px-4 py-10">
            <div class="w-full max-w-3xl space-y-6">
              <Card class="overflow-hidden border-border/70 shadow-xl">
                <div class="border-b border-border/60 bg-gradient-to-br from-slate-950 via-slate-900 to-slate-950 px-6 py-8 text-slate-50 sm:px-10 sm:py-10">
                  <div class="flex flex-wrap items-center gap-2 text-xs font-medium uppercase tracking-wider text-cyan-300">
                    <span class="inline-flex items-center gap-1.5 rounded-full border border-cyan-400/30 bg-cyan-400/10 px-3 py-1">
                      <Sparkles class="h-3.5 w-3.5" />
                      {sc().builtByName
                        ? `Prepared for you by ${sc().builtByName}`
                        : "Built with Ditto"}
                    </span>
                    <Show when={isOwnerHandoff()}>
                      <span class="inline-flex items-center gap-1.5 rounded-full border border-amber-400/30 bg-amber-400/10 px-3 py-1 text-amber-200">
                        <KeyRound class="h-3.5 w-3.5" />
                        Owner Handoff
                      </span>
                    </Show>
                  </div>

                  <h1 class="mt-4 text-2xl font-bold tracking-tight sm:text-4xl">
                    {sc().headline || `Welcome to ${companyLabel()}`}
                  </h1>

                  <Show when={sc().subtitle}>
                    <p class="mt-3 max-w-2xl text-base text-slate-300 sm:text-lg">
                      {sc().subtitle}
                    </p>
                  </Show>

                  <Show when={statItems().length > 0}>
                    <div
                      class="mt-6 grid grid-cols-2 gap-3 sm:grid-cols-4"
                      data-testid="showcase-org-stats"
                    >
                      <For each={statItems()}>
                        {(item) => (
                          <div class="rounded-xl border border-white/10 bg-white/5 px-4 py-3 backdrop-blur-sm">
                            <div class="flex items-center gap-2 text-cyan-300">
                              <Switch>
                                <Match when={item.icon === "spaces"}>
                                  <Layers class="h-4 w-4" />
                                </Match>
                                <Match when={item.icon === "audio"}>
                                  <Headphones class="h-4 w-4" />
                                </Match>
                                <Match when={item.icon === "docs"}>
                                  <FileText class="h-4 w-4" />
                                </Match>
                                <Match when={item.icon === "agents"}>
                                  <Bot class="h-4 w-4" />
                                </Match>
                              </Switch>
                              <span class="text-xl font-bold text-white">
                                {item.value}
                              </span>
                            </div>
                            <p class="mt-1 text-xs text-slate-300">
                              {item.label}
                            </p>
                          </div>
                        )}
                      </For>
                    </div>
                  </Show>
                </div>

                <CardContent class="space-y-6 p-6 sm:p-10">
                  <Show when={sc().summary}>
                    <p class="whitespace-pre-line text-sm leading-relaxed text-muted-foreground sm:text-base">
                      {sc().summary}
                    </p>
                  </Show>

                  <Show when={(sc().highlights?.length ?? 0) > 0}>
                    <div class="grid gap-3 sm:grid-cols-2">
                      <For each={sc().highlights}>
                        {(item) => (
                          <div class="flex items-start gap-3 rounded-xl border border-border/70 bg-muted/20 p-4">
                            <div class="mt-0.5 flex h-9 w-9 shrink-0 items-center justify-center rounded-lg bg-slate-950 text-cyan-300">
                              <HighlightIcon name={item.icon} />
                            </div>
                            <div class="min-w-0">
                              <h2 class="text-sm font-semibold text-foreground">
                                {item.title}
                              </h2>
                              <Show when={item.description}>
                                <p class="mt-1 text-xs leading-relaxed text-muted-foreground">
                                  {item.description}
                                </p>
                              </Show>
                            </div>
                          </div>
                        )}
                      </For>
                    </div>
                  </Show>

                  <div class="border-t border-border/60 pt-5">
                    <Show when={isSignedIn()}>
                      <div class="mb-4">
                        <ActingAccountChooser
                          id="company-invite"
                          heading={
                            isOwnerHandoff() ? (
                              <T>Claiming as</T>
                            ) : (
                              <T>Joining as</T>
                            )
                          }
                          disabled={redeem.isPending}
                          onBeforeSwitch={() => redeem.reset()}
                          onPendingChange={setAccountChangePending}
                        />
                      </div>
                    </Show>

                    <Switch>
                      <Match when={redeem.isError}>
                        <div class="flex flex-col items-center gap-3 py-2 text-center">
                          <XCircle class="h-9 w-9 text-destructive" />
                          <p class="text-sm text-muted-foreground">
                            {getErrorMessage(redeem.error)}
                          </p>
                          <Button
                            variant="outline"
                            onClick={() => navigate("/")}
                          >
                            <T>Back to Ditto</T>
                          </Button>
                        </div>
                      </Match>

                      <Match when={redeem.isSuccess}>
                        <div class="flex flex-col items-center gap-3 py-2 text-center">
                          <CheckCircle class="h-9 w-9 text-green-500" />
                          <p class="text-sm">
                            <T>You're in. Welcome to</T>{" "}
                            <span class="font-medium">{companyLabel()}</span>.
                          </p>
                          <Button onClick={openCompany}>
                            <T>
                              Open <Var>{companyLabel()}</Var>
                            </T>
                          </Button>
                        </div>
                      </Match>

                      <Match when={lookupFailed()}>
                        <div
                          class="flex flex-col items-center gap-3 py-2 text-center"
                          role="alert"
                        >
                          <XCircle class="h-9 w-9 text-destructive" />
                          <p class="text-sm text-muted-foreground">
                            <T>
                              Ditto couldn't check this invite link right now.
                              Check your connection and try again.
                            </T>
                          </p>
                          <div class="flex flex-wrap justify-center gap-2">
                            <Button
                              disabled={info.isFetching}
                              onClick={() => void info.refetch()}
                            >
                              <T>Try again</T>
                            </Button>
                            <Button
                              variant="outline"
                              onClick={() => navigate("/")}
                            >
                              <T>Back to Ditto</T>
                            </Button>
                          </div>
                        </div>
                      </Match>

                      <Match when={inviteInfo()?.valid === false}>
                        <div class="flex flex-col items-center gap-3 py-2 text-center">
                          <XCircle class="h-9 w-9 text-destructive" />
                          <p class="text-sm text-muted-foreground">
                            <T>
                              This invite link is no longer active. Ask a
                              company manager for a new one.
                            </T>
                          </p>
                          <Button
                            variant="outline"
                            onClick={() => navigate("/")}
                          >
                            <T>Back to Ditto</T>
                          </Button>
                        </div>
                      </Match>

                      <Match when={!isSignedIn()}>
                        <div class="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
                          <p class="text-xs text-muted-foreground">
                            {isOwnerHandoff()
                              ? "Sign in with your invited email to take ownership of this organization."
                              : "Sign in or create a Ditto account to step straight inside."}
                          </p>
                          <Button
                            class="min-h-11 gap-2 px-6"
                            onClick={signInToClaim}
                            data-testid="showcase-signin-cta"
                          >
                            {primaryCtaText()}
                            <ArrowRight class="h-4 w-4" />
                          </Button>
                        </div>
                      </Match>

                      <Match
                        when={companies.isPending || accountChangePending()}
                      >
                        <div
                          class="flex items-center justify-center gap-2 py-3 text-sm text-muted-foreground"
                          role="status"
                        >
                          <Loader2 class="h-4 w-4 animate-spin" />
                          <T>Checking invitation and account</T>
                        </div>
                      </Match>

                      <Match
                        when={existingMembership() && !canUpgradeToOwner()}
                      >
                        <div class="flex flex-col items-center gap-3 py-2 text-center">
                          <CheckCircle class="h-9 w-9 text-green-500" />
                          <Show
                            when={isOwner()}
                            fallback={
                              <p class="text-sm">
                                <T>You've already joined</T>{" "}
                                <span class="font-medium">
                                  {companyLabel()}
                                </span>
                                .
                              </p>
                            }
                          >
                            <p class="text-sm">
                              <T>You're the owner of</T>{" "}
                              <span class="font-medium">{companyLabel()}</span>.
                            </p>
                          </Show>
                          <Button onClick={openCompany}>
                            <T>
                              Open <Var>{companyLabel()}</Var>
                            </T>
                          </Button>
                        </div>
                      </Match>

                      <Match when={true}>
                        <Button
                          class="min-h-11 w-full gap-2"
                          disabled={redeem.isPending}
                          onClick={join}
                          data-testid="showcase-claim-cta"
                        >
                          <Show when={redeem.isPending}>
                            <Loader2 class="h-4 w-4 animate-spin" />
                          </Show>
                          {primaryCtaText()}
                          <ArrowRight class="h-4 w-4" />
                        </Button>
                      </Match>
                    </Switch>
                  </div>
                </CardContent>
              </Card>
            </div>
          </div>
        )}
      </Match>

      <Match when={true}>
        <div class="flex min-h-screen items-center justify-center p-4">
          <Card class="w-full max-w-md">
            <CardHeader>
              <CardTitle class="flex items-center gap-2">
                <Building2 class="h-5 w-5" />
                <Switch
                  fallback={
                    <T>
                      Join <Var>{companyLabel()}</Var>
                    </T>
                  }
                >
                  <Match when={linkNotFound()}>
                    <T>Invite link not valid</T>
                  </Match>
                  <Match when={lookupFailed()}>
                    <T>Company invite</T>
                  </Match>
                </Switch>
              </CardTitle>
            </CardHeader>
            <CardContent class="space-y-4">
              <Show when={isSignedIn() && !linkNotFound() && !lookupFailed()}>
                <ActingAccountChooser
                  id="company-invite"
                  heading={<T>Joining as</T>}
                  disabled={redeem.isPending}
                  onBeforeSwitch={() => redeem.reset()}
                  onPendingChange={setAccountChangePending}
                />
              </Show>

              <Switch>
                <Match when={redeem.isError}>
                  <div class="flex flex-col items-center gap-3 py-4 text-center">
                    <XCircle class="h-10 w-10 text-destructive" />
                    <p class="text-sm text-muted-foreground">
                      {getErrorMessage(redeem.error)}
                    </p>
                    <Button variant="outline" onClick={() => navigate("/")}>
                      <T>Back to Ditto</T>
                    </Button>
                  </div>
                </Match>

                <Match when={redeem.isSuccess}>
                  <div class="flex flex-col items-center gap-3 py-4 text-center">
                    <CheckCircle class="h-10 w-10 text-green-500" />
                    <p class="text-sm">
                      <T>You're in. Welcome to</T>{" "}
                      <span class="font-medium">{companyLabel()}</span>.
                    </p>
                    <Button onClick={openCompany}>
                      <T>Go to Ditto</T>
                    </Button>
                  </div>
                </Match>

                <Match when={linkNotFound()}>
                  <div
                    class="flex flex-col items-center gap-3 py-4 text-center"
                    data-testid="company-invite-not-found"
                  >
                    <XCircle class="h-10 w-10 text-destructive" />
                    <p class="text-sm text-muted-foreground">
                      <T>
                        This invite link isn't valid. Check that you copied the
                        whole link, or ask a company manager for a new one.
                      </T>
                    </p>
                    <Button variant="outline" onClick={() => navigate("/")}>
                      <T>Back to Ditto</T>
                    </Button>
                  </div>
                </Match>

                <Match when={lookupFailed()}>
                  <div
                    class="flex flex-col items-center gap-3 py-4 text-center"
                    role="alert"
                  >
                    <XCircle class="h-10 w-10 text-destructive" />
                    <p class="text-sm text-muted-foreground">
                      <T>
                        Ditto couldn't check this invite link right now. Check
                        your connection and try again.
                      </T>
                    </p>
                    <div class="flex flex-wrap justify-center gap-2">
                      <Button
                        disabled={info.isFetching}
                        onClick={() => void info.refetch()}
                      >
                        <T>Try again</T>
                      </Button>
                      <Button variant="outline" onClick={() => navigate("/")}>
                        <T>Back to Ditto</T>
                      </Button>
                    </div>
                  </div>
                </Match>

                <Match
                  when={
                    !redeem.isError &&
                    !redeem.isSuccess &&
                    (authLoading() ||
                      info.isPending ||
                      !isSignedIn() ||
                      companies.isPending ||
                      accountChangePending())
                  }
                >
                  <div
                    class="flex items-center justify-center gap-2 py-4 text-sm text-muted-foreground"
                    role="status"
                  >
                    <Loader2 class="h-4 w-4 animate-spin" />
                    <T>Checking invitation and account</T>
                  </div>
                </Match>

                <Match
                  when={
                    !redeem.isError &&
                    !redeem.isSuccess &&
                    existingMembership() &&
                    !canUpgradeToOwner()
                  }
                >
                  <div class="flex flex-col items-center gap-3 py-4 text-center">
                    <CheckCircle class="h-10 w-10 text-green-500" />
                    <Show
                      when={isOwner()}
                      fallback={
                        <p class="text-sm">
                          <T>You've already joined</T>{" "}
                          <span class="font-medium">{companyLabel()}</span>.
                        </p>
                      }
                    >
                      <p class="text-sm">
                        <T>You're the owner of</T>{" "}
                        <span class="font-medium">{companyLabel()}</span>
                        <T>. This is your own invite link.</T>
                      </p>
                    </Show>
                    <Button onClick={openCompany}>
                      <T>
                        Open <Var>{companyLabel()}</Var>
                      </T>
                    </Button>
                  </div>
                </Match>

                <Match
                  when={
                    !redeem.isError &&
                    !redeem.isSuccess &&
                    (!existingMembership() || canUpgradeToOwner())
                  }
                >
                  <Show
                    when={inviteInfo()?.valid !== false}
                    fallback={
                      <div class="flex flex-col items-center gap-3 py-4 text-center">
                        <XCircle class="h-10 w-10 text-destructive" />
                        <p class="text-sm text-muted-foreground">
                          <T>
                            This invite link is no longer active. Ask a company
                            manager for a new one.
                          </T>
                        </p>
                        <Button variant="outline" onClick={() => navigate("/")}>
                          <T>Back to Ditto</T>
                        </Button>
                      </div>
                    }
                  >
                    <p class="text-sm text-muted-foreground">
                      <T>You've been invited to join</T>{" "}
                      <span class="font-medium">{companyLabel()}</span>{" "}
                      <T>
                        on Ditto. Joining lets you co-manage the company's
                        shared workspaces.
                      </T>
                    </p>
                    <Button
                      class="min-h-11 w-full"
                      disabled={redeem.isPending}
                      onClick={join}
                    >
                      <Show when={redeem.isPending}>
                        <Loader2 class="mr-2 h-4 w-4 animate-spin" />
                      </Show>
                      <Show
                        when={isOwnerHandoff()}
                        fallback={
                          <T>
                            Join <Var>{companyLabel()}</Var>
                          </T>
                        }
                      >
                        <T>
                          Claim <Var>{companyLabel()}</Var>
                        </T>
                      </Show>
                    </Button>
                  </Show>
                </Match>
              </Switch>
            </CardContent>
          </Card>
        </div>
      </Match>
    </Switch>
  )
}
