import { useQueryClient } from "@tanstack/solid-query"
import { useLocation, useNavigate, useParams } from "@solidjs/router"
import {
  Building2,
  CheckCircle,
  ChevronDown,
  Loader2,
  UserPlus,
  XCircle,
} from "lucide-solid"
import {
  createMemo,
  createResource,
  createSignal,
  For,
  type JSX,
  Match,
  Show,
  Switch,
} from "solid-js"
import { getCompanyInviteLinkInfo } from "@/api/companies"
import { Avatar, AvatarFallback, AvatarImage } from "@/components/ui/avatar"
import { Button } from "@/components/ui/button"
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card"
import { useAuth } from "@/hooks/useAuth"
import { useCompanies, useRedeemCompanyInviteLink } from "@/hooks/useCompanies"
import { msg, T, useT, Var } from "@/i18n"
import type { DittoAccountSession } from "@/lib/firebase"
import { getErrorMessage } from "@/types/errors"

type AccountIdentity = Pick<
  DittoAccountSession,
  "uid" | "email" | "displayName" | "photoURL"
>

const accountLabel = (account: AccountIdentity): string =>
  account.displayName?.trim() || account.email || msg("Ditto account")

const accountInitial = (account: AccountIdentity): string =>
  accountLabel(account).charAt(0).toUpperCase() || "D"

const accountDetail = (account: AccountIdentity): string => {
  const detail = account.email || account.uid
  return detail === accountLabel(account) ? "" : detail
}

function AccountAvatar(props: {
  account: AccountIdentity
  class?: string
}): JSX.Element {
  return (
    <Avatar class={props.class}>
      <Show
        when={props.account.photoURL}
        fallback={
          <AvatarFallback class="text-xs font-semibold text-muted-foreground">
            {accountInitial(props.account)}
          </AvatarFallback>
        }
      >
        {(photoURL) => (
          <AvatarImage src={photoURL()} alt="" class="object-cover" />
        )}
      </Show>
    </Avatar>
  )
}

