import { createSignal, For, Show } from "solid-js"
import { useQuery } from "@tanstack/solid-query"
import { getGitHubCodeEntitlements } from "@/api/githubCodeEntitlements"
import type { GitHubIdentity } from "@/api/githubIdentity"
import { useAuth } from "@/hooks/useAuth"
import { useCompanies } from "@/hooks/useCompanies"
import GitHubSignInSection from "@/components/modals/Settings/GitHubSignInSection"
import { Button } from "@/components/ui/button"
import {
  SettingsGroup,
  SettingsIntro,
  SettingsPage,
} from "@/components/shell/SettingsPrimitives"
import { useGitHubOAuth, useGitHubStatus } from "@/hooks/useGitHub"
import { msg, T, useT, Var } from "@/i18n"
import { queryData } from "@/lib/queryData"

/** Resumable account setup; no purchase or entitlement mutation happens here. */
export default function GitHubSetup() {
  const { user } = useAuth()
  const connection = useGitHubStatus()
  const github = useGitHubOAuth()
  const [identityVersion, setIdentityVersion] = createSignal(0)
  const [identity, setIdentity] = createSignal<GitHubIdentity>()
  const status = () => (user()?.uid ? queryData(connection) : undefined)
  const connected = () =>
    connection.status === "success" &&
    !!status()?.connected &&
    !!status()?.connection &&
    !status()?.reauthorizationRequired
  const differentGitHubAccount = () =>
    connected() &&
    !!identity()?.linked &&
    !!identity()?.githubUserID &&
    String(status()?.connection?.githubUserId) !== identity()?.githubUserID

  return (
    <div
      class="portal-scope h-full min-h-0 w-full"
      data-testid="github-code-setup"
    >
      <div
        class="h-full min-h-0 w-full overflow-y-auto overscroll-contain"
        data-testid="github-setup-scroll-region"
      >
        <div
          class="mx-auto w-full max-w-2xl px-4 py-6 sm:px-6"
          data-testid="github-code-setup-content"
        >
          <SettingsPage>
            <SettingsIntro
              headingLevel={1}
              title={<T>Review and Code</T>}
              description={
                <T>
                  Set up GitHub for this Ditto account. Your sign-in method,
                  repository permissions, and product access are managed
                  separately.
                </T>
              }
            />
            <GitHubSignInSection
              onVerified={setIdentity}
              onChanged={() => setIdentityVersion((value) => value + 1)}
            />
            <SettingsGroup title={<T>Repository connection</T>}>
              <div class="space-y-3 px-4 py-3">
                <Show
                  when={connected()}
                  fallback={
                    <>
                      <p class="text-sm leading-6 text-muted-foreground">
                        <T>
                          Connect the GitHub account whose repositories you want
                          Ditto to work on.
                        </T>
                      </p>
                      <Button
                        variant="outline"
                        class="min-h-11"
                        disabled={github.isConnecting()}
                        onClick={() => void github.connect()}
                      >
                        <Show
                          when={!github.isConnecting()}
                          fallback={<T>Waiting for GitHub…</T>}
                        >
                          <T>Connect GitHub repositories</T>
                        </Show>
                      </Button>
                    </>
                  }
                >
                  <p
                    class="text-sm font-medium"
                    data-testid="github-repositories-connected"
                  >
                    <T>
                      Repositories connected as{" "}
                      <Var>{status()?.connection?.githubLogin}</Var>.
                    </T>
                  </p>
                  <Show when={!identity()?.linked || !identity()?.githubUserID}>
                    <p
                      role="status"
                      class="text-sm leading-6 text-muted-foreground"
                      data-testid="github-account-match-unverified"
                    >
                      <T>
                        GitHub sign-in hasn't been verified for this repository
                        connection. Check sign-in before continuing.
                      </T>
                    </p>
                  </Show>
                  <Show when={differentGitHubAccount()}>
                    <p
                      role="status"
                      class="text-sm leading-6 text-muted-foreground"
                      data-testid="github-account-mismatch"
                    >
                      <T>
                        This repository connection uses a different GitHub
                        account from your sign-in. Reconnect repositories to use
                        the same account.
                      </T>
                    </p>
                    <Button
                      variant="outline"
                      class="min-h-11"
                      disabled={github.isConnecting()}
                      onClick={() => void github.connect()}
                    >
                      <T>Reconnect repositories</T>
                    </Button>
                  </Show>
                  <p class="text-sm leading-6 text-muted-foreground">
                    <T>
                      Choose which repositories the Ditto Code GitHub App can
                      access on GitHub.
                    </T>
                  </p>
                  <a
                    class="inline-flex min-h-11 items-center text-sm font-semibold underline underline-offset-4"
                    href="https://github.com/apps/ditto-code/installations/new"
                    target="_blank"
                    rel="noopener noreferrer"
                  >
                    <T>Manage GitHub App installation</T>
                  </a>
                </Show>
                <Show when={connection.isError}>
                  <p role="status" class="text-sm text-muted-foreground">
                    <T>
                      The repository connection couldn't be checked. Retry
                      before continuing.
                    </T>
                  </p>
                </Show>
                <Button
                  variant="ghost"
                  size="sm"
                  class="min-h-11"
                  disabled={connection.isFetching}
                  onClick={() => void connection.refetch()}
                >
                  <T>Refresh connection</T>
                </Button>
              </div>
            </SettingsGroup>
            <GitHubProductAccess identityVersion={identityVersion()} />
            <a
              href="/"
              class="inline-flex min-h-11 items-center text-sm font-semibold underline underline-offset-4"
            >
              <T>Back to Ditto</T>
            </a>
          </SettingsPage>
        </div>
      </div>
    </div>
  )
}

