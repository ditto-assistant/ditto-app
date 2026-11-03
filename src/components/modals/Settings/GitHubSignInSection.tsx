import { useMutation, useQuery } from "@tanstack/solid-query"
import { Capacitor } from "@capacitor/core"
import { createEffect, createSignal, Show } from "solid-js"
import { getGitHubIdentity, type GitHubIdentity } from "@/api/githubIdentity"
import { Button } from "@/components/ui/button"
import { PasswordInput } from "@/components/ui/password-input"
import { SettingsGroup } from "@/components/shell/SettingsPrimitives"
import { queryData } from "@/lib/queryData"
import { useAuth } from "@/hooks/useAuth"
import { msg, T, useT, Var } from "@/i18n"
import {
  describeProviders,
  isCancelledCredentialError,
  mapCredentialError,
  providerLabel,
  type ReauthInput,
  ReauthUnavailableError,
} from "@/lib/authCredentials"
import {
  gitHubSignInBrowserURL,
  openGitHubSignInInBrowser,
  prepareGitHubSignInLink,
  removeGitHubSignIn,
} from "@/lib/githubSignIn"

/** Login credentials and repository permissions are deliberately separate. */
export default function GitHubSignInSection(props: {
  onChanged?: () => void
  onVerified?: (identity: GitHubIdentity | undefined) => void
}) {
  const t = useT()
  const { user, activeAccountID } = useAuth()
  const native = Capacitor.isNativePlatform()
  const [version, setVersion] = createSignal(0)
  const identity = useQuery(() => {
    const actor = user()
    const slot = activeAccountID?.()
    const revision = version()
    return {
      queryKey: ["github-sign-in-identity", actor?.uid, slot, revision],
      enabled: !!actor,
      queryFn: ({ signal }) => getGitHubIdentity(actor!, signal),
      staleTime: 0,
      gcTime: 0,
      retry: false,
    }
  })
  const refetch = () => identity.refetch()
  const currentIdentity = () =>
    identity.isError ? undefined : queryData(identity)
  createEffect(currentIdentity, (value) => {
    props.onVerified?.(value)
  })
  const [action, setAction] = createSignal<"link" | "remove" | null>(null)
  const [password, setPassword] = createSignal("")
  const [showPassword, setShowPassword] = createSignal(false)
  const [error, setError] = createSignal("")
  const [preparedLink, setPreparedLink] = createSignal<
    (() => Promise<void>) | null
  >(null)
  let operationUID: string | undefined
  let operationSlot: string | undefined
  const providers = () => describeProviders(user())
  const reauthProvider = () =>
    providers().federated.find((id) => id !== "github.com") ??
    providers().federated[0]
  const reset = () => {
    setPreparedLink(null)
    setAction(null)
    setPassword("")
    setError("")
  }
  createEffect(
    () => [user()?.uid, activeAccountID?.()],
    () => {
      reset()
    }
  )

  const resolveReauth = async (): Promise<ReauthInput> => {
    if (providers().hasPassword)
      return { kind: "password", password: password() }
    const providerID = reauthProvider()
    if (!providerID) throw new ReauthUnavailableError()
    return { kind: "oauth", providerID }
  }
  const mutation = useMutation(() => ({
    mutationFn: async (
      operation: "link" | "remove" | "browser" | "refresh"
    ) => {
      const uid = user()?.uid
      const slot = activeAccountID?.()
      if (operation === "browser") {
        await openGitHubSignInInBrowser()
        return
      }
      if (operation === "refresh") {
        const current = user()
        if (!current) return
        await current.reload()
        await current.getIdToken(true)
        if (user()?.uid !== uid || activeAccountID?.() !== slot) return
        await refetch()
        props.onChanged?.()
        return
      }
      if (operation === "link") {
        const link = preparedLink()
        if (!link) {
          const continuation = await prepareGitHubSignInLink(resolveReauth)
          if (user()?.uid !== uid || activeAccountID?.() !== slot) return
          setPreparedLink(() => continuation)
          setPassword("")
          return
        }
        await link()
      } else await removeGitHubSignIn(resolveReauth)
      if (user()?.uid !== uid || activeAccountID?.() !== slot) return
      reset()
      setVersion((value) => value + 1)
      props.onChanged?.()
    },
    onError: (failure: unknown) => {
      if (user()?.uid !== operationUID || activeAccountID?.() !== operationSlot)
        return
      setPreparedLink(null)
      setPassword("")
      if (isCancelledCredentialError(failure)) return
      setError(
        t(
          mapCredentialError(
            failure,
            msg("GitHub sign-in couldn't be updated. Try again.")
          )
        )
      )
    },
  }))
  const run = (operation: "link" | "remove" | "browser" | "refresh") => {
    operationUID = user()?.uid
    operationSlot = activeAccountID?.()
    // onError maps failures to safe copy; mutate now returns a rejecting promise.
    void mutation.mutate(operation).catch(() => {})
  }
  const submit = (event: Event) => {
    event.preventDefault()
    const operation = action()
    if (!operation || mutation.isPending) return
    setError("")
    run(operation)
  }

  return (
    <SettingsGroup title={<T>GitHub sign-in</T>}>
      <section
        id="github-sign-in"
        data-testid="github-sign-in-section"
        class="space-y-3 px-4 py-3"
      >
        <Show when={user()?.email || user()?.displayName}>
          <p class="text-sm font-medium">
            <T>
              Ditto account: <Var>{user()?.email || user()?.displayName}</Var>
            </T>
          </p>
        </Show>
        <p class="text-sm leading-6 text-muted-foreground">
          <T>
            Use GitHub to sign in to this Ditto account. Repository access is
            managed separately.
          </T>
        </p>
        <Show
          when={!identity.isPending}
          fallback={
            <p role="status" class="text-sm text-muted-foreground">
              <T>Checking GitHub sign-in…</T>
            </p>
          }
        >
          <Show
            when={!identity.isError}
            fallback={
              <div class="space-y-2">
                <p role="status" class="text-sm text-muted-foreground">
                  <T>GitHub sign-in couldn't be checked.</T>
                </p>
                <Button
                  variant="outline"
                  size="sm"
                  class="min-h-11"
                  onClick={() => void refetch()}
                >
                  <T>Retry</T>
                </Button>
              </div>
            }
          >
            <Show
              when={!native}
              fallback={
                <div
                  class="space-y-3"
                  data-testid="github-sign-in-native-handoff"
                >
                  <Show when={currentIdentity()?.linked}>
                    <p class="text-sm font-medium">
                      <T>GitHub is linked to this account.</T>
                    </p>
                  </Show>
                  <p class="text-sm leading-6 text-muted-foreground">
                    <T>
                      Manage GitHub sign-in in your browser. Sign in to this
                      same Ditto account there, then return here and refresh.
                    </T>
                  </p>
                  <div class="flex flex-wrap gap-2">
                    <Button
                      variant="outline"
                      class="min-h-11"
                      disabled={mutation.isPending || !gitHubSignInBrowserURL()}
                      onClick={() => {
                        setError("")
                        run("browser")
                      }}
                    >
                      <T>Manage GitHub sign-in in browser</T>
                    </Button>
                    <Button
                      variant="ghost"
                      class="min-h-11"
                      disabled={mutation.isPending}
                      onClick={() => {
                        setError("")
                        run("refresh")
                      }}
                    >
                      <T>Refresh sign-in status</T>
                    </Button>
                  </div>
                  <Show when={!gitHubSignInBrowserURL()}>
                    <p class="text-sm text-muted-foreground">
                      <T>
                        Open this Ditto environment in a browser to manage
                        GitHub sign-in.
                      </T>
                    </p>
                  </Show>
                </div>
              }
            >
              <Show
                when={currentIdentity()?.linked}
                fallback={
                  <Button
                    variant="outline"
                    class="min-h-11"
                    disabled={mutation.isPending}
                    onClick={() => {
                      reset()
                      setAction("link")
                    }}
                  >
                    <T>Link GitHub sign-in</T>
                  </Button>
                }
              >
                <div class="flex flex-wrap items-center justify-between gap-3">
                  <p
                    class="text-sm font-medium"
                    data-testid="github-sign-in-linked"
                  >
                    <T>GitHub is linked to this account.</T>
                  </p>
                  <Show when={currentIdentity()?.canUnlink}>
                    <Button
                      variant="outline"
                      size="sm"
                      class="min-h-11"
                      disabled={mutation.isPending}
                      onClick={() => {
                        reset()
                        setAction("remove")
                      }}
                    >
                      <T>Remove GitHub sign-in</T>
                    </Button>
                  </Show>
                </div>
                <Show when={!currentIdentity()?.canUnlink}>
                  <p class="text-sm text-muted-foreground">
                    <T>Add another sign-in method before removing GitHub.</T>
                  </p>
                </Show>
              </Show>
            </Show>
          </Show>
        </Show>
        <Show when={error() && !action()}>
          <p role="alert" class="text-sm text-destructive">
            {error()}
          </p>
        </Show>
        <Show when={action()}>
          <form class="space-y-3 border-t border-border pt-3" onSubmit={submit}>
            <p class="text-sm leading-6">
              <Show
                when={action() === "link"}
                fallback={
                  <T>
                    This removes GitHub as a sign-in method. Your repository
                    connection stays separate.
                  </T>
                }
              >
                <T>
                  Confirm this Ditto account, then authorize GitHub. If that
                  GitHub account already signs in to another Ditto account, it
                  can't be merged here.
                </T>
              </Show>
            </p>
            <Show
              when={providers().hasPassword && !preparedLink()}
              fallback={
                <Show when={!preparedLink()}>
                  <p class="text-sm text-muted-foreground">
                    <T>
                      First, confirm with{" "}
                      <Var>{providerLabel(reauthProvider() ?? "")}</Var>.
                    </T>
                  </p>
                </Show>
              }
            >
              <PasswordInput
                id="github-link-current-password"
                label={t(msg("Current password"))}
                placeholder={t(msg("Your current password"))}
                value={password()}
                onInput={(event) => setPassword(event.currentTarget.value)}
                showPassword={showPassword()}
                togglePasswordVisibility={() =>
                  setShowPassword(!showPassword())
                }
                autoComplete="current-password"
                required
                disabled={mutation.isPending}
              />
            </Show>
            <Show when={preparedLink()}>
              <p class="text-sm text-muted-foreground">
                <T>
                  Ditto account confirmed. Authorize GitHub to finish linking.
                </T>
              </p>
            </Show>
            <Show when={error()}>
              <p role="alert" class="text-sm text-destructive">
                {error()}
              </p>
            </Show>
            <div class="flex flex-wrap gap-2">
              <Button
                type="submit"
                class="min-h-11"
                disabled={
                  mutation.isPending ||
                  (providers().hasPassword && !preparedLink() && !password())
                }
              >
                <Show when={!mutation.isPending} fallback={<T>Confirming…</T>}>
                  <Show
                    when={action() === "link"}
                    fallback={<T>Confirm and remove sign-in</T>}
                  >
                    <Show
                      when={preparedLink()}
                      fallback={<T>Confirm Ditto account</T>}
                    >
                      <T>Authorize GitHub sign-in</T>
                    </Show>
                  </Show>
                </Show>
              </Button>
              <Button
                type="button"
                variant="ghost"
                class="min-h-11"
                disabled={mutation.isPending}
                onClick={reset}
              >
                <T>Cancel</T>
              </Button>
            </div>
          </form>
        </Show>
      </section>
    </SettingsGroup>
  )
}