// CompanyInviteAccept is the standalone landing page for a shareable company
// invite link (/companies/join/:token). Wrapped in AuthenticatedRoute, so a
// logged-out user is bounced to /login?redirect=/companies/join/:token and
// returns here after signing in (or creating an account) — see Login.tsx, which
// reads this token to show "Create an account to join {company}". On arrival the
// signed-in caller redeems the token and joins the company.
export default function CompanyInviteAccept() {
  const t = useT()
  const params = useParams()
  const location = useLocation()
  const navigate = useNavigate()
  const { user, accountSessions, activeAccountID, addAccount, switchAccount } =
    useAuth()
  const queryClient = useQueryClient()
  const token = () => params.token ?? ""
  const [accountChooserOpen, setAccountChooserOpen] = createSignal(false)
  const [switchingAccountID, setSwitchingAccountID] = createSignal<
    string | null
  >(null)
  const [addingAccount, setAddingAccount] = createSignal(false)
  const [accountError, setAccountError] = createSignal("")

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

  const activeAccount = createMemo<AccountIdentity | undefined>(() => {
    const authUser = user()
    if (authUser) {
      return {
        uid: authUser.uid,
        email: authUser.email,
        displayName: authUser.displayName,
        photoURL: authUser.photoURL,
      }
    }
    return accountSessions().find((account) => account.id === activeAccountID())
  })
  const otherAccounts = createMemo(() =>
    accountSessions().filter((account) => account.id !== activeAccountID())
  )
  const accountChangePending = () =>
    switchingAccountID() !== null || addingAccount()
  const accountControlsDisabled = () =>
    accountChangePending() || redeem.isPending

  const changeAccount = async (accountID: string) => {
    if (accountControlsDisabled()) return
    setAccountError("")
    setSwitchingAccountID(accountID)
    redeem.reset()
    try {
      await switchAccount(accountID)
      setAccountChooserOpen(false)
    } catch (error) {
      console.error("Unable to switch accounts for company invite:", error)
      setAccountError(t(msg("Couldn't switch accounts. Please try again.")))
    } finally {
      setSwitchingAccountID(null)
    }
  }

  const useAnotherAccount = async () => {
    if (accountControlsDisabled()) return
    const invitePath = `${location.pathname}${location.search}${location.hash}`
    setAccountError("")
    setAddingAccount(true)
    try {
      await addAccount()
      navigate(`/login?redirect=${encodeURIComponent(invitePath)}`)
    } catch (error) {
      console.error("Unable to add an account for company invite:", error)
      setAccountError(t(msg("Couldn't start sign-in. Please try again.")))
      setAddingAccount(false)
    }
  }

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
          <Show when={activeAccount()}>
            {(account) => (
              <section
                class="border-y border-border py-3"
                aria-labelledby="company-invite-account-heading"
              >
                <div class="flex items-center gap-3">
                  <AccountAvatar account={account()} class="h-10 w-10" />
                  <div class="min-w-0 flex-1">
                    <p
                      id="company-invite-account-heading"
                      class="text-xs font-medium text-muted-foreground"
                    >
                      <T>Joining as</T>
                    </p>
                    <p class="truncate text-sm font-medium text-foreground">
                      {t(accountLabel(account()))}
                    </p>
                    <Show when={accountDetail(account())}>
                      {(detail) => (
                        <p class="truncate text-xs text-muted-foreground">
                          {detail()}
                        </p>
                      )}
                    </Show>
                  </div>
                  <Button
                    type="button"
                    variant="ghost"
                    size="sm"
                    class="min-h-11"
                    aria-expanded={accountChooserOpen()}
                    aria-controls="company-invite-account-chooser"
                    disabled={accountControlsDisabled()}
                    onClick={() => setAccountChooserOpen((isOpen) => !isOpen)}
                  >
                    <T>Change</T>
                    <ChevronDown
                      class="h-4 w-4 transition-transform duration-200"
                      classList={{ "rotate-180": accountChooserOpen() }}
                    />
                  </Button>
                </div>

                <Show when={accountChooserOpen()}>
                  <div
                    id="company-invite-account-chooser"
                    class="mt-3 space-y-2 border-t border-border pt-3"
                  >
                    <Show when={otherAccounts().length > 0}>
                      <p class="px-2 text-xs font-medium text-muted-foreground">
                        <T>Signed in accounts</T>
                      </p>
                      <div class="space-y-1">
                        <For each={otherAccounts()}>
                          {(savedAccount) => (
                            <button
                              type="button"
                              class="flex min-h-11 w-full items-center gap-3 rounded-md px-2 py-2 text-left transition-colors hover:bg-accent focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring disabled:pointer-events-none disabled:opacity-50"
                              disabled={accountControlsDisabled()}
                              onClick={() =>
                                void changeAccount(savedAccount.id)
                              }
                              aria-label={t(msg("Use {{name}}"), {
                                name: t(accountLabel(savedAccount)),
                              })}
                            >
                              <AccountAvatar
                                account={savedAccount}
                                class="h-9 w-9"
                              />
                              <span class="min-w-0 flex-1">
                                <span class="block truncate text-sm font-medium text-foreground">
                                  {t(accountLabel(savedAccount))}
                                </span>
                                <Show when={accountDetail(savedAccount)}>
                                  {(detail) => (
                                    <span class="block truncate text-xs text-muted-foreground">
                                      {detail()}
                                    </span>
                                  )}
                                </Show>
                              </span>
                              <Show
                                when={switchingAccountID() === savedAccount.id}
                                fallback={
                                  <span class="h-4 w-4" aria-hidden="true" />
                                }
                              >
                                <Loader2 class="h-4 w-4 animate-spin text-muted-foreground" />
                              </Show>
                            </button>
                          )}
                        </For>
                      </div>
                    </Show>

                    <Button
                      type="button"
                      variant="outline"
                      class="min-h-11 w-full"
                      disabled={accountControlsDisabled()}
                      onClick={() => void useAnotherAccount()}
                    >
                      <Show
                        when={addingAccount()}
                        fallback={<UserPlus class="h-4 w-4" />}
                      >
                        <Loader2 class="h-4 w-4 animate-spin" />
                      </Show>
                      <T>Use another account</T>
                    </Button>
                  </div>
                </Show>

                <Show when={accountError()}>
                  <p role="alert" class="mt-3 text-sm text-destructive">
                    {accountError()}
                  </p>
                </Show>
              </section>
            )}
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
