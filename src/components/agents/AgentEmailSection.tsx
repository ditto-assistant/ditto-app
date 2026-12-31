import { useMutation, useQueryClient } from "@tanstack/solid-query"
import {
  type Component,
  createEffect,
  createMemo,
  createSignal,
  For,
  Show,
} from "solid-js"
import {
  AGENT_EMAIL_POLICIES,
  type AgentEmailPolicy,
  agentEmailRefusalCode,
  agentEmailUrl,
  AgentEmailViewSchema,
  createAgentEmail,
  deleteAgentEmail,
  sendAgentEmail,
  updateAgentEmail,
} from "@/api/agentEmails"
import { ViewPlansButton } from "@/components/billing/ViewPlansButton"
import { Button } from "@/components/ui/button"
import {
  createDialogFailure,
  DialogFailure,
} from "@/components/ui/DialogFailure"
import { Switch } from "@/components/ui/switch"
import { useAuth } from "@/hooks/useAuth"
import { msg, T, useT } from "@/i18n"
import { createCopyFeedback } from "@/lib/createCopyFeedback"
import { queryData } from "@/lib/queryData"
import { openHandleField } from "@/lib/settingsDeepLinks"
import { useDittoQuery } from "@/lib/useDittoQuery"

export const AGENT_EMAIL_QUERY_KEY = "agentEmail"

const inputClass =
  "w-full min-w-0 rounded-xl border border-input bg-background px-3.5 py-2.5 text-sm focus:outline-none focus:ring-2 focus:ring-ring"

function isKnownAgentEmailPolicy(value: string): value is AgentEmailPolicy {
  return (AGENT_EMAIL_POLICIES as readonly string[]).includes(value)
}

function parseAllowlistText(raw: string): string[] {
  return raw
    .split(/[\n,;]+/)
    .map((s) => s.trim().toLowerCase())
    .filter(Boolean)
}

/**
 * Per-agent email address settings inside the Edit Agent modal (DITTO-3137).
 * Hidden entirely when the backend's `agent_email` feature flag is off.
 */
