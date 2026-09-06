import { useLocation, useNavigate, useSearchParams } from "@solidjs/router"
import {
  CheckCircle,
  ChevronDown,
  Loader2,
  Plus,
  Server,
  TerminalSquare,
  UserPlus,
  XCircle,
} from "lucide-solid"
import {
  createEffect,
  createMemo,
  createSignal,
  For,
  Match,
  Show,
  Switch,
} from "solid-js"
import {
  INFERENCE_UNLIMITED,
  type InferenceEndpoint,
  isInferenceEndpointActive,
} from "@/api/inferenceEndpoints"
import { type DeviceCodeIntent, parseDeviceCodeIntent } from "@/api/mcpKeys"
import {
  AccountAvatar,
  accountDetail,
  type AccountIdentity,
  accountLabel,
} from "@/components/AccountIdentity"
import { Badge } from "@/components/ui/badge"
import { Button } from "@/components/ui/button"
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card"
import { Input } from "@/components/ui/input"
import { Switch as Toggle } from "@/components/ui/switch"
import { useAuth } from "@/hooks/useAuth"
import {
  useCreateInferenceEndpoint,
  useInferenceEndpoints,
} from "@/hooks/useInferenceEndpoints"
import { useDeviceCodeContext, useVerifyDeviceCode } from "@/hooks/useMCPKeys"
import { usePlanTierName } from "@/hooks/usePlanTierName"
import { msg, T, useT, Var } from "@/i18n"
import { cn } from "@/lib/utils"

type VerifyState = "idle" | "verifying" | "success" | "error"

/** Plan tier that unlocks unlimited endpoints (mirrors backend plan_limits). */
const UNLIMITED_ENDPOINTS_TIER = 3

const HARNESS_LABEL: Record<DeviceCodeIntent, string> = {
  login: "Ditto CLI",
  claude: "Claude Code",
  codex: "Codex",
}

export function formatUserCode(input: string): string {
  // Remove non-alphanumeric chars except dashes
  const cleaned = input.toUpperCase().replace(/[^A-Z0-9]/g, "")
  // Auto-insert dash after 4 chars
  if (cleaned.length > 4) {
    return cleaned.slice(0, 4) + "-" + cleaned.slice(4, 8)
  }
  return cleaned
}

function firstString(value: string | string[] | undefined): string {
  if (Array.isArray(value)) return value[0] ?? ""
  return typeof value === "string" ? value : ""
}

/**
 * Browser half of the CLI device flow (FUNNEL-CONTRACT §1/§4).
 *
 * The CLI opens /device?code=XXXX-XXXX&intent=claude&client=heyditto-cli&host=…
 * The backend also stores that context on the code, so once a full code is
 * present we load it and render "Connect Claude Code on <host>". For coding
 * harnesses the page adds an endpoint step: the user picks (or creates) the
 * inference endpoint the CLI should launch against and can mark it as the
 * CLI's default, so the terminal never asks "1 or 2?".
 */