function GitHubProductAccess(props: { identityVersion: number }) {
  const t = useT()
  const { user, activeAccountID } = useAuth()
  const companies = useCompanies()
  const [selection, setSelection] = createSignal({
    uid: "",
    slot: "",
    companyID: "",
  })
  const companyID = () =>
    selection().uid === user()?.uid &&
    selection().slot === (activeAccountID?.() ?? "")
      ? selection().companyID
      : ""
  const workspaces = () =>
    user()?.uid
      ? (queryData(companies)?.companies.filter(
          (company) => company.kind === "company"
        ) ?? [])
      : []
  const access = useQuery(() => {
    const actor = user()
    const slot = activeAccountID?.()
    const workspace = companyID()
    const revision = props.identityVersion
    return {
      queryKey: ["github-code-access", actor?.uid, slot, workspace, revision],
      enabled: !!actor,
      queryFn: ({ signal }) =>
        getGitHubCodeEntitlements(actor!, workspace || undefined, signal),
      staleTime: 0,
      gcTime: 0,
      retry: false,
    }
  })
  const current = () => (access.isError ? undefined : queryData(access))
  const stateCopy = () => {
    switch (current()?.state) {
      case "not_linked":
        return t(msg("Link GitHub sign-in to check Marketplace access."))
      case "not_purchased":
        return t(
          msg("No verified Marketplace plan is linked to this workspace.")
        )
      case "inactive":
        return t(msg("The linked Marketplace plan is inactive."))
      case "outside_period":
        return t(
          msg("The linked Marketplace plan is outside its access period.")
        )
      case "identity_mismatch":
        return t(msg("The linked plan belongs to a different GitHub account."))
      case "seat_required":
        return t(msg("Ask your workspace administrator to assign you a seat."))
      case "awaiting_launch":
        return t(msg("Marketplace access is awaiting launch."))
      default:
        return ""
    }
  }
  return (
    <SettingsGroup title={<T>Product access</T>}>
      <div class="space-y-2 px-4 py-3" data-testid="github-product-access">
        <label for="github-product-workspace" class="block text-sm font-medium">
          <T>Workspace</T>
        </label>
        <select
          id="github-product-workspace"
          class="min-h-11 w-full rounded-md border border-input bg-background px-3 text-sm"
          value={companyID()}
          onChange={(event) =>
            setSelection({
              uid: user()?.uid ?? "",
              slot: activeAccountID?.() ?? "",
              companyID: event.currentTarget.value,
            })
          }
        >
          <option value="">{t(msg("Personal account"))}</option>
          <For each={workspaces()} keyed={(company) => company.id}>
            {(company) => (
              <option value={company().id}>
                {company().name || company().slug}
              </option>
            )}
          </For>
        </select>
        <Show
          when={!access.isPending}
          fallback={
            <p role="status" class="text-sm text-muted-foreground">
              <T>Checking product access…</T>
            </p>
          }
        >
          <Show
            when={!access.isError}
            fallback={
              <p role="status" class="text-sm text-muted-foreground">
                <T>
                  Product access couldn't be checked. Retry before continuing.
                </T>
              </p>
            }
          >
            <p
              class="text-sm font-medium"
              data-testid="github-product-access-state"
            >
              {stateCopy()}
            </p>
            <Show when={current()?.features.review && current()?.features.code}>
              <p class="text-sm text-muted-foreground">
                <T>
                  This plan includes Review and Code. Marketplace execution is
                  not enabled yet.
                </T>
              </p>
            </Show>
          </Show>
        </Show>
        <p class="text-sm leading-6 text-muted-foreground">
          <T>
            Linking GitHub doesn't purchase a plan or change your Ditto
            subscription. Marketplace plans will cover Review and Code; billing
            is not enabled.
          </T>
        </p>
        <Button
          variant="ghost"
          size="sm"
          class="min-h-11"
          disabled={access.isPending}
          onClick={() => void access.refetch()}
        >
          <T>Refresh product access</T>
        </Button>
      </div>
    </SettingsGroup>
  )
}