export const AgentEmailSection: Component<{
  agentId: string
  /** Closes the editor hosting this section, then opens a Settings page. */
  leave?: (open: () => void) => void
}> = (props) => {
  const t = useT()
  const auth = useAuth()
  const queryClient = useQueryClient()

  const queryKey = () => [AGENT_EMAIL_QUERY_KEY, props.agentId]
  const query = useDittoQuery({
    queryKey,
    url: () => agentEmailUrl(props.agentId),
    schema: AgentEmailViewSchema,
    enabled: () => !!props.agentId,
    retry: false,
    staleTime: 30_000,
  })

  const view = () => queryData(query)
  const emailRecord = () => view()?.email ?? null
  const quota = () => view()?.quota

  const [localPart, setLocalPart] = createSignal("")
  const [policy, setPolicy] = createSignal<string>("owner_only")
  const [allowlistText, setAllowlistText] = createSignal("")
  const [autoReply, setAutoReply] = createSignal(false)
  const [confirmDelete, setConfirmDelete] = createSignal(false)
  const [showSendTest, setShowSendTest] = createSignal(false)
  const [showMessages, setShowMessages] = createSignal(false)
  const [testTo, setTestTo] = createSignal("")
  const [testSubject, setTestSubject] = createSignal("")
  const [testBody, setTestBody] = createSignal("")

  // SolidJS v2 createEffect(compute, effect): compute tracks reactive inputs
  // and passes the snapshot to the effect callback (second argument).
  let seededKey: string | undefined
  createEffect(
    () => {
      const v = view()
      const uid = auth.user()?.uid ?? ""
      const email = auth.user()?.email ?? ""
      const id = props.agentId
      if (!v || !v.available) return null
      const rec = v.email
      return {
        key: `${uid}:${id}:${rec?.id ?? "none"}`,
        email,
        suggestedLocalPart: v.suggestedLocalPart || "agent",
        rec: rec
          ? {
              localPart: rec.localPart,
              senderPolicy: rec.senderPolicy,
              allowlist: [...rec.allowlist],
              autoReplyEnabled: rec.autoReplyEnabled,
            }
          : null,
      }
    },
    (seed) => {
      if (!seed || seededKey === seed.key) return
      seededKey = seed.key
      if (seed.rec) {
        setLocalPart(seed.rec.localPart)
        setPolicy(seed.rec.senderPolicy || "owner_only")
        setAllowlistText(seed.rec.allowlist.join("\n"))
        setAutoReply(seed.rec.autoReplyEnabled)
      } else {
        setLocalPart(seed.suggestedLocalPart)
        setPolicy("owner_only")
        setAllowlistText("")
        setAutoReply(false)
      }
      setTestTo(seed.email)
      setTestSubject("Hello from my Ditto agent")
      setTestBody("Testing my dedicated Ditto agent email address.")
      setConfirmDelete(false)
    }
  )

  const atLimit = createMemo(() => {
    const q = quota()
    if (!q || q.limit < 0) return false
    return q.used >= q.limit
  })

  // Pro already has the largest allowance: only removing an address helps.
  const canUpgrade = () =>
    quota()?.planKey !== "pro" && (quota()?.limit ?? 0) < 10

  const previewAddress = createMemo(() => {
    const v = view()
    if (!v || !v.handleSubdomain) return ""
    const local = localPart().trim().toLowerCase() || "agent"
    return `${local}@${v.handleSubdomain}.${v.domain}`
  })

  const invalidate = () =>
    queryClient.invalidateQueries({ queryKey: [AGENT_EMAIL_QUERY_KEY] })

  const result = createDialogFailure(() => props.agentId)
  const addressCopy = createCopyFeedback()
  // How each running action reports back. Solid Query passes no context here.
  type Action = "create" | "update" | "remove" | "send"
  const reports: Partial<Record<Action, ReturnType<typeof result.begin>>> = {}
  const start = (action: Action, mutate: () => unknown) => {
    reports[action] = result.begin()
    mutate()
  }

  const createMutation = useMutation(() => ({
    mutationFn: async () => {
      const user = auth.user()
      if (!user) throw new Error("Not signed in")
      const selectedPolicy = policy()
      const createPolicy: AgentEmailPolicy = isKnownAgentEmailPolicy(
        selectedPolicy
      )
        ? selectedPolicy
        : "owner_only"
      return createAgentEmail(
        props.agentId,
        {
          localPart: localPart().trim().toLowerCase(),
          senderPolicy: createPolicy,
          allowlist:
            createPolicy === "allowlist"
              ? parseAllowlistText(allowlistText())
              : [],
          autoReplyEnabled: autoReply(),
        },
        user
      )
    },
    onSuccess: (res) => {
      reports.create?.done(
        t(msg("Created {{address}}"), { address: res.email.address })
      )
      void invalidate()
    },
    onError: (err) => {
      const code = agentEmailRefusalCode(err)
      if (code === "agent_email_limit_reached") {
        result.show(
          t(
            msg(
              "You've reached your plan's agent email limit. Upgrade to Plus (1) or Pro (10)."
            )
          )
        )
        // The refusal means the quota shown here is out of date. Refreshing it
        // brings up the limit notice, which has the way to the plans.
        void invalidate()
        return
      }
      reports.create?.(err, {
        operation: t(msg("Couldn't create this agent's email address")),
        where: "Edit agent › Email",
      })
    },
  }))

  const updateMutation = useMutation(() => ({
    mutationFn: async (statusOverride?: "active" | "paused") => {
      const user = auth.user()
      if (!user) throw new Error("Not signed in")
      const currentPolicy = policy()
      const body = statusOverride
        ? { status: statusOverride }
        : {
            ...(isKnownAgentEmailPolicy(currentPolicy)
              ? { senderPolicy: currentPolicy }
              : {}),
            ...(currentPolicy === "allowlist"
              ? { allowlist: parseAllowlistText(allowlistText()) }
              : {}),
            autoReplyEnabled: autoReply(),
          }
      return updateAgentEmail(props.agentId, body, user)
    },
    onSuccess: (_res, statusOverride) => {
      if (statusOverride === "paused") {
        setShowSendTest(false)
      }
      reports.update?.done(
        statusOverride === "paused"
          ? t(msg("Agent email paused"))
          : statusOverride === "active"
            ? t(msg("Agent email resumed"))
            : t(msg("Email settings saved"))
      )
      void invalidate()
    },
    onError: (err) => {
      reports.update?.(err, {
        operation: t(msg("Couldn't save this agent's email settings")),
        where: "Edit agent › Email",
      })
    },
  }))

  const deleteMutation = useMutation(() => ({
    mutationFn: async () => {
      const user = auth.user()
      if (!user) throw new Error("Not signed in")
      return deleteAgentEmail(props.agentId, user)
    },
    onSuccess: () => {
      setConfirmDelete(false)
      reports.remove?.done(t(msg("Agent email address removed")))
      void invalidate()
    },
    onError: (err) => {
      reports.remove?.(err, {
        operation: t(msg("Couldn't remove this agent's email address")),
        where: "Edit agent › Email",
      })
    },
  }))

  const sendMutation = useMutation(() => ({
    mutationFn: async () => {
      const user = auth.user()
      if (!user) throw new Error("Not signed in")
      const recipients = parseAllowlistText(testTo())
      return sendAgentEmail(
        props.agentId,
        {
          to: recipients,
          subject: testSubject().trim(),
          body: testBody().trim(),
        },
        user
      )
    },
    onSuccess: () => {
      reports.send?.done(t(msg("Email sent")))
      setShowSendTest(false)
      void invalidate()
    },
    onError: (err) => {
      reports.send?.(err, {
        operation: t(msg("Couldn't send this email")),
        where: "Edit agent › Email",
      })
    },
  }))

  const handleCopy = async (addr: string) => {
    result.clear()
    if (!(await addressCopy.copy(addr)))
      result.show(t(msg("Couldn't copy email address")))
  }

  return (
    <Show when={view()?.available}>
      {/* form="" keeps these independent fields out of Edit agent submission and validation. */}
      <section
        class="space-y-3 rounded-2xl border border-border/80 bg-muted/20 p-4"
        aria-labelledby="agent-email-heading"
        data-testid="agent-email-section"
      >
        <div class="flex flex-wrap items-center justify-between gap-2">
          <div>
            <h3 id="agent-email-heading" class="text-base font-semibold">
              <T>Agent email</T>
            </h3>
            <p class="text-xs text-muted-foreground">
              <T>
                Give this agent its own address subdomained from your Ditto
                handle.
              </T>
            </p>
          </div>
          <Show when={quota()}>
            {(q) => (
              <span
                class="rounded-full border border-border bg-background px-2.5 py-1 text-xs font-medium text-muted-foreground"
                data-testid="agent-email-quota"
              >
                <Show
                  when={q().limit >= 0}
                  fallback={t(msg("{{used}} active"), { used: q().used })}
                >
                  {t(msg("{{used}} of {{limit}} used"), {
                    used: q().used,
                    limit: q().limit,
                  })}
                </Show>
              </span>
            )}
          </Show>
        </div>

        <Show
          when={emailRecord()}
          fallback={
            <Show
              when={!view()?.needsUsername}
              fallback={
                <div class="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-border/70 bg-background p-3 text-sm">
                  <span class="text-muted-foreground">
                    <T>
                      Set a Ditto handle first to create your agent email
                      subdomain.
                    </T>
                  </span>
                  <Button
                    type="button"
                    size="sm"
                    variant="outline"
                    onClick={() =>
                      props.leave
                        ? props.leave(openHandleField)
                        : openHandleField()
                    }
                  >
                    <T>Set handle</T>
                  </Button>
                </div>
              }
            >
              <div class="space-y-3">
                <Show when={atLimit()}>
                  <div
                    class="rounded-xl border border-amber-500/30 bg-amber-500/10 p-3 text-xs text-foreground"
                    data-testid="agent-email-limit-banner"
                  >
                    <Show
                      when={(quota()?.limit ?? 0) === 0}
                      fallback={
                        <Show
                          when={!canUpgrade()}
                          fallback={
                            <T>
                              You've reached your plan's agent email limit.
                              Upgrade to Pro for up to 10 agent email addresses,
                              or remove an existing address.
                            </T>
                          }
                        >
                          {t(
                            msg(
                              "You've reached your plan's limit of {{limit}} agent email addresses. Remove an existing address to create a new one."
                            ),
                            { limit: quota()?.limit ?? 0 }
                          )}
                        </Show>
                      }
                    >
                      <T>
                        Agent email addresses are included on Plus (1 address)
                        and Pro (10 addresses).
                      </T>
                    </Show>
                    <Show when={canUpgrade()}>
                      <div class="mt-2">
                        <ViewPlansButton leave={props.leave} />
                      </div>
                    </Show>
                  </div>
                </Show>

                <div class="space-y-1.5">
                  <label
                    for="agent-email-local-part"
                    class="block text-xs font-medium text-muted-foreground"
                  >
                    <T>Mailbox name</T>
                  </label>
                  <div class="flex items-center gap-2">
                    <input
                      form=""
                      id="agent-email-local-part"
                      type="text"
                      value={localPart()}
                      onInput={(e) => setLocalPart(e.currentTarget.value)}
                      placeholder="research"
                      disabled={atLimit() || createMutation.isPending}
                      class={inputClass}
                    />
                  </div>
                  <Show when={previewAddress()}>
                    <p
                      class="truncate font-mono text-xs text-muted-foreground"
                      data-testid="agent-email-preview"
                    >
                      {previewAddress()}
                    </p>
                  </Show>
                </div>

                <div class="space-y-1.5">
                  <label
                    for="agent-email-policy-create"
                    class="block text-xs font-medium text-muted-foreground"
                  >
                    <T>Who can email this agent</T>
                  </label>
                  <select
                    form=""
                    id="agent-email-policy-create"
                    value={policy()}
                    onChange={(e) =>
                      setPolicy(e.currentTarget.value as AgentEmailPolicy)
                    }
                    disabled={atLimit() || createMutation.isPending}
                    class={inputClass}
                  >
                    <option value="owner_only">
                      {t(msg("Only me (owner, verified sender)"))}
                    </option>
                    <option value="allowlist">
                      {t(msg("Approved senders (allowlist)"))}
                    </option>
                    <option value="anyone">{t(msg("Anyone"))}</option>
                  </select>
                </div>

                <Show when={policy() === "allowlist"}>
                  <div class="space-y-1.5">
                    <label
                      for="agent-email-allowlist-create"
                      class="block text-xs font-medium text-muted-foreground"
                    >
                      <T>Approved addresses or @domains (one per line)</T>
                    </label>
                    <textarea
                      form=""
                      id="agent-email-allowlist-create"
                      rows={3}
                      value={allowlistText()}
                      onInput={(e) => setAllowlistText(e.currentTarget.value)}
                      placeholder={"teammate@example.com\n@example.com"}
                      disabled={atLimit() || createMutation.isPending}
                      class={inputClass}
                    />
                  </div>
                </Show>

                <Button
                  type="button"
                  size="sm"
                  disabled={
                    atLimit() || !localPart().trim() || createMutation.isPending
                  }
                  onClick={() => start("create", () => createMutation.mutate())}
                  data-testid="agent-email-create-btn"
                >
                  <Show
                    when={!createMutation.isPending}
                    fallback={<T>Creating…</T>}
                  >
                    <T>Create email address</T>
                  </Show>
                </Button>
              </div>
            </Show>
          }
        >
          {(rec) => (
            <div class="space-y-3">
              <div class="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-border bg-background px-3.5 py-2.5">
                <div class="min-w-0 flex-1">
                  <div
                    class="truncate font-mono text-sm font-medium"
                    data-testid="agent-email-address"
                  >
                    {rec().address}
                  </div>
                  <div class="mt-0.5 flex items-center gap-2 text-xs text-muted-foreground">
                    <span
                      class={
                        rec().status === "active"
                          ? "text-emerald-600 dark:text-emerald-400"
                          : rec().status === "paused"
                            ? "text-amber-600 dark:text-amber-400"
                            : "text-muted-foreground"
                      }
                    >
                      {rec().status === "active"
                        ? t(msg("Active"))
                        : rec().status === "paused"
                          ? t(msg("Paused"))
                          : rec().status}
                    </span>
                    <Show when={rec().pauseReason}>
                      <span>· {rec().pauseReason}</span>
                    </Show>
                  </div>
                </div>
                <div class="flex items-center gap-1.5">
                  <Button
                    type="button"
                    size="sm"
                    variant="outline"
                    onClick={() => void handleCopy(rec().address)}
                    data-testid="agent-email-copy-btn"
                  >
                    <span aria-live="polite">
                      {addressCopy.copied(rec().address)
                        ? t(msg("Copied"))
                        : t(msg("Copy"))}
                    </span>
                  </Button>
                  <Button
                    type="button"
                    size="sm"
                    variant="outline"
                    disabled={updateMutation.isPending}
                    onClick={() =>
                      start("update", () =>
                        updateMutation.mutate(
                          rec().status === "paused" ? "active" : "paused"
                        )
                      )
                    }
                  >
                    {rec().status === "paused"
                      ? t(msg("Resume"))
                      : t(msg("Pause"))}
                  </Button>
                </div>
              </div>

              <div class="space-y-2">
                <label
                  for="agent-email-policy"
                  class="block text-xs font-medium text-muted-foreground"
                >
                  <T>Who can email this agent</T>
                </label>
                <select
                  form=""
                  id="agent-email-policy"
                  value={policy()}
                  onChange={(e) =>
                    setPolicy(e.currentTarget.value as AgentEmailPolicy)
                  }
                  class={inputClass}
                >
                  <option value="owner_only">
                    {t(msg("Only me (owner, verified sender)"))}
                  </option>
                  <option value="allowlist">
                    {t(msg("Approved senders (allowlist)"))}
                  </option>
                  <option value="anyone">{t(msg("Anyone"))}</option>
                  <Show when={!isKnownAgentEmailPolicy(policy())}>
                    <option value={policy()} disabled>
                      {policy()}
                    </option>
                  </Show>
                </select>
              </div>

              <Show when={policy() === "allowlist"}>
                <div class="space-y-1.5">
                  <label
                    for="agent-email-allowlist"
                    class="block text-xs font-medium text-muted-foreground"
                  >
                    <T>Approved addresses or @domains (one per line)</T>
                  </label>
                  <textarea
                    form=""
                    id="agent-email-allowlist"
                    rows={3}
                    value={allowlistText()}
                    onInput={(e) => setAllowlistText(e.currentTarget.value)}
                    placeholder={"teammate@example.com\n@example.com"}
                    class={inputClass}
                  />
                </div>
              </Show>

              <div class="flex items-center justify-between gap-2">
                <span class="text-xs text-muted-foreground">
                  <T>Allow automatic replies from this agent</T>
                </span>
                <Switch
                  checked={autoReply()}
                  onChange={setAutoReply}
                  aria-label={t(msg("Allow automatic replies from this agent"))}
                />
              </div>

              <div class="flex flex-wrap items-center justify-between gap-2 pt-1">
                <div class="flex flex-wrap items-center gap-2">
                  <Button
                    type="button"
                    size="sm"
                    disabled={updateMutation.isPending}
                    onClick={() =>
                      start("update", () => updateMutation.mutate(undefined))
                    }
                    data-testid="agent-email-save-btn"
                  >
                    <T>Save email settings</T>
                  </Button>
                  <Button
                    type="button"
                    size="sm"
                    variant="outline"
                    disabled={rec().status !== "active"}
                    onClick={() => setShowSendTest((v) => !v)}
                  >
                    <T>Send test email</T>
                  </Button>
                  <Show when={(view()?.recentMessages?.length ?? 0) > 0}>
                    <Button
                      type="button"
                      size="sm"
                      variant="ghost"
                      onClick={() => setShowMessages((v) => !v)}
                    >
                      {t(msg("Messages ({{count}})"), {
                        count: view()?.recentMessages?.length ?? 0,
                      })}
                    </Button>
                  </Show>
                </div>

                <Show
                  when={confirmDelete()}
                  fallback={
                    <Button
                      type="button"
                      size="sm"
                      variant="ghost"
                      class="text-destructive hover:text-destructive"
                      onClick={() => setConfirmDelete(true)}
                      data-testid="agent-email-remove-btn"
                    >
                      <T>Remove</T>
                    </Button>
                  }
                >
                  <div class="flex items-center gap-1.5">
                    <Button
                      type="button"
                      size="sm"
                      variant="destructive"
                      disabled={deleteMutation.isPending}
                      onClick={() =>
                        start("remove", () => deleteMutation.mutate())
                      }
                      data-testid="agent-email-confirm-remove-btn"
                    >
                      <T>Confirm remove</T>
                    </Button>
                    <Button
                      type="button"
                      size="sm"
                      variant="ghost"
                      onClick={() => setConfirmDelete(false)}
                    >
                      <T>Cancel</T>
                    </Button>
                  </div>
                </Show>
              </div>

              <Show when={showSendTest()}>
                <div class="space-y-2 rounded-xl border border-border bg-background p-3">
                  <div class="space-y-1">
                    <label
                      for="agent-email-test-to"
                      class="block text-xs font-medium text-muted-foreground"
                    >
                      <T>Recipient</T>
                    </label>
                    <input
                      form=""
                      id="agent-email-test-to"
                      type="email"
                      value={testTo()}
                      onInput={(e) => setTestTo(e.currentTarget.value)}
                      placeholder="recipient@example.com"
                      class={inputClass}
                    />
                  </div>
                  <div class="space-y-1">
                    <label
                      for="agent-email-test-subject"
                      class="block text-xs font-medium text-muted-foreground"
                    >
                      <T>Subject</T>
                    </label>
                    <input
                      form=""
                      id="agent-email-test-subject"
                      type="text"
                      value={testSubject()}
                      onInput={(e) => setTestSubject(e.currentTarget.value)}
                      placeholder={t(msg("Subject"))}
                      class={inputClass}
                    />
                  </div>
                  <div class="space-y-1">
                    <label
                      for="agent-email-test-body"
                      class="block text-xs font-medium text-muted-foreground"
                    >
                      <T>Message body</T>
                    </label>
                    <textarea
                      form=""
                      id="agent-email-test-body"
                      rows={3}
                      value={testBody()}
                      onInput={(e) => setTestBody(e.currentTarget.value)}
                      placeholder={t(msg("Message body"))}
                      class={inputClass}
                    />
                  </div>
                  <div class="flex justify-end gap-2">
                    <Button
                      type="button"
                      size="sm"
                      variant="ghost"
                      onClick={() => setShowSendTest(false)}
                    >
                      <T>Cancel</T>
                    </Button>
                    <Button
                      type="button"
                      size="sm"
                      disabled={
                        rec().status !== "active" ||
                        sendMutation.isPending ||
                        !testTo().trim() ||
                        !testSubject().trim() ||
                        !testBody().trim()
                      }
                      onClick={() => start("send", () => sendMutation.mutate())}
                    >
                      <Show
                        when={!sendMutation.isPending}
                        fallback={<T>Sending…</T>}
                      >
                        <T>Send</T>
                      </Show>
                    </Button>
                  </div>
                </div>
              </Show>

              <Show when={showMessages()}>
                <div class="space-y-1.5 rounded-xl border border-border bg-background p-3">
                  <For each={view()?.recentMessages ?? []}>
                    {(m) => (
                      <div class="flex items-start justify-between gap-2 border-b border-border/50 pb-1.5 text-xs last:border-b-0 last:pb-0">
                        <div class="min-w-0 flex-1">
                          <div class="truncate font-medium">
                            {m.subject || t(msg("(no subject)"))}
                          </div>
                          <div class="truncate text-muted-foreground">
                            {m.direction === "outbound"
                              ? `→ ${m.toAddresses.join(", ")}`
                              : `← ${m.fromAddress}`}
                          </div>
                        </div>
                        <span class="shrink-0 rounded bg-muted px-1.5 py-0.5 text-[10px] uppercase text-muted-foreground">
                          {m.policyDecision}
                        </span>
                      </div>
                    )}
                  </For>
                </div>
              </Show>
            </div>
          )}
        </Show>
        <DialogFailure failure={result.current()} />
      </section>
    </Show>
  )
}

export default AgentEmailSection
