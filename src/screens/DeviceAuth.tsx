import { useNavigate, useSearchParams } from "@solidjs/router"
import {
  CheckCircle,
  Link2,
  Loader2,
  Lock,
  Plus,
  Server,
  TerminalSquare,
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
import {
  type DeviceCodeContext,
  type DeviceCodeIntent,
  deviceIntentWantsEndpoint,
  parseDeviceCodeIntent,
} from "@/api/mcpKeys"
import { ActingAccountChooser } from "@/components/ActingAccountChooser"
import { Badge } from "@/components/ui/badge"
import { ViewPlansButton } from "@/components/billing/ViewPlansButton"
import { Button } from "@/components/ui/button"
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card"
import { Input } from "@/components/ui/input"
import { Switch as Toggle } from "@/components/ui/switch"
import {
  useCreateInferenceEndpoint,
  useInferenceEndpoints,
} from "@/hooks/useInferenceEndpoints"
import {
  useChatAppChoices,
  useDeviceCodeContext,
  useVerifyDeviceCode,
} from "@/hooks/useMCPKeys"
import { usePlanTierName } from "@/hooks/usePlanTierName"
import { msg, T, useT, Var } from "@/i18n"
import { queryData } from "@/lib/queryData"
import { cn } from "@/lib/utils"

type VerifyState = "idle" | "verifying" | "success" | "error"

/** Plan tier that unlocks unlimited endpoints (mirrors backend plan_limits). */
const UNLIMITED_ENDPOINTS_TIER = 3

const HARNESS_LABEL: Record<DeviceCodeIntent, string> = {
  login: "Ditto CLI",
  claude: "Claude Code",
  codex: "Codex",
  mcp_link: "Ditto MCP",
  mcp_inbox_recovery: "Ditto MCP",
  keys: "Ditto CLI",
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
 *
 * When the command named one (`heyditto claude --endpoint ditto-dev`) the CLI
 * adds `&endpoint=<slug>`, and the page shows only that endpoint, locked in:
 * the terminal launches against it whatever is picked here, so offering the
 * list would only invite a choice that gets ignored.
 *
 * `intent=mcp_link` is not the CLI: an MCP connection's `link_account` tool
 * sends the user here to approve the account it should add. The stored
 * hostname names that connection ("the Ditto MCP connection of @alice"), and
 * the new link is picked up on the connection's next tool call.
 */
export default function DeviceAuth() {
  const t = useT()
  const navigate = useNavigate()
  const [searchParams] = useSearchParams<{
    code?: string
    intent?: string
    client?: string
    host?: string
    endpoint?: string
  }>()
  const verifyMutation = useVerifyDeviceCode()

  const [userCode, setUserCode] = createSignal("")
  // The code a link filled in, until the person empties the field: changing
  // one character of it is not typing the code.
  const [linkedCode, setLinkedCode] = createSignal("")
  // What the backend said about a linked code that turned out to be an account
  // link. Kept after its code is cleared, so that the page does not go back to
  // what the link's own query says.
  const [refusedLink, setRefusedLink] = createSignal<Pick<
    DeviceCodeContext,
    | "user_code"
    | "intent"
    | "hostname"
    | "wants_endpoint"
    | "client_unverified"
    | "network_mismatch"
  > | null>(null)
  const [verifyState, setVerifyState] = createSignal<VerifyState>("idle")
  const [errorMessage, setErrorMessage] = createSignal("")
  const [selectedEndpointId, setSelectedEndpointId] = createSignal("")
  const [setAsDefault, setSetAsDefault] = createSignal(true)

  // Auto-fill from URL params if provided (e.g., /device?code=ABCD-1234).
  // Never prefill for intent=mcp_link (P2-7 / DITTO-3914): require manual
  // entry so a phished link cannot attach a victim's account in one click.
  createEffect(
    () =>
      [
        firstString(searchParams.code),
        firstString(searchParams.intent),
      ] as const,
    ([code, rawIntent]) => {
      const linked = formatUserCode(code)
      if (
        linked.length === 9 &&
        parseDeviceCodeIntent(rawIntent) !== "mcp_link"
      ) {
        setLinkedCode(linked)
        setUserCode(linked)
      }
    }
  )

  const context = useDeviceCodeContext(userCode)

  // The link's own intent is only a claim. When the backend says the code is an
  // account link, the person has to type it, whatever the link said.
  createEffect(
    () => {
      const stored = queryData(context)
      if (!stored || !linkedCode()) return null
      if (parseDeviceCodeIntent(stored.intent) !== "mcp_link") return null
      return {
        user_code: stored.user_code,
        intent: stored.intent,
        hostname: stored.hostname,
        wants_endpoint: stored.wants_endpoint,
        client_unverified: stored.client_unverified,
        network_mismatch: stored.network_mismatch,
      }
    },
    (refused) => {
      if (!refused) return
      setRefusedLink(refused)
      setLinkedCode("")
      setUserCode("")
    }
  )

  // Query params paint the first frame; the stored context wins once loaded.
  // A refused link's stays while its code is typed, not for another code.
  const details = createMemo(() => {
    const refused = refusedLink()
    const typed = userCode()
    const otherCode =
      typed.length === 9 && typed !== formatUserCode(refused?.user_code ?? "")
    return queryData(context) ?? (otherCode ? null : refused)
  })
  const intent = createMemo<DeviceCodeIntent>(() =>
    parseDeviceCodeIntent(details()?.intent ?? firstString(searchParams.intent))
  )
  const wantsEndpoint = createMemo(
    () => details()?.wants_endpoint ?? deviceIntentWantsEndpoint(intent())
  )
  const accountLink = createMemo(() => intent() === "mcp_link")
  // An account link names the connection it joins, so only the backend may.
  const hostname = createMemo(() => {
    const stored = details()
    if (stored) return stored.hostname
    return accountLink() ? "" : firstString(searchParams.host)
  })
  const inboxRecovery = createMemo(() => intent() === "mcp_inbox_recovery")
  // Whether this account may give MCP connections its connected chats
  // (DITTO-2804): a link never includes them until the person picks apps.
  const chatChoices = useChatAppChoices(() => accountLink())
  const linkMayReadChats = () =>
    accountLink() && queryData(chatChoices)?.enabled === true
  // A login that may also manage the account's provider keys (`keys`).
  const keyAccess = createMemo(() => intent() === "keys")
  const harnessLabel = createMemo(() => HARNESS_LABEL[intent()])
  const expiresInMinutes = createMemo(() =>
    Math.max(1, Math.ceil((queryData(context)?.expires_in ?? 0) / 60))
  )
  const codeUnusable = createMemo(() => {
    const status = queryData(context)?.status
    return status !== undefined && status !== "pending"
  })

  const endpoints = useInferenceEndpoints()
  const createEndpoint = useCreateInferenceEndpoint()
  const unlimitedTierName = usePlanTierName(UNLIMITED_ENDPOINTS_TIER)
  const endpointList = createMemo(() => queryData(endpoints)?.endpoints ?? [])
  const endpointLimit = createMemo(
    () => queryData(endpoints)?.limit ?? INFERENCE_UNLIMITED
  )
  const atLimit = createMemo(
    () =>
      endpointLimit() !== INFERENCE_UNLIMITED &&
      endpointList().length >= endpointLimit()
  )
  const selectable = (endpoint: InferenceEndpoint) =>
    isInferenceEndpointActive(endpoint)

  // The endpoint the CLI command named, matched by slug (or id).
  const requestedEndpoint = createMemo(() =>
    firstString(searchParams.endpoint).trim()
  )
  const lockedEndpoint = createMemo(() => {
    const wanted = requestedEndpoint()
    if (!wanted) return undefined
    return endpointList().find((e) => e.slug === wanted || e.id === wanted)
  })

  // Preselect the first usable endpoint; keep a newly created one selected.
  // A requested endpoint is the only candidate, and nothing when unusable.
  createEffect(
    () => {
      if (!wantsEndpoint()) return undefined
      if (requestedEndpoint()) {
        const locked = lockedEndpoint()
        return locked && selectable(locked) ? locked.id : ""
      }
      const list = endpointList()
      const current = selectedEndpointId()
      if (current && list.some((e) => e.id === current && selectable(e)))
        return current
      return list.find(selectable)?.id ?? ""
    },
    (selected) => {
      if (selected !== undefined) setSelectedEndpointId(selected)
    }
  )

  const createNow = () => {
    void createEndpoint
      .mutate({})
      .then((created) => {
        setSelectedEndpointId(created.id)
      })
      .catch(() => {})
  }

  const handleInputChange = (
    e: Event & { currentTarget: HTMLInputElement }
  ) => {
    const typed = formatUserCode(e.currentTarget.value)
    if (!typed) setLinkedCode("")
    setUserCode(typed)
  }

  const canSubmit = createMemo(() => {
    if (userCode().length < 9 || verifyState() === "verifying") return false
    // Nothing is approved before the backend has said what this code is for.
    if (!context.isSuccess || codeUnusable()) return false
    if (formatUserCode(queryData(context)?.user_code ?? "") !== userCode())
      return false
    if (accountLink() && linkedCode()) return false
    if (
      inboxRecovery() &&
      (!queryData(context)?.previous_inbox ||
        !queryData(context)?.current_inbox)
    )
      return false
    if (wantsEndpoint() && !selectedEndpointId()) return false
    return true
  })

  const handleSubmit = async (e: Event) => {
    e.preventDefault()
    if (!canSubmit()) return

    setVerifyState("verifying")
    setErrorMessage("")

    try {
      const recovery = queryData(context)
      await verifyMutation.mutate({
        userCode: userCode().trim(),
        // What this page showed, so the backend can refuse a different request.
        confirmedIntent: intent(),
        ...(inboxRecovery() &&
        recovery?.previous_inbox &&
        recovery.current_inbox
          ? {
              inboxRecovery: {
                previousAddress: recovery.previous_inbox.address,
                currentAddress: recovery.current_inbox.address,
              },
            }
          : {}),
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
    // #root clips overflow, so the page owns its scroll container; m-auto
    // centres the card without clipping its top once it outgrows the screen.
    <div class="flex h-dvh w-full flex-col overflow-y-auto overscroll-contain px-4 py-4 sm:py-8">
      <Card class="m-auto w-full max-w-lg shrink-0">
        <CardHeader class="text-center">
          <div class="flex justify-center mb-4">
            <div class="h-16 w-16 rounded-full bg-primary/10 flex items-center justify-center">
              <Show
                when={accountLink()}
                fallback={<TerminalSquare class="h-8 w-8 text-primary" />}
              >
                <Link2 class="h-8 w-8 text-primary" />
              </Show>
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
              <Match when={accountLink()}>
                <T>Link a Ditto account</T>
              </Match>
              <Match when={inboxRecovery()}>
                <T>Reconnect an inbox</T>
              </Match>
              <Match when={keyAccess()}>
                <T>Sign in with access to your provider keys</T>
              </Match>
            </Switch>
          </CardTitle>
          <p class="text-sm text-muted-foreground mt-2">
            <Switch
              fallback={
                <>
                  <Show
                    when={hostname()}
                    fallback={
                      <Show
                        when={wantsEndpoint()}
                        fallback={
                          <T>
                            Confirm the code shown in your terminal to sign the
                            CLI in to Ditto.
                          </T>
                        }
                      >
                        <T>
                          Confirm the code from your terminal and pick the
                          endpoint <Var>{harnessLabel()}</Var> should run on.
                        </T>
                      </Show>
                    }
                  >
                    <Show
                      when={wantsEndpoint()}
                      fallback={
                        <T>
                          Confirm the code from <Var>{hostname()}</Var> to sign
                          the CLI in to Ditto.
                        </T>
                      }
                    >
                      <T>
                        Confirm the code from <Var>{hostname()}</Var> and pick
                        the endpoint <Var>{harnessLabel()}</Var> should run on.
                      </T>
                    </Show>
                  </Show>
                </>
              }
            >
              <Match when={accountLink()}>
                <Show
                  when={hostname()}
                  fallback={
                    <T>
                      Approve to add the account below to your Ditto MCP
                      connection.
                    </T>
                  }
                >
                  <T>
                    Approve to add the account below to <Var>{hostname()}</Var>.
                  </T>
                </Show>
              </Match>
              <Match when={inboxRecovery()}>
                <T>
                  Review the two connections before reconnecting this inbox.
                </T>
              </Match>
              <Match when={wantsEndpoint() && requestedEndpoint()}>
                <T>
                  Confirm the code from your terminal to run{" "}
                  <Var>{harnessLabel()}</Var> on{" "}
                  <Var>{requestedEndpoint()}</Var>.
                </T>
              </Match>
            </Switch>
          </p>
        </CardHeader>
        <CardContent>
          <Show
            when={verifyState() === "idle" || verifyState() === "verifying"}
          >
            {/* Which signed-in account the CLI will be connected to. Endpoints
                are per account: the endpoint query re-keys on the active user
                and the selection resets on switch. */}
            <ActingAccountChooser
              id="device"
              class="mb-6"
              heading={
                <Show when={accountLink()} fallback={<T>Connecting as</T>}>
                  <T>Account to link</T>
                </Show>
              }
              disabled={verifyState() === "verifying"}
              onSwitched={() => setSelectedEndpointId("")}
            />
            <Show when={keyAccess()}>
              <div
                class="-mt-3 mb-6 flex gap-2 rounded-md border bg-muted/40 p-3 text-xs text-muted-foreground"
                data-testid="device-key-access"
              >
                <Lock class="mt-0.5 h-4 w-4 shrink-0" aria-hidden="true" />
                <p>
                  <T>
                    This sign-in can also save, replace, turn off and remove the
                    AI provider keys in your Ditto account (GM, OpenRouter,
                    OpenAI and others). It can't read them back. Approve only if
                    you started it.
                  </T>
                </p>
              </div>
            </Show>
            <Show when={accountLink()}>
              <div
                class="-mt-3 mb-6 flex gap-2 rounded-md border border-amber-500/40 bg-amber-500/10 p-3 text-xs text-foreground"
                data-testid="device-account-link-warning"
              >
                <Lock
                  class="mt-0.5 h-4 w-4 shrink-0 text-amber-600 dark:text-amber-400"
                  aria-hidden="true"
                />
                <p>
                  <T>
                    Warning: another Ditto account's MCP connection will be able
                    to read your memories and act in this account, within the
                    connection's permissions. Only enter the code and approve if
                    you started this link yourself. Pick an account other than
                    the one the connection already uses.
                  </T>
                </p>
              </div>
            </Show>
            <Show
              when={details()?.network_mismatch || details()?.client_unverified}
            >
              <div
                class="-mt-3 mb-6 flex gap-2 rounded-md border border-amber-500/40 bg-amber-500/10 p-3 text-xs text-foreground"
                data-testid="device-unverified-client-warning"
              >
                <Lock
                  class="mt-0.5 h-4 w-4 shrink-0 text-amber-600 dark:text-amber-400"
                  aria-hidden="true"
                />
                <p>
                  <Show
                    when={details()?.network_mismatch}
                    fallback={
                      <T>
                        The client name and hostname shown above are
                        self-reported and unverified. Approve only if you
                        requested this code yourself.
                      </T>
                    }
                  >
                    <T>
                      This sign-in code was requested from a different network
                      than your browser, and the client name/hostname are
                      unverified. Do not approve if someone sent you this link.
                    </T>
                  </Show>
                </p>
              </div>
            </Show>
            <Show when={linkMayReadChats()}>
              <p
                class="-mt-3 mb-6 text-xs text-muted-foreground"
                data-testid="device-link-chat-disclosure"
              >
                <T>
                  Your connected chats (Telegram, Slack) are not included. After
                  you approve, you can let this connection read chosen chat apps
                  in Settings → Agents; it can't send messages for you.
                </T>
              </p>
            </Show>
            <Show when={inboxRecovery() && context.isLoading}>
              <p class="mb-6 text-sm text-muted-foreground" role="status">
                <T>Loading inbox details…</T>
              </p>
            </Show>
            <Show when={context.isError}>
              <div class="mb-6 space-y-2 text-sm" role="alert">
                <p class="text-destructive">
                  <Show
                    when={inboxRecovery()}
                    fallback={
                      <T>The code may have expired. Please try again.</T>
                    }
                  >
                    <T>
                      Could not load the inbox details. Check that you are
                      signed in to the right Ditto account, then try again.
                    </T>
                  </Show>
                </p>
                <Button
                  type="button"
                  variant="outline"
                  onClick={() => void context.refetch()}
                >
                  <T>Try again</T>
                </Button>
              </div>
            </Show>
            <Show
              when={
                inboxRecovery() &&
                context.isSuccess &&
                (!queryData(context)?.previous_inbox ||
                  !queryData(context)?.current_inbox)
              }
            >
              <p class="mb-6 text-sm text-destructive" role="alert">
                <T>
                  The connection details are incomplete. Ask your agent to
                  restart inbox recovery.
                </T>
              </p>
            </Show>
            <Show
              when={
                inboxRecovery() &&
                queryData(context)?.previous_inbox &&
                queryData(context)?.current_inbox
              }
            >
              <div
                class="mb-6 space-y-3 rounded-lg border p-4 text-sm"
                data-testid="inbox-recovery-details"
              >
                <div>
                  <p class="font-medium">
                    <T>Previous inbox</T>
                  </p>
                  <p>{queryData(context)?.previous_inbox?.name}</p>
                  <code class="break-all text-xs">
                    {queryData(context)?.previous_inbox?.address}
                  </code>
                </div>
                <div>
                  <p class="font-medium">
                    <T>Current connection</T>
                  </p>
                  <p>{queryData(context)?.current_inbox?.name}</p>
                  <code class="break-all text-xs">
                    {queryData(context)?.current_inbox?.address}
                  </code>
                </div>
                <p class="text-muted-foreground">
                  <T>
                    The current connection can read retained messages and
                    receive future messages sent to the previous inbox. The
                    previous connection will lose access.
                  </T>
                </p>
              </div>
            </Show>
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
                    <Switch fallback={<T>Connected</T>}>
                      <Match when={accountLink()}>
                        <T>Account linked</T>
                      </Match>
                      <Match when={inboxRecovery()}>
                        <T>Inbox reconnected</T>
                      </Match>
                    </Switch>
                  </h3>
                  <p class="text-sm text-muted-foreground mt-1">
                    <Switch
                      fallback={
                        <T>
                          The Ditto CLI is signed in. Head back to your
                          terminal; you can close this page.
                        </T>
                      }
                    >
                      <Match when={accountLink()}>
                        <T>
                          The connection picks this account up on its next Ditto
                          tool call. You can close this page.
                        </T>
                      </Match>
                      <Match when={inboxRecovery()}>
                        <T>
                          Return to your agent and ask it to check its inbox
                          again.
                        </T>
                      </Match>
                      <Match when={wantsEndpoint()}>
                        <T>
                          <Var>{harnessLabel()}</Var> is launching in your
                          terminal. You can close this page.
                        </T>
                      </Match>
                    </Switch>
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
                    <T>Verification failed</T>
                  </h3>
                  <p class="text-sm text-muted-foreground mt-1">
                    {errorMessage() ||
                      t(msg("The code may have expired. Please try again."))}
                  </p>
                </div>
                <Button
                  onClick={() => {
                    setVerifyState("idle")
                    setLinkedCode("")
                    setUserCode("")
                    setErrorMessage("")
                  }}
                  class="w-full"
                >
                  <T>Try again</T>
                </Button>
              </div>
            </Match>

            {/* Input State (idle or verifying) */}
            <Match
              when={verifyState() === "idle" || verifyState() === "verifying"}
            >
              <form onSubmit={handleSubmit} class="space-y-6">
                <div class="space-y-2">
                  <label for="device-code" class="block text-sm font-medium">
                    <T>Device code</T>
                  </label>
                  <Input
                    id="device-code"
                    type="text"
                    placeholder="ABCD-1234"
                    value={userCode()}
                    onInput={handleInputChange}
                    maxlength={9}
                    class="text-center text-2xl tracking-[0.3em] font-mono h-14 uppercase"
                    autocomplete="off"
                    autofocus={!userCode()}
                    aria-label={t(msg("Device verification code"))}
                  />
                  <p class="text-xs text-muted-foreground text-center">
                    <Switch fallback={<T>This code expires in 10 minutes</T>}>
                      <Match when={codeUnusable()}>
                        <span class="text-destructive">
                          <Show
                            when={accountLink()}
                            fallback={
                              <T>
                                This code was already used or has expired. Run
                                the command again for a fresh one.
                              </T>
                            }
                          >
                            <T>
                              This code was already used or has expired. Ask
                              your agent to call link_account again for a fresh
                              one.
                            </T>
                          </Show>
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
                      <Show when={!requestedEndpoint()}>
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
                      </Show>
                    </div>
                    <Show
                      when={!requestedEndpoint()}
                      fallback={
                        <Switch
                          fallback={
                            <p class="text-sm text-destructive">
                              <T>
                                This account has no endpoint named{" "}
                                <Var>{requestedEndpoint()}</Var>. Switch
                                accounts above, or run the command again with
                                another --endpoint.
                              </T>
                            </p>
                          }
                        >
                          <Match when={endpoints.isPending}>
                            <p class="text-sm text-muted-foreground">
                              <T>Loading endpoints…</T>
                            </p>
                          </Match>
                          <Match when={endpoints.isError}>
                            <p class="text-sm text-destructive">
                              <T>Failed to load endpoints</T>
                            </p>
                          </Match>
                          <Match when={lockedEndpoint()}>
                            {(endpoint) => (
                              <div
                                class="rounded-lg border border-primary bg-primary/5 px-3 py-2.5"
                                data-testid="locked-endpoint"
                              >
                                <EndpointDetails
                                  endpoint={endpoint()}
                                  disabled={!selectable(endpoint())}
                                  fallbackTierName={unlimitedTierName()}
                                />
                                <p class="mt-2 flex items-center gap-1.5 text-xs text-muted-foreground">
                                  <Lock class="h-3 w-3 shrink-0" />
                                  <T>Set by the command in your terminal.</T>
                                </p>
                              </div>
                            )}
                          </Match>
                        </Switch>
                      }
                    >
                      <p class="text-xs text-muted-foreground">
                        <T>
                          An endpoint is the Ditto agent your coding session
                          runs through: it carries memory, tools and a spend
                          limit.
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
                        <ViewPlansButton
                          leave={() => navigate("/settings/usage")}
                        />
                      </Show>
                      <Switch>
                        <Match when={endpoints.isPending}>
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
                                    aria-checked={selected() ? "true" : "false"}
                                    aria-disabled={
                                      disabled() ? "true" : "false"
                                    }
                                    disabled={disabled()}
                                    onClick={() => {
                                      setSelectedEndpointId(endpoint.id)
                                    }}
                                    class={cn(
                                      "w-full rounded-lg border px-3 py-2.5 text-left transition-colors",
                                      selected()
                                        ? "border-primary bg-primary/5"
                                        : "border-border bg-card hover:bg-accent/40",
                                      disabled() &&
                                        "cursor-not-allowed opacity-60 hover:bg-card"
                                    )}
                                  >
                                    <EndpointDetails
                                      endpoint={endpoint}
                                      disabled={disabled()}
                                      fallbackTierName={unlimitedTierName()}
                                    />
                                  </button>
                                )
                              }}
                            </For>
                          </div>
                        </Match>
                      </Switch>
                    </Show>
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
                      <Switch fallback={<T>Authorize</T>}>
                        <Match when={accountLink()}>
                          <T>Link account</T>
                        </Match>
                        <Match when={inboxRecovery()}>
                          <T>Reconnect inbox</T>
                        </Match>
                        <Match when={wantsEndpoint()}>
                          <T>Connect</T>
                        </Match>
                      </Switch>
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

function EndpointDetails(props: {
  endpoint: InferenceEndpoint
  disabled: boolean
  fallbackTierName: string
}) {
  const t = useT()
  return (
    <>
      <div class="flex flex-wrap items-center gap-2">
        <Server class="h-3.5 w-3.5 shrink-0 text-muted-foreground" />
        <code class="text-sm font-medium">{props.endpoint.slug}</code>
        <Show when={props.endpoint.name !== props.endpoint.slug}>
          <span class="truncate text-xs text-muted-foreground">
            {props.endpoint.name}
          </span>
        </Show>
        <Show when={props.disabled}>
          <Badge variant="destructive" class="ml-auto shrink-0">
            <T>
              Waiting for{" "}
              <Var>
                {props.endpoint.activation?.requiredTierName ||
                  props.fallbackTierName}
              </Var>
            </T>
          </Badge>
        </Show>
      </div>
      <div class="mt-1 flex flex-wrap items-center gap-1.5 text-xs text-muted-foreground">
        <Badge variant="outline">{props.endpoint.model}</Badge>
        <Badge variant="secondary">
          {props.endpoint.spendLimitTokens
            ? `${props.endpoint.spentTokens.toLocaleString()} / ${props.endpoint.spendLimitTokens.toLocaleString()}`
            : t(msg("no spending limit"))}
        </Badge>
      </div>
    </>
  )
}
