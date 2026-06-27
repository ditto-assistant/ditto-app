import { useQueryClient } from "@tanstack/solid-query"
import { useNavigate, useParams } from "@solidjs/router"
import { Building2, CheckCircle, Loader2, XCircle } from "lucide-solid"
import { createMemo, createResource, Match, Show, Switch } from "solid-js"
import { getCompanyInviteLinkInfo } from "@/api/companies"
import { Button } from "@/components/ui/button"
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card"
import { useAuth } from "@/hooks/useAuth"
import { useRedeemCompanyInviteLink } from "@/hooks/useCompanies"
import { getErrorMessage } from "@/types/errors"

// CompanyInviteAccept is the standalone landing page for a shareable company
// invite link (/companies/join/:token). Wrapped in AuthenticatedRoute, so a
// logged-out user is bounced to /login?redirect=/companies/join/:token and
// returns here after signing in (or creating an account) — see Login.tsx, which
// reads this token to show "Create an account to join {company}". On arrival the
// signed-in caller redeems the token and joins the company.
export default function CompanyInviteAccept() {
  const params = useParams()
  const navigate = useNavigate()
  const { user } = useAuth()
  const queryClient = useQueryClient()
  const token = () => params.token ?? ""

  // Public lookup of the company name (works even before membership) so the page
  // can say which company the user is joining.
  const [info] = createResource(token, async (t) => {
    if (!t) return null
    const r = await getCompanyInviteLinkInfo(t)
    return r.ok ?? null
  })
  const companyLabel = createMemo(() => {
    const i = info()
    if (!i) return "this company"
    return (
      i.companyName || (i.companySlug ? `@${i.companySlug}` : "this company")
    )
  })

  const redeem = useRedeemCompanyInviteLink()

  const join = async () => {
    if (!user()?.uid) return
    try {
      const res = await redeem.mutateAsync(token())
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
            Join {companyLabel()}
          </CardTitle>
        </CardHeader>
        <CardContent class="space-y-4">
          <Switch>
            <Match when={redeem.isError}>
              <div class="flex flex-col items-center gap-3 py-4 text-center">
                <XCircle class="h-10 w-10 text-destructive" />
                <p class="text-sm text-muted-foreground">
                  {getErrorMessage(redeem.error)}
                </p>
                <Button variant="outline" onClick={() => navigate("/")}>
                  Back to Ditto
                </Button>
              </div>
            </Match>

            <Match when={redeem.isSuccess}>
              <div class="flex flex-col items-center gap-3 py-4 text-center">
                <CheckCircle class="h-10 w-10 text-green-500" />
                <p class="text-sm">
                  You're in. Welcome to{" "}
                  <span class="font-medium">{companyLabel()}</span>.
                </p>
                <Button onClick={() => navigate("/")}>Go to Ditto</Button>
              </div>
            </Match>

            <Match when={!redeem.isError && !redeem.isSuccess}>
              <Show
                when={info()?.valid !== false}
                fallback={
                  <div class="flex flex-col items-center gap-3 py-4 text-center">
                    <XCircle class="h-10 w-10 text-destructive" />
                    <p class="text-sm text-muted-foreground">
                      This invite link is no longer active. Ask a company
                      manager for a new one.
                    </p>
                    <Button variant="outline" onClick={() => navigate("/")}>
                      Back to Ditto
                    </Button>
                  </div>
                }
              >
                <p class="text-sm text-muted-foreground">
                  You've been invited to join{" "}
                  <span class="font-medium">{companyLabel()}</span> on Ditto.
                  Joining lets you co-manage the company's shared graphs.
                </p>
                <Button
                  class="w-full"
                  disabled={redeem.isPending}
                  onClick={join}
                >
                  <Show when={redeem.isPending}>
                    <Loader2 class="mr-2 h-4 w-4 animate-spin" />
                  </Show>
                  Join {companyLabel()}
                </Button>
              </Show>
            </Match>
          </Switch>
        </CardContent>
      </Card>
    </div>
  )
}
