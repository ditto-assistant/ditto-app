import {
  Check,
  ChevronDown,
  ChevronRight,
  Copy,
  GitPullRequest,
  KeyRound,
  Loader2,
  Plus,
  Send,
  ShieldAlert,
  Trash2,
  Webhook,
  X,
} from "lucide-solid"
import { Component, createSignal, For, Show } from "solid-js"
import { toast } from "@/lib/toast"
import { queryData } from "@/lib/queryData"
import type { Automation, AutomationEventTrigger } from "@/api/automations"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { Textarea } from "@/components/ui/textarea"
import {
  useAutomationEventDeliveries,
  useAutomationEventTriggers,
  useCreateAutomationEventTrigger,
  useDeleteAutomationEventTrigger,
  useTestAutomationEventTrigger,
} from "@/hooks/useAutomations"
import { useConfirmationDialog } from "@/hooks/useConfirmationDialog"
import { msg, T, useT, Var } from "@/i18n"
import { fmtDateTime, StatusBadge } from "./automationsShared"

const GITHUB_ACTIONS = [
  "opened",
  "ready_for_review",
  "synchronize",
  "reopened",
  "closed",
] as const

const DEFAULT_GITHUB_ACTIONS = [
  "opened",
  "ready_for_review",
  "synchronize",
  "reopened",
]

const SAMPLE_FAILOVER_PAYLOAD = JSON.stringify(
  {
    event: "provider_failover",
    service: "inference_router",
    provider: "openrouter",
    reason: "upstream 503",
    health: { errorRate: 0.85 },
    occurredAt: new Date().toISOString(),
  },
  null,
  2
)

export function buildWebhookCurlExample(
  trigger: Pick<AutomationEventTrigger, "id" | "url" | "kind" | "signingSecret">
): string {
  const secretPlaceholder = trigger.signingSecret || "<YOUR_SIGNING_SECRET>"
  if (trigger.kind === "github") {
    return [
      `# Configure a GitHub repository webhook:`,
      `# Payload URL: ${trigger.url}`,
      `# Content type: application/json`,
      `# Secret: ${secretPlaceholder}`,
      `# Events: Pull requests`,
    ].join("\n")
  }
  return [
    `TRIGGER_ID="${trigger.id}"`,
    `DELIVERY_ID="evt-$(date +%s)"`,
    `printf 'Signing secret: '; read -r -s SECRET; printf '\\n'`,
    `BODY='{"event":"provider_failover","service":"chat","provider":"openrouter","reason":"503 upstream","health":{"errorRate":0.85},"occurredAt":"2026-12-03T00:00:00Z"}'`,
    `SIG="sha256=$(printf '%s.%s.%s' "$TRIGGER_ID" "$DELIVERY_ID" "$BODY" | openssl dgst -sha256 -hmac "$SECRET" -hex | awk '{print $NF}')"`,
    `curl -X POST "${trigger.url}" \\`,
    `  -H "Content-Type: application/json" \\`,
    `  -H "X-Ditto-Delivery: $DELIVERY_ID" \\`,
    `  -H "X-Hub-Signature-256: $SIG" \\`,
    `  -d "$BODY"`,
  ].join("\n")
}

async function copyText(text: string, label: string) {
  try {
    await navigator.clipboard.writeText(text)
    toast.success(label)
  } catch {
    toast.error("Could not copy to clipboard")
  }
}

