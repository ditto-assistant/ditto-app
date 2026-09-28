import { useQueryClient } from "@tanstack/solid-query"
import { useNavigate, useParams } from "@solidjs/router"
import { Building2, CheckCircle, Loader2, XCircle } from "lucide-solid"
import {
  createMemo,
  createResource,
  createSignal,
  Match,
  Show,
  Switch,
} from "solid-js"
import { getCompanyInviteLinkInfo } from "@/api/companies"
import { ActingAccountChooser } from "@/components/ActingAccountChooser"
import { Button } from "@/components/ui/button"
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card"
import { useAuth } from "@/hooks/useAuth"
import { useCompanies, useRedeemCompanyInviteLink } from "@/hooks/useCompanies"
import { msg, T, useT, Var } from "@/i18n"
import { getErrorMessage } from "@/types/errors"

// CompanyInviteAccept is the standalone landing page for a shareable company
// invite link (/companies/join/:token). Wrapped in AuthenticatedRoute, so a
// logged-out user is bounced to /login?redirect=/companies/join/:token and
// returns here after signing in (or creating an account) — see Login.tsx, which
// reads this token to show "Create an account to join {company}". On arrival the
// signed-in caller redeems the token and joins the company.
export default function CompanyInviteAccept() {
  const t = useT()
  const params = useParams()
  const navigate = useNavigate()
  const { user } = useAuth()
  const queryClient = useQueryClient()
  const token = () => params.token ?? ""
  const [accountChangePending, setAccountChangePending] = createSignal(false)

  // Public lookup of the company name (works even before membership) so the page
  // can say which company the user is joining.
  const [info] = createResource(token, async (t) => {
    if (!t) return null
    const r = await getCompanyInviteLinkInfo(t)
    return r.ok ?? null
  })
  // Loading-safe accessor: reading info() while the resource is loading would
  // suspend the whole screen at the per-route <Suspense> in FullApp. Checking
  // info.loading first (a plain reactive boolean) skips the suspending read and
  // lets the card render immediately with its designed loading-time values.
  const inviteInfo = () => (info.loading ? undefined : info())
  const companyLabel = createMemo(() => {
    const i = inviteInfo()
    if (!i) return t(msg("this company"))
    return (
      i.companyName ||
      (i.companySlug ? `@${i.companySlug}` : t(msg("this company")))
    )
  })

  // If the signed-in user is ALREADY a member of this company, don't pitch
  // "Join" — show that they're in (or that they own it, if it's their own link).
  // Matched by the public info's company slug against the user's companies.
  const companies = useCompanies()
  const existingMembership = createMemo(() => {
    const slug = inviteInfo()?.companySlug?.toLowerCase()
    if (!slug || companies.isLoading || companies.isPending) return undefined
    return (companies.data?.companies ?? []).find(
      (c) => c.slug.toLowerCase() === slug
    )
  })
  const isOwner = createMemo(() => existingMembership()?.role === "owner")
  const openCompany = () => {
    const slug = existingMembership()?.slug
    navigate(slug ? `/?graph=${encodeURIComponent(slug)}` : "/")
  }

  const redeem = useRedeemCompanyInviteLink()

  const join = async () => {
    if (
      !user()?.uid ||
      info.loading ||
      companies.isPending ||
      accountChangePending()
    ) {
      return
    }
    const inviteToken = token()
    try {
      const res = await redeem.mutateAsync(inviteToken)
      // Joining changes membership + accessible graphs; the hook invalidates the
      // relevant queries. Land the user in the app, on the new company graph when
      // we know its handle.
      const slug = res?.companySlug
      queryClient.invalidateQueries({ queryKey: ["companies"] })
      navigate(slug ? `/?graph=${encodeURIComponent(slug)}` : "/")
    } catch {
      // Error surfaced via redeem.error below; nothing else to do here.
    }
  }

  return (
    <div class="flex min-h-screen items-center justify-center p-4">
      <Card class="w-full max-w-md">
        <CardHeader>
          <CardTitle class="flex items-center gap-2">
            <Building2 class="h-5 w-5" />
            <T>
              Join <Var>{companyLabel()}</Var>
            </T>
          </CardTitle>
        </CardHeader>
        <CardContent class="space-y-4">
          <ActingAccountChooser
            id="company-invite"
            heading={<T>Joining as</T>}
            disabled={redeem.isPending}
            onBeforeSwitch={() => redeem.reset()}
            onPendingChange={setAccountChangePending}
          />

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
                <Button onClick={() => navigate("/")}>
                  <T>Go to Ditto</T>
                </Button>
              </div>
            </Match>

            <Match
              when={
                !redeem.isError &&
                !redeem.isSuccess &&
                (info.loading || companies.isPending || accountChangePending())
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

            {/* Already a member (or the owner of this very link) — don't pitch Join. */}
            <Match
              when={
                !redeem.isError && !redeem.isSuccess && existingMembership()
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
                !redeem.isError && !redeem.isSuccess && !existingMembership()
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
                    on Ditto. Joining lets you co-manage the company's shared
                    workspaces.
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
                  <T>
                    Join <Var>{companyLabel()}</Var>
                  </T>
                </Button>
              </Show>
            </Match>
          </Switch>
        </CardContent>
      </Card>
    </div>
  )
}