export default function DeviceAuth() {
  const t = useT()
  const navigate = useNavigate()
  const location = useLocation()
  const { user, accountSessions, activeAccountID, addAccount, switchAccount } =
    useAuth()
  const [searchParams] = useSearchParams<{
    code?: string
    intent?: string
    client?: string
    host?: string
  }>()
  const verifyMutation = useVerifyDeviceCode()

  const [userCode, setUserCode] = createSignal("")
  const [verifyState, setVerifyState] = createSignal<VerifyState>("idle")
  const [errorMessage, setErrorMessage] = createSignal("")
  const [selectedEndpointId, setSelectedEndpointId] = createSignal("")
  const [setAsDefault, setSetAsDefault] = createSignal(true)
  const [accountChooserOpen, setAccountChooserOpen] = createSignal(false)
  const [switchingAccountID, setSwitchingAccountID] = createSignal<
    string | null
  >(null)
  const [addingAccount, setAddingAccount] = createSignal(false)
  const [accountError, setAccountError] = createSignal("")

  // Auto-fill from URL params if provided (e.g., /device?code=ABCD-1234)
  createEffect(() => {
    const code = firstString(searchParams.code)
    if (code) setUserCode(formatUserCode(code))
  })

  const context = useDeviceCodeContext(userCode)

  // Query params paint the first frame; the stored context wins once loaded.
  const intent = createMemo<DeviceCodeIntent>(() =>
    parseDeviceCodeIntent(
      context.data?.intent ?? firstString(searchParams.intent)
    )
  )
  const hostname = createMemo(
    () => context.data?.hostname || firstString(searchParams.host)
  )
  const wantsEndpoint = createMemo(
    () => context.data?.wants_endpoint ?? intent() !== "login"
  )
  const harnessLabel = createMemo(() => HARNESS_LABEL[intent()])
  const expiresInMinutes = createMemo(() =>
    Math.max(1, Math.ceil((context.data?.expires_in ?? 0) / 60))
  )
  const codeUnusable = createMemo(() => {
    const status = context.data?.status
    return status !== undefined && status !== "pending"
  })

  const endpoints = useInferenceEndpoints()
  const createEndpoint = useCreateInferenceEndpoint()
  const unlimitedTierName = usePlanTierName(UNLIMITED_ENDPOINTS_TIER)
  const endpointList = createMemo(() => endpoints.data?.endpoints ?? [])
  const endpointLimit = createMemo(
    () => endpoints.data?.limit ?? INFERENCE_UNLIMITED
  )
  const atLimit = createMemo(
    () =>
      endpointLimit() !== INFERENCE_UNLIMITED &&
      endpointList().length >= endpointLimit()
  )
  const selectable = (endpoint: InferenceEndpoint) =>
    isInferenceEndpointActive(endpoint)

  // Preselect the first usable endpoint; keep a newly created one selected.
  createEffect(() => {
    if (!wantsEndpoint()) return
    const list = endpointList()
    const current = selectedEndpointId()
    if (current && list.some((e) => e.id === current && selectable(e))) return
    const first = list.find(selectable)
    setSelectedEndpointId(first?.id ?? "")
  })

  const createNow = () =>
    createEndpoint.mutate(
      {},
      { onSuccess: (created) => setSelectedEndpointId(created.id) }
    )

  // Which signed-in account the CLI will be connected to. Browsers often hold
  // several Ditto accounts (see useAuth); endpoints are per account, so the
  // query below re-keys on the active user and the selection resets on switch.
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
    accountChangePending() || verifyState() === "verifying"

  const changeAccount = async (accountID: string) => {
    if (accountControlsDisabled()) return
    setAccountError("")
    setSwitchingAccountID(accountID)
    try {
      await switchAccount(accountID)
      setSelectedEndpointId("")
      setAccountChooserOpen(false)
    } catch (error) {
      console.error("Unable to switch accounts for the CLI device flow:", error)
      setAccountError(t(msg("Couldn't switch accounts. Please try again.")))
    } finally {
      setSwitchingAccountID(null)
    }
  }

  const useAnotherAccount = async () => {
    if (accountControlsDisabled()) return
    const devicePath = `${location.pathname}${location.search}${location.hash}`
    setAccountError("")
    setAddingAccount(true)
    try {
      await addAccount()
      navigate(`/login?redirect=${encodeURIComponent(devicePath)}`)
    } catch (error) {
      console.error("Unable to add an account for the CLI device flow:", error)
      setAccountError(t(msg("Couldn't start sign-in. Please try again.")))
      setAddingAccount(false)
    }
  }

  const handleInputChange = (
    e: Event & { currentTarget: HTMLInputElement }
  ) => {
    setUserCode(formatUserCode(e.currentTarget.value))
  }

  const canSubmit = createMemo(() => {
    if (userCode().length < 9 || verifyState() === "verifying") return false
    if (codeUnusable()) return false
    if (wantsEndpoint() && !selectedEndpointId()) return false
    return true
  })

  const handleSubmit = async (e: Event) => {
    e.preventDefault()
    if (!canSubmit()) return

    setVerifyState("verifying")
    setErrorMessage("")

    try {
      await verifyMutation.mutateAsync({
        userCode: userCode().trim(),
        ...(wantsEndpoint() && selectedEndpointId()
          ? { endpointId: selectedEndpointId(), setDefault: setAsDefault() }
          : {}),
      })
      setVerifyState("success")
    } catch (err) {
      setVerifyState("error")
      setErrorMessage(
        err instanceof Error
          ? err.message
          : t(msg("Failed to verify device code"))
      )
    }
  }

  const handleGoHome = () => navigate("/")

  return (
    <div class="flex items-center justify-center min-h-[80vh] px-4 py-8">
      <Card class="w-full max-w-lg">
        <CardHeader class="text-center">
          <div class="flex justify-center mb-4">
            <div class="h-16 w-16 rounded-full bg-primary/10 flex items-center justify-center">
              <TerminalSquare class="h-8 w-8 text-primary" />
            </div>
          </div>
          <CardTitle class="text-2xl" role="heading" aria-level={1}>
            <Switch fallback={<T>Sign in the Ditto CLI</T>}>
              <Match when={intent() === "claude"}>
                <T>Connect Claude Code</T>
              </Match>
              <Match when={intent() === "codex"}>
                <T>Connect Codex</T>
              </Match>
            </Switch>
          </CardTitle>
          <p class="text-sm text-muted-foreground mt-2">
            <Show
              when={hostname()}
              fallback={
                <Show
                  when={wantsEndpoint()}
                  fallback={
                    <T>
                      Confirm the code shown in your terminal to sign the CLI in
                      to Ditto.
                    </T>
                  }
                >
                  <T>
                    Confirm the code from your terminal and pick the endpoint{" "}
                    <Var>{harnessLabel()}</Var> should run on.
                  </T>
                </Show>
              }
            >
              <Show
                when={wantsEndpoint()}
                fallback={
                  <T>
                    Confirm the code from <Var>{hostname()}</Var> to sign the
                    CLI in to Ditto.
                  </T>
                }
              >
                <T>
                  Confirm the code from <Var>{hostname()}</Var> and pick the
                  endpoint <Var>{harnessLabel()}</Var> should run on.
                </T>
              </Show>
            </Show>
          </p>
        </CardHeader>
        <CardContent>
          <Show
            when={
              (verifyState() === "idle" || verifyState() === "verifying") &&
              activeAccount()
            }
          >
            {(account) => (
              <section
                class="mb-6 border-y border-border py-3"
                aria-labelledby="device-account-heading"
              >
                <div class="flex items-center gap-3">
                  <AccountAvatar account={account()} class="h-10 w-10" />
                  <div class="min-w-0 flex-1">
                    <p
                      id="device-account-heading"
                      class="text-xs font-medium text-muted-foreground"
                    >
                      <T>Connecting as</T>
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
                    aria-controls="device-account-chooser"
                    disabled={accountControlsDisabled()}
                    onClick={() => setAccountChooserOpen((isOpen) => !isOpen)}
                  >
                    <T>Switch account</T>
                    <ChevronDown
                      class="h-4 w-4 transition-transform duration-200"
                      classList={{ "rotate-180": accountChooserOpen() }}
                    />
                  </Button>
                </div>

                <Show when={accountChooserOpen()}>
                  <div
                    id="device-account-chooser"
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
            {/* Success State */}
            <Match when={verifyState() === "success"}>
              <div class="text-center space-y-4 py-4">
                <div class="flex justify-center">
                  <CheckCircle class="h-16 w-16 text-green-500" />
                </div>
                <div>
                  <h3 class="text-lg font-semibold">
                    <T>Connected</T>
                  </h3>
                  <p class="text-sm text-muted-foreground mt-1">
                    <Show
                      when={wantsEndpoint()}
                      fallback={
                        <T>
                          The Ditto CLI is signed in. Head back to your
                          terminal; you can close this page.
                        </T>
                      }
                    >
                      <T>
                        <Var>{harnessLabel()}</Var> is launching in your
                        terminal. You can close this page.
                      </T>
                    </Show>
                  </p>
                </div>
                <Button onClick={handleGoHome} class="w-full">
                  <T>Go to Ditto</T>
                </Button>
              </div>
            </Match>

            {/* Error State */}
            <Match when={verifyState() === "error"}>
              <div class="text-center space-y-4 py-4">
                <div class="flex justify-center">
                  <XCircle class="h-16 w-16 text-destructive" />
                </div>
                <div>
                  <h3 class="text-lg font-semibold">
                    <T>Verification Failed</T>
                  </h3>
                  <p class="text-sm text-muted-foreground mt-1">
                    {errorMessage() ||
                      t(msg("The code may have expired. Please try again."))}
                  </p>
                </div>
                <Button
                  onClick={() => {
                    setVerifyState("idle")
                    setUserCode("")
                    setErrorMessage("")
                  }}
                  class="w-full"
                >
                  <T>Try Again</T>
                </Button>
              </div>
            </Match>

            {/* Input State (idle or verifying) */}
            <Match
              when={verifyState() === "idle" || verifyState() === "verifying"}
            >
              <form onSubmit={handleSubmit} class="space-y-6">
                <div class="space-y-2">
                  <label for="device-code" class="text-sm font-medium">
                    <T>Device Code</T>
                  </label>
                  <Input
                    id="device-code"
                    type="text"
                    placeholder="ABCD-1234"
                    value={userCode()}
                    onInput={handleInputChange}
                    maxLength={9}
                    class="text-center text-2xl tracking-[0.3em] font-mono h-14 uppercase"
                    autocomplete="off"
                    autofocus={!userCode()}
                    aria-label={t(msg("Device verification code"))}
                  />
                  <p class="text-xs text-muted-foreground text-center">
                    <Switch fallback={<T>This code expires in 10 minutes</T>}>
                      <Match when={codeUnusable()}>
                        <span class="text-destructive">
                          <T>
                            This code was already used or has expired. Run the
                            command again for a fresh one.
                          </T>
                        </span>
                      </Match>
                      <Match
                        when={context.isSuccess && context.data.expires_in > 0}
                      >
                        <T>
                          This code expires in <Var>{expiresInMinutes()}</Var>{" "}
                          min
                        </T>
                      </Match>
                    </Switch>
                  </p>
                </div>

                <Show when={wantsEndpoint()}>
                  <fieldset class="space-y-3">
                    <div class="flex flex-wrap items-center justify-between gap-2">
                      <legend class="text-sm font-medium">
                        <T>Inference endpoint</T>
                      </legend>
                      <Button
                        type="button"
                        size="sm"
                        variant="outline"
                        disabled={atLimit() || createEndpoint.isPending}
                        onClick={createNow}
                      >
                        <Plus class="mr-1 h-3.5 w-3.5" />
                        {createEndpoint.isPending ? (
                          <T>Creating…</T>
                        ) : (
                          <T>New endpoint</T>
                        )}
                      </Button>
                    </div>
                    <p class="text-xs text-muted-foreground">
                      <T>
                        An endpoint is the Ditto agent your coding session runs
                        through: it carries memory, tools and a spend limit.
                      </T>
                    </p>
                    <Show when={atLimit()}>
                      <p class="text-xs text-muted-foreground">
                        <T>
                          Your plan's endpoint slots are used. Upgrade to{" "}
                          <Var>{unlimitedTierName()}</Var> for unlimited
                          endpoints, or pick an existing one.
                        </T>
                      </p>
                    </Show>
                    <Switch>
                      <Match when={endpoints.isLoading}>
                        <p class="text-sm text-muted-foreground">
                          <T>Loading endpoints…</T>
                        </p>
                      </Match>
                      <Match when={endpoints.isError}>
                        <p class="text-sm text-destructive">
                          <T>Failed to load endpoints</T>
                        </p>
                      </Match>
                      <Match when={endpointList().length === 0}>
                        <p class="text-sm text-muted-foreground">
                          <T>
                            No endpoints yet. Create one now; it starts on GPT
                            Luna with memory on and you can tune it later in
                            Settings.
                          </T>
                        </p>
                      </Match>
                      <Match when={endpointList().length > 0}>
                        <div
                          role="radiogroup"
                          aria-label={t(msg("Inference endpoint"))}
                          class="space-y-2"
                        >
                          <For each={endpointList()}>
                            {(endpoint) => {
                              const selected = () =>
                                selectedEndpointId() === endpoint.id
                              const disabled = () => !selectable(endpoint)
                              return (
                                <button
                                  type="button"
                                  role="radio"
                                  aria-checked={selected()}
                                  aria-disabled={disabled()}
                                  disabled={disabled()}
                                  onClick={() =>
                                    setSelectedEndpointId(endpoint.id)
                                  }
                                  class={cn(
                                    "w-full rounded-lg border px-3 py-2.5 text-left transition-colors",
                                    selected()
                                      ? "border-primary bg-primary/5"
                                      : "border-border bg-card hover:bg-accent/40",
                                    disabled() &&
                                      "cursor-not-allowed opacity-60 hover:bg-card"
                                  )}
                                >
                                  <div class="flex flex-wrap items-center gap-2">
                                    <Server class="h-3.5 w-3.5 shrink-0 text-muted-foreground" />
                                    <code class="text-sm font-medium">
                                      {endpoint.slug}
                                    </code>
                                    <Show
                                      when={endpoint.name !== endpoint.slug}
                                    >
                                      <span class="truncate text-xs text-muted-foreground">
                                        {endpoint.name}
                                      </span>
                                    </Show>
                                    <Show when={disabled()}>
                                      <Badge
                                        variant="destructive"
                                        class="ml-auto shrink-0"
                                      >
                                        <T>
                                          Waiting for{" "}
                                          <Var>
                                            {endpoint.activation
                                              ?.requiredTierName ||
                                              unlimitedTierName()}
                                          </Var>
                                        </T>
                                      </Badge>
                                    </Show>
                                  </div>
                                  <div class="mt-1 flex flex-wrap items-center gap-1.5 text-xs text-muted-foreground">
                                    <Badge variant="outline">
                                      {endpoint.model}
                                    </Badge>
                                    <Badge variant="secondary">
                                      {endpoint.spendLimitTokens
                                        ? `${endpoint.spentTokens.toLocaleString()} / ${endpoint.spendLimitTokens.toLocaleString()}`
                                        : t(msg("no spending limit"))}
                                    </Badge>
                                  </div>
                                </button>
                              )
                            }}
                          </For>
                        </div>
                      </Match>
                    </Switch>
                    <label class="flex items-center justify-between gap-3 rounded-lg border border-border/60 px-3 py-2">
                      <span class="text-sm">
                        <T>Use as the CLI default</T>
                        <span class="block text-xs text-muted-foreground">
                          <T>
                            Future launches skip the picker and use this
                            endpoint.
                          </T>
                        </span>
                      </span>
                      <Toggle
                        checked={setAsDefault()}
                        onChange={setSetAsDefault}
                        aria-label={t(msg("Use as the CLI default"))}
                      />
                    </label>
                  </fieldset>
                </Show>

                <Button type="submit" class="w-full" disabled={!canSubmit()}>
                  <Show
                    when={verifyState() === "verifying"}
                    fallback={
                      <Show when={wantsEndpoint()} fallback={<T>Authorize</T>}>
                        <T>Connect</T>
                      </Show>
                    }
                  >
                    <Loader2 class="h-4 w-4 mr-2 animate-spin" />
                    <T>Connecting...</T>
                  </Show>
                </Button>
              </form>
            </Match>
          </Switch>
        </CardContent>
      </Card>
    </div>
  )
}