const TriggerDeliveriesList: Component<{
  automationId: string
  triggerId: string
  onSelectRun?: (runId: string) => void
}> = (props) => {
  const deliveries = useAutomationEventDeliveries(
    () => props.automationId,
    () => props.triggerId
  )

  return (
    <div class="mt-2 rounded-md border border-border/70 bg-muted/20 p-2.5">
      <div class="mb-1.5 flex items-center justify-between">
        <span class="text-xs font-medium text-muted-foreground">
          <T>Recent deliveries</T>
        </span>
        <button
          type="button"
          class="text-xs text-primary hover:underline"
          onClick={() => deliveries.refetch()}
        >
          <T>Refresh</T>
        </button>
      </div>
      <Show
        when={!deliveries.isPending}
        fallback={
          <p class="text-xs text-muted-foreground">
            <T>Loading deliveries…</T>
          </p>
        }
      >
        <Show
          when={(queryData(deliveries)?.deliveries ?? []).length > 0}
          fallback={
            <p class="text-xs text-muted-foreground">
              <T>No deliveries received yet.</T>
            </p>
          }
        >
          <div class="flex flex-col gap-1">
            <For each={queryData(deliveries)?.deliveries ?? []}>
              {(d) => (
                <div class="flex flex-wrap items-center justify-between gap-2 rounded border border-border/60 bg-background px-2.5 py-1.5 text-xs">
                  <div class="flex min-w-0 items-center gap-2">
                    <span
                      class={`rounded px-1.5 py-0.5 text-[11px] font-medium ${
                        d.outcome === "admitted"
                          ? "bg-emerald-500/15 text-emerald-700 dark:text-emerald-400"
                          : d.outcome === "skipped_overlap"
                            ? "bg-amber-500/15 text-amber-700 dark:text-amber-400"
                            : "bg-muted text-muted-foreground"
                      }`}
                    >
                      {d.outcome === "skipped_overlap"
                        ? "skipped (overlap)"
                        : d.outcome === "unknown"
                          ? "unknown (legacy)"
                          : d.outcome}
                    </span>
                    <Show when={d.runStatus}>
                      <StatusBadge status={d.runStatus} />
                    </Show>
                    <code class="truncate font-mono text-[11px] text-muted-foreground">
                      {d.deliveryDigest.slice(0, 12)}…
                    </code>
                  </div>
                  <div class="flex items-center gap-2 text-muted-foreground">
                    <span>{fmtDateTime(d.receivedAt)}</span>
                    <Show when={d.runId && props.onSelectRun}>
                      <button
                        type="button"
                        class="text-primary hover:underline"
                        onClick={() => props.onSelectRun?.(d.runId)}
                      >
                        <T>View run</T>
                      </button>
                    </Show>
                  </div>
                </div>
              )}
            </For>
          </div>
        </Show>
      </Show>
    </div>
  )
}

/**
 * EventTriggersPanel manages signed webhook and GitHub pull-request triggers
 * for an event-triggered workflow: one-step creation with auto-generated vault
 * secret (shown once), URL + curl copy helpers, live delivery inspection,
 * owner-authenticated test events, and revocation.
 */
export const EventTriggersPanel: Component<{
  automation: Automation
  writable: boolean
  onSelectRun?: (runId: string) => void
}> = (props) => {
  const t = useT()
  const { showConfirmationDialog } = useConfirmationDialog()
  const triggersQ = useAutomationEventTriggers(
    () => props.automation.id,
    () => props.automation.triggerType === "event"
  )
  const createTrigger = useCreateAutomationEventTrigger(
    () => props.automation.id
  )
  const deleteTrigger = useDeleteAutomationEventTrigger(
    () => props.automation.id
  )
  const testTrigger = useTestAutomationEventTrigger(() => props.automation.id)

  const [showForm, setShowForm] = createSignal(false)
  const [kind, setKind] = createSignal<"webhook" | "github">("webhook")
  const [secretMode, setSecretMode] = createSignal<"generate" | "existing">(
    "generate"
  )
  const [secretName, setSecretName] = createSignal("")
  const [passphrase, setPassphrase] = createSignal("")
  const [repository, setRepository] = createSignal("")
  const [authorId, setAuthorId] = createSignal("")
  const [actions, setActions] = createSignal<string[]>([
    ...DEFAULT_GITHUB_ACTIONS,
  ])

  // Newly created trigger carrying the one-time signingSecret (cleared on dismiss).
  const [freshTrigger, setFreshTrigger] =
    createSignal<AutomationEventTrigger | null>(null)
  const [expandedDeliveries, setExpandedDeliveries] = createSignal<
    Record<string, boolean>
  >({})
  const [testingTriggerId, setTestingTriggerId] = createSignal<string | null>(
    null
  )
  const [testPayloadText, setTestPayloadText] = createSignal(
    SAMPLE_FAILOVER_PAYLOAD
  )
  const [testPayloadError, setTestPayloadError] = createSignal("")
  const [copiedId, setCopiedId] = createSignal<string | null>(null)

  const flashCopied = (key: string) => {
    setCopiedId(key)
    setTimeout(() => {
      if (copiedId() === key) setCopiedId(null)
    }, 1500)
  }

  const toggleAction = (action: string) => {
    setActions((prev) =>
      prev.includes(action)
        ? prev.filter((a) => a !== action)
        : [...prev, action]
    )
  }

  const resetForm = () => {
    setSecretName("")
    setPassphrase("")
    setRepository("")
    setAuthorId("")
    setActions([...DEFAULT_GITHUB_ACTIONS])
    setShowForm(false)
  }

  const onCreateSubmit = async (e: Event) => {
    e.preventDefault()
    const isGenerate = secretMode() === "generate"
    const rawAuthor = authorId().trim()
    const parsedAuthor = rawAuthor ? Number.parseInt(rawAuthor, 10) : 0
    if (
      kind() === "github" &&
      rawAuthor !== "" &&
      (!/^\d+$/.test(rawAuthor) ||
        !Number.isSafeInteger(parsedAuthor) ||
        parsedAuthor < 0)
    ) {
      toast.error(t(msg("Author ID must be a non-negative integer")))
      return
    }
    try {
      const created = await createTrigger.mutate({
        kind: kind(),
        generateSecret: isGenerate,
        secretName: secretName().trim() || undefined,
        passphrase: isGenerate ? passphrase() : undefined,
        repository: kind() === "github" ? repository().trim() : undefined,
        authorId:
          kind() === "github" && parsedAuthor > 0 ? parsedAuthor : undefined,
        actions: kind() === "github" ? actions() : undefined,
      })
      setFreshTrigger(created)
      resetForm()
    } catch {
      // The mutation reports the error; keep the form open for correction or retry.
    }
  }

  const sendTest = async (triggerId: string, withCustomPayload: boolean) => {
    setTestPayloadError("")
    let parsed: Record<string, unknown> | undefined
    if (withCustomPayload) {
      try {
        const raw = JSON.parse(testPayloadText())
        if (!raw || typeof raw !== "object" || Array.isArray(raw)) {
          setTestPayloadError(t(msg("Payload must be a JSON object.")))
          return
        }
        parsed = raw as Record<string, unknown>
      } catch {
        setTestPayloadError(t(msg("Payload is not valid JSON.")))
        return
      }
    }
    try {
      await testTrigger.mutate({ triggerId, payload: parsed })
      setExpandedDeliveries((prev) => ({ ...prev, [triggerId]: true }))
      setTestingTriggerId(null)
    } catch {
      // The mutation reports the error; keep the test drawer open for correction or retry.
    }
  }

  const triggerList = () =>
    triggersQ.isSuccess ? (queryData(triggersQ)?.triggers ?? []) : []

  return (
    <section class="flex flex-col gap-3 rounded-lg border border-border p-3.5">
      <div class="flex items-center justify-between gap-2">
        <div class="flex items-center gap-2">
          <Webhook size={16} class="text-primary" />
          <h4 class="text-sm font-semibold">
            <T>Event triggers</T>
          </h4>
        </div>
        <Show when={props.writable && !showForm()}>
          <Button size="sm" variant="outline" onClick={() => setShowForm(true)}>
            <Plus size={14} /> <T>Add trigger</T>
          </Button>
        </Show>
      </div>

      <p class="text-xs text-muted-foreground">
        <T>
          Trigger this workflow from signed HTTP webhooks (such as provider
          failover alerts or service events) or GitHub PR webhooks.
        </T>
      </p>

      {/* One-time secret reveal banner immediately after creation */}
      <Show when={freshTrigger()}>
        {(created) => (
          <div class="flex flex-col gap-2.5 rounded-md border border-amber-500/50 bg-amber-500/10 p-3 text-xs">
            <div class="flex items-start justify-between gap-2">
              <div class="flex items-start gap-2">
                <ShieldAlert
                  size={15}
                  class="mt-0.5 shrink-0 text-amber-600 dark:text-amber-400"
                />
                <div>
                  <p class="font-semibold text-amber-800 dark:text-amber-300">
                    {created().signingSecret ? (
                      <T>Save your signing secret now — shown once</T>
                    ) : (
                      <T>Event trigger ready</T>
                    )}
                  </p>
                  <p class="text-muted-foreground">
                    <T>
                      This secret is stored encrypted in your vault under{" "}
                      <code>
                        <Var>{created().secretName}</Var>
                      </code>{" "}
                      and cannot be viewed again after closing this notice.
                    </T>
                  </p>
                </div>
              </div>
              <button
                type="button"
                aria-label={t(msg("Dismiss"))}
                class="text-muted-foreground hover:text-foreground"
                onClick={() => setFreshTrigger(null)}
              >
                <X size={14} />
              </button>
            </div>

            <div class="flex flex-col gap-1.5">
              <div class="flex items-center justify-between gap-2 rounded bg-background/80 px-2 py-1.5">
                <span class="truncate font-mono">{created().url}</span>
                <Button
                  size="sm"
                  variant="ghost"
                  class="h-6 shrink-0 px-2 text-xs"
                  onClick={() => {
                    void copyText(created().url, t(msg("Webhook URL copied")))
                    flashCopied("fresh-url")
                  }}
                >
                  <Show
                    when={copiedId() === "fresh-url"}
                    fallback={<Copy size={12} />}
                  >
                    <Check size={12} />
                  </Show>{" "}
                  <T>URL</T>
                </Button>
              </div>

              <Show when={created().signingSecret}>
                <div class="flex items-center justify-between gap-2 rounded bg-background/80 px-2 py-1.5">
                  <span class="truncate font-mono">
                    {created().signingSecret}
                  </span>
                  <Button
                    size="sm"
                    variant="ghost"
                    class="h-6 shrink-0 px-2 text-xs"
                    onClick={() => {
                      void copyText(
                        created().signingSecret!,
                        t(msg("Signing secret copied"))
                      )
                      flashCopied("fresh-secret")
                    }}
                  >
                    <Show
                      when={copiedId() === "fresh-secret"}
                      fallback={<KeyRound size={12} />}
                    >
                      <Check size={12} />
                    </Show>{" "}
                    <T>Secret</T>
                  </Button>
                </div>
              </Show>

              <div class="flex flex-col gap-1">
                <div class="flex items-center justify-between">
                  <span class="font-medium text-muted-foreground">
                    {created().kind === "github" ? (
                      <T>GitHub webhook setup</T>
                    ) : (
                      <T>Signed curl example</T>
                    )}
                  </span>
                  <Button
                    size="sm"
                    variant="ghost"
                    class="h-6 px-2 text-xs"
                    onClick={() => {
                      void copyText(
                        buildWebhookCurlExample(created()),
                        t(msg("Example copied"))
                      )
                      flashCopied("fresh-curl")
                    }}
                  >
                    <Show
                      when={copiedId() === "fresh-curl"}
                      fallback={<Copy size={12} />}
                    >
                      <Check size={12} />
                    </Show>{" "}
                    <T>Copy example</T>
                  </Button>
                </div>
                <pre class="overflow-x-auto rounded bg-background/80 p-2 font-mono text-[11px] leading-relaxed">
                  {buildWebhookCurlExample(created())}
                </pre>
              </div>
            </div>
          </div>
        )}
      </Show>

      {/* Create Trigger Form */}
      <Show when={showForm() && props.writable}>
        <form
          onSubmit={onCreateSubmit}
          class="flex flex-col gap-3 rounded-md border border-border bg-muted/20 p-3 text-sm"
        >
          <div class="flex flex-wrap gap-2">
            <Button
              type="button"
              size="sm"
              variant={kind() === "webhook" ? "default" : "outline"}
              onClick={() => setKind("webhook")}
            >
              <Webhook size={13} /> <T>Generic webhook</T>
            </Button>
            <Button
              type="button"
              size="sm"
              variant={kind() === "github" ? "default" : "outline"}
              onClick={() => setKind("github")}
            >
              <GitPullRequest size={13} /> <T>GitHub pull request</T>
            </Button>
          </div>

          <Show when={kind() === "github"}>
            <div class="grid gap-2 sm:grid-cols-2">
              <label class="flex flex-col gap-1">
                <span class="text-xs font-medium">
                  <T>Repository (owner/repo)</T>
                </span>
                <Input
                  value={repository()}
                  onInput={(e) => setRepository(e.currentTarget.value)}
                  placeholder="ditto-assistant/backend"
                  required
                />
              </label>
              <label class="flex flex-col gap-1">
                <span class="text-xs font-medium">
                  <T>Author GitHub ID (optional)</T>
                </span>
                <Input
                  value={authorId()}
                  onInput={(e) => setAuthorId(e.currentTarget.value)}
                  placeholder={t(msg("Any author"))}
                  inputmode="numeric"
                />
              </label>
            </div>
            <div class="flex flex-col gap-1">
              <span class="text-xs font-medium">
                <T>Pull request actions</T>
              </span>
              <div class="flex flex-wrap gap-2 text-xs">
                <For each={GITHUB_ACTIONS}>
                  {(act) => (
                    <label class="flex items-center gap-1">
                      <input
                        type="checkbox"
                        checked={actions().includes(act)}
                        onChange={() => toggleAction(act)}
                      />
                      <span>{act}</span>
                    </label>
                  )}
                </For>
              </div>
            </div>
          </Show>

          <div class="flex flex-wrap gap-3 text-xs">
            <label class="flex items-center gap-1.5">
              <input
                type="radio"
                name="secretMode"
                checked={secretMode() === "generate"}
                onChange={() => setSecretMode("generate")}
              />
              <T>Generate a 32-byte secret & bind to vault (recommended)</T>
            </label>
            <label class="flex items-center gap-1.5">
              <input
                type="radio"
                name="secretMode"
                checked={secretMode() === "existing"}
                onChange={() => setSecretMode("existing")}
              />
              <T>Use a bound vault secret</T>
            </label>
          </div>

          <div class="grid gap-2 sm:grid-cols-2">
            <label class="flex flex-col gap-1">
              <span class="text-xs font-medium">
                {secretMode() === "generate" ? (
                  <T>Vault secret name (optional)</T>
                ) : (
                  <T>Bound vault secret name</T>
                )}
              </span>
              <Input
                value={secretName()}
                onInput={(e) => setSecretName(e.currentTarget.value)}
                placeholder={
                  secretMode() === "generate"
                    ? "WEBHOOK_SIGNING_KEY"
                    : "SIGNING_KEY"
                }
                required={secretMode() === "existing"}
              />
            </label>

            <Show when={secretMode() === "generate"}>
              <label class="flex flex-col gap-1">
                <span class="text-xs font-medium">
                  <T>Secrets vault passphrase</T>
                </span>
                <Input
                  type="password"
                  value={passphrase()}
                  onInput={(e) => setPassphrase(e.currentTarget.value)}
                  placeholder={t(msg("Enter your vault passphrase"))}
                  required
                />
              </label>
            </Show>
          </div>

          <div class="flex items-center gap-2">
            <Button type="submit" size="sm" disabled={createTrigger.isPending}>
              <Show when={createTrigger.isPending}>
                <Loader2 size={13} class="animate-spin" />
              </Show>
              <T>Create trigger</T>
            </Button>
            <Button type="button" size="sm" variant="ghost" onClick={resetForm}>
              <T>Cancel</T>
            </Button>
          </div>
        </form>
      </Show>

      {/* Trigger list */}
      <Show
        when={!triggersQ.isPending}
        fallback={
          <p class="text-xs text-muted-foreground">
            <T>Loading triggers…</T>
          </p>
        }
      >
        <Show
          when={triggerList().length > 0}
          fallback={
            <p class="text-xs text-muted-foreground">
              <T>
                No event triggers yet. Add one to generate a signed webhook URL.
              </T>
            </p>
          }
        >
          <div class="flex flex-col gap-2">
            <For each={triggerList()}>
              {(trig) => {
                const isExpanded = () => !!expandedDeliveries()[trig.id]
                const isTesting = () => testingTriggerId() === trig.id
                return (
                  <div class="rounded-md border border-border p-3 text-xs">
                    <div class="flex flex-wrap items-start justify-between gap-2">
                      <div class="min-w-0 flex-1">
                        <div class="flex flex-wrap items-center gap-1.5">
                          <span class="inline-flex items-center gap-1 rounded bg-primary/10 px-1.5 py-0.5 font-medium text-primary">
                            <Show
                              when={trig.kind === "github"}
                              fallback={<Webhook size={11} />}
                            >
                              <GitPullRequest size={11} />
                            </Show>
                            {trig.kind === "github" ? "GitHub PR" : "Webhook"}
                          </span>
                          <span class="rounded bg-muted px-1.5 py-0.5 font-mono text-[11px]">
                            {trig.secretName}
                          </span>
                          <Show when={trig.repository}>
                            <span class="font-mono text-muted-foreground">
                              {trig.repository}
                            </span>
                          </Show>
                        </div>
                        <div class="mt-1.5 flex items-center gap-1.5">
                          <code class="truncate rounded bg-muted/60 px-1.5 py-0.5 font-mono text-[11px]">
                            {trig.url}
                          </code>
                          <button
                            type="button"
                            class="shrink-0 text-muted-foreground hover:text-foreground"
                            title={t(msg("Copy webhook URL"))}
                            onClick={() => {
                              void copyText(
                                trig.url,
                                t(msg("Webhook URL copied"))
                              )
                              flashCopied(trig.id)
                            }}
                          >
                            <Show
                              when={copiedId() === trig.id}
                              fallback={<Copy size={13} />}
                            >
                              <Check size={13} />
                            </Show>
                          </button>
                        </div>
                        <p class="mt-1 text-[11px] text-muted-foreground">
                          {trig.contract.algorithm} ·{" "}
                          <code>{trig.contract.signatureFormat}</code> over{" "}
                          <code>{trig.contract.signedPayload}</code>
                        </p>
                      </div>

                      <div class="flex shrink-0 items-center gap-1">
                        <Button
                          type="button"
                          size="sm"
                          variant="ghost"
                          class="h-7 px-2 text-xs"
                          onClick={() =>
                            setExpandedDeliveries((prev) => ({
                              ...prev,
                              [trig.id]: !prev[trig.id],
                            }))
                          }
                        >
                          <Show
                            when={isExpanded()}
                            fallback={<ChevronRight size={13} />}
                          >
                            <ChevronDown size={13} />
                          </Show>
                          <T>Deliveries</T>
                        </Button>
                        <Show when={props.writable}>
                          <Button
                            type="button"
                            size="sm"
                            variant="outline"
                            class="h-7 px-2 text-xs"
                            disabled={testTrigger.isPending}
                            onClick={() =>
                              setTestingTriggerId(isTesting() ? null : trig.id)
                            }
                          >
                            <Send size={12} /> <T>Test</T>
                          </Button>
                          <Button
                            type="button"
                            size="sm"
                            variant="ghost"
                            class="h-7 px-2 text-destructive hover:text-destructive"
                            title={t(msg("Revoke trigger"))}
                            aria-label={t(msg("Revoke trigger"))}
                            onClick={() => {
                              const id = trig.id
                              showConfirmationDialog({
                                title: t(msg("Revoke event trigger")),
                                content: t(
                                  msg(
                                    "Revoke this event trigger? Future webhook deliveries to this URL will be rejected."
                                  )
                                ),
                                confirmLabel: t(msg("Revoke")),
                                variant: "destructive",
                                onConfirm: async () => {
                                  await deleteTrigger.mutate(id)
                                },
                              })
                            }}
                          >
                            <Trash2 size={13} />
                          </Button>
                        </Show>
                      </div>
                    </div>

                    {/* Inline Test Delivery drawer */}
                    <Show when={isTesting() && props.writable}>
                      <div class="mt-2.5 flex flex-col gap-2 rounded-md border border-border/80 bg-muted/20 p-2.5">
                        <div class="flex items-center justify-between">
                          <span class="font-medium">
                            <T>Send owner-authenticated test event</T>
                          </span>
                          <button
                            type="button"
                            class="text-muted-foreground hover:text-foreground"
                            onClick={() => setTestingTriggerId(null)}
                          >
                            <X size={13} />
                          </button>
                        </div>
                        <Textarea
                          aria-label={t(msg("Custom JSON payload"))}
                          value={testPayloadText()}
                          onInput={(e) =>
                            setTestPayloadText(e.currentTarget.value)
                          }
                          rows={5}
                          class="font-mono text-[11px]"
                        />
                        <Show when={testPayloadError()}>
                          <p class="text-destructive">{testPayloadError()}</p>
                        </Show>
                        <div class="flex flex-wrap items-center gap-2">
                          <Button
                            type="button"
                            size="sm"
                            disabled={testTrigger.isPending}
                            onClick={() => void sendTest(trig.id, true)}
                          >
                            <Show when={testTrigger.isPending}>
                              <Loader2 size={12} class="animate-spin" />
                            </Show>
                            <T>Send custom payload</T>
                          </Button>
                          <Button
                            type="button"
                            size="sm"
                            variant="outline"
                            disabled={testTrigger.isPending}
                            onClick={() => void sendTest(trig.id, false)}
                          >
                            <T>Send default sample</T>
                          </Button>
                        </div>
                      </div>
                    </Show>

                    <Show when={isExpanded()}>
                      <TriggerDeliveriesList
                        automationId={props.automation.id}
                        triggerId={trig.id}
                        onSelectRun={props.onSelectRun}
                      />
                    </Show>
                  </div>
                )
              }}
            </For>
          </div>
        </Show>
      </Show>
    </section>
  )
}
