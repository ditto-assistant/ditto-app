import { useQuery, useQueryClient } from "@tanstack/solid-query"
import {
  createEffect,
  createSignal,
  For,
  type JSX,
  Match,
  Show,
  Switch,
  untrack,
} from "solid-js"
import {
  type AgentPhone,
  type AgentPhoneCall,
  type AgentPhoneField,
  type AgentPhoneSettings,
  type AvailableNumber,
  type CaptureStatus,
  detachAgentPhoneNumber,
  getAgentPhone,
  getAgentPhoneHistory,
  listWritableGraphs,
  newIdempotencyKey,
  type PhoneCapture,
  placeAgentPhoneCall,
  provisionAgentPhoneNumber,
  retryAgentPhoneCallCapture,
  retryAgentPhoneSmsCapture,
  saveAgentPhone,
  searchPhoneNumbers,
  sendAgentPhoneMessage,
} from "@/api/agentPhone"
import { Button } from "@/components/ui/button"
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog"
import { Input } from "@/components/ui/input"
import { Switch as Toggle } from "@/components/ui/switch"
import { Textarea } from "@/components/ui/textarea"
import { ThemedSelect } from "@/components/ui/themed-select"
import { useActiveGraphKgID } from "@/hooks/useActiveGraph"
import { msg, T, useT } from "@/i18n"
import { notifyError } from "@/lib/errors"

/**
 * "Phone…" for one Ditto (DITTO-742): its own number, whether it answers
 * calls, places calls and texts, what it should find out, and which memory
 * graph the captured information is saved to. The Activity tab shows calls
 * and texts with their capture state.
 */
export function AgentPhoneDialog(props: {
  agentId: string
  agentName: string
  onClose: () => void
}): JSX.Element {
  const t = useT()
  const kg = useActiveGraphKgID()
  const [tab, setTab] = createSignal<"setup" | "activity">("setup")
  const phone = useQuery(() => ({
    queryKey: ["agent-phone", props.agentId, kg() ?? ""] as const,
    queryFn: () => getAgentPhone(props.agentId, kg() || undefined),
    enabled: kg() !== undefined,
    retry: false,
  }))

  return (
    <Dialog open onOpenChange={(open) => !open && props.onClose()}>
      <DialogContent
        class="max-h-[90vh] max-w-2xl overflow-y-auto"
        data-testid="agent-phone-dialog"
      >
        <DialogHeader>
          <DialogTitle>
            <T>Phone</T>
          </DialogTitle>
          <DialogDescription>
            {t(
              msg(
                "Give {{name}} its own number to answer calls, place calls and text. What callers tell it is saved to the memory you choose."
              ),
              { name: props.agentName }
            )}
          </DialogDescription>
        </DialogHeader>
        <div role="tablist" class="flex gap-2 border-b border-border pb-2">
          <TabButton
            selected={tab() === "setup"}
            onClick={() => setTab("setup")}
          >
            <T>Setup</T>
          </TabButton>
          <TabButton
            selected={tab() === "activity"}
            onClick={() => setTab("activity")}
          >
            <T>Activity</T>
          </TabButton>
        </div>
        <Switch>
          <Match when={phone.status === "error"}>
            <p class="text-sm text-muted-foreground" role="status">
              <T>Couldn't load this Ditto's phone settings.</T>
            </p>
          </Match>
          <Match when={phone.status !== "success"}>
            <p class="text-sm text-muted-foreground" role="status">
              <T>Loading phone settings…</T>
            </p>
          </Match>
          <Match when={tab() === "setup" && phone.isSuccess && phone.data}>
            {(data) => (
              <PhoneSetup
                agentId={props.agentId}
                phone={data()}
                onSaved={() => void phone.refetch()}
                onClose={props.onClose}
              />
            )}
          </Match>
          <Match when={tab() === "activity" && phone.isSuccess && phone.data}>
            {(data) => <PhoneActivity agentId={props.agentId} phone={data()} />}
          </Match>
        </Switch>
      </DialogContent>
    </Dialog>
  )
}

function TabButton(props: {
  selected: boolean
  onClick: () => void
  children: JSX.Element
}): JSX.Element {
  return (
    <button
      type="button"
      role="tab"
      aria-selected={props.selected}
      class="rounded-md px-3 py-1.5 text-sm font-medium focus-visible:outline-2"
      classList={{
        "bg-muted text-foreground": props.selected,
        "text-muted-foreground": !props.selected,
      }}
      onClick={() => props.onClick()}
    >
      {props.children}
    </button>
  )
}

function Section(props: { title: JSX.Element; children: JSX.Element }) {
  return (
    <section class="flex flex-col gap-3 py-3">
      <h3 class="text-sm font-semibold">{props.title}</h3>
      {props.children}
    </section>
  )
}

function ToggleRow(props: {
  label: JSX.Element
  hint?: JSX.Element
  checked: boolean
  disabled?: boolean
  onChange: (value: boolean) => void
  testId: string
}) {
  return (
    <label class="flex items-start justify-between gap-4">
      <span class="flex flex-col">
        <span class="text-sm">{props.label}</span>
        <Show when={props.hint}>
          <span class="text-xs text-muted-foreground">{props.hint}</span>
        </Show>
      </span>
      <span data-testid={props.testId}>
        <Toggle
          checked={props.checked}
          disabled={props.disabled}
          onChange={props.onChange}
        />
      </span>
    </label>
  )
}

/**
 * A detached plain copy. Query data is a reactive store proxy, which
 * structuredClone refuses (DataCloneError); the settings are plain JSON.
 */
function plainCopy<T>(value: T): T {
  return JSON.parse(JSON.stringify(value)) as T
}

/** Field keys are derived from labels: lowercase words joined by _. */
export function phoneFieldKey(label: string, taken: ReadonlySet<string>) {
  let base = label
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "_")
    .replace(/^_+|_+$/g, "")
    .slice(0, 36)
  if (!base || !/^[a-z]/.test(base) || base.startsWith("other_")) {
    base = `field_${base}`.replace(/_+$/, "").slice(0, 36)
  }
  let key = base
  for (let i = 2; taken.has(key); i++) key = `${base}_${i}`
  return key
}

const intakeTemplate: AgentPhoneField[] = [
  { key: "name", label: "Full name", description: "", required: true },
  {
    key: "callback_number",
    label: "Callback number",
    description: "Confirm digit by digit",
    required: true,
  },
  {
    key: "reason",
    label: "Reason for calling",
    description: "",
    required: true,
  },
  {
    key: "follow_up",
    label: "Requested follow-up",
    description: "",
    required: false,
  },
]

function PhoneSetup(props: {
  agentId: string
  phone: AgentPhone
  onSaved: () => void
  onClose: () => void
}): JSX.Element {
  const t = useT()
  const kg = useActiveGraphKgID()
  const queryClient = useQueryClient()
  const [draft, setDraft] = createSignal<AgentPhoneSettings | null>(null)
  const [saving, setSaving] = createSignal(false)
  const graphs = useQuery(() => ({
    queryKey: ["writable-graphs"] as const,
    queryFn: listWritableGraphs,
    staleTime: 60_000,
  }))

  // The form edits a copy seeded once from the saved settings.
  createEffect(() => {
    if (draft()) return
    setDraft(plainCopy(untrack(() => props.phone.settings)))
  })
  const update = (patch: Partial<AgentPhoneSettings>) =>
    setDraft((current) => (current ? { ...current, ...patch } : current))
  const setField = (index: number, patch: Partial<AgentPhoneField>) =>
    setDraft((current) => {
      if (!current) return current
      const fields = current.collectionFields.map((f, i) =>
        i === index ? { ...f, ...patch } : f
      )
      return { ...current, collectionFields: fields }
    })

  const graphOptions = () => {
    const options = (graphs.isSuccess ? graphs.data : []).map((g) => ({
      value: g.isMain ? "" : g.kgID,
      label: g.isMain ? t(msg("My memories")) : g.name,
    }))
    const current = draft()?.memoryKgId ?? ""
    if (!options.some((o) => o.value === current)) {
      options.unshift({
        value: current,
        label: current ? current : t(msg("My memories")),
      })
    }
    return options
  }

  const save = async () => {
    const settings = draft()
    if (!settings || saving()) return
    setSaving(true)
    try {
      const saved = await saveAgentPhone(
        props.agentId,
        settings,
        props.phone.revision,
        kg() || undefined
      )
      queryClient.setQueryData(
        ["agent-phone", props.agentId, kg() ?? ""],
        saved
      )
      setDraft(plainCopy(saved.settings))
      props.onSaved()
    } catch (err) {
      notifyError(err, t, {
        operation: t(msg("Couldn't save phone settings")),
      })
    } finally {
      setSaving(false)
    }
  }

  return (
    <div class="flex flex-col divide-y divide-border">
      <Show when={props.phone.issues.length > 0}>
        <ul class="flex flex-col gap-1 py-3" data-testid="agent-phone-issues">
          <For each={props.phone.issues}>
            {(issue) => (
              <li
                class="text-sm"
                classList={{
                  "text-destructive": issue.severity === "error",
                  "text-muted-foreground": issue.severity !== "error",
                }}
                data-issue={issue.code}
              >
                {issue.message}
              </li>
            )}
          </For>
        </ul>
      </Show>

      <PhoneNumberSection
        agentId={props.agentId}
        phone={props.phone}
        onChanged={props.onSaved}
      />

      <Show when={draft()}>
        {(settings) => (
          <>
            <Section title={<T>Capabilities</T>}>
              <ToggleRow
                testId="agent-phone-enabled"
                label={<T>Phone on</T>}
                hint={<T>Turn off to stop all calls and texts at once.</T>}
                checked={settings().enabled}
                onChange={(enabled) => update({ enabled })}
              />
              <ToggleRow
                testId="agent-phone-inbound"
                label={<T>Answer calls</T>}
                checked={settings().inboundVoiceEnabled}
                onChange={(inboundVoiceEnabled) =>
                  update({ inboundVoiceEnabled })
                }
              />
              <ToggleRow
                testId="agent-phone-outbound"
                label={<T>Place calls</T>}
                checked={settings().outboundVoiceEnabled}
                onChange={(outboundVoiceEnabled) =>
                  update({ outboundVoiceEnabled })
                }
              />
              <ToggleRow
                testId="agent-phone-sms"
                label={<T>Send and receive texts</T>}
                checked={settings().smsEnabled}
                onChange={(smsEnabled) => update({ smsEnabled })}
              />
            </Section>

            <Section title={<T>What to collect</T>}>
              <label class="flex flex-col gap-1 text-sm">
                <T>Greeting</T>
                <Input
                  value={settings().greeting}
                  maxLength={500}
                  placeholder={t(
                    msg("Thanks for calling. Who am I speaking with?")
                  )}
                  onInput={(e) => update({ greeting: e.currentTarget.value })}
                  data-testid="agent-phone-greeting"
                />
              </label>
              <label class="flex flex-col gap-1 text-sm">
                <T>Goal</T>
                <Textarea
                  value={settings().collectionGoal}
                  maxLength={4000}
                  placeholder={t(
                    msg(
                      "Find out who is calling, why, and how to reach them. Confirm names and numbers."
                    )
                  )}
                  onInput={(e) =>
                    update({ collectionGoal: e.currentTarget.value })
                  }
                  data-testid="agent-phone-goal"
                />
              </label>
              <div class="flex flex-col gap-2" role="group">
                <span class="text-sm">
                  <T>Details to collect</T>
                </span>
                <For each={settings().collectionFields}>
                  {(field, index) => (
                    <div
                      class="flex items-center gap-2"
                      data-testid="agent-phone-field"
                    >
                      <Input
                        value={field.label}
                        aria-label={t(msg("Detail name"))}
                        maxLength={80}
                        onInput={(e) => {
                          const label = e.currentTarget.value
                          const taken = new Set(
                            settings()
                              .collectionFields.filter((_, i) => i !== index())
                              .map((f) => f.key)
                          )
                          setField(index(), {
                            label,
                            key: phoneFieldKey(label, taken),
                          })
                        }}
                      />
                      <label class="flex items-center gap-1 text-xs whitespace-nowrap">
                        <input
                          type="checkbox"
                          checked={field.required}
                          onChange={(e) =>
                            setField(index(), {
                              required: e.currentTarget.checked,
                            })
                          }
                        />
                        <T>Required</T>
                      </label>
                      <Button
                        variant="ghost"
                        size="sm"
                        aria-label={t(msg("Remove {{name}}"), {
                          name: field.label,
                        })}
                        onClick={() =>
                          update({
                            collectionFields:
                              settings().collectionFields.filter(
                                (_, i) => i !== index()
                              ),
                          })
                        }
                      >
                        ✕
                      </Button>
                    </div>
                  )}
                </For>
                <div class="flex gap-2">
                  <Button
                    variant="outline"
                    size="sm"
                    disabled={settings().collectionFields.length >= 20}
                    onClick={() => {
                      const taken = new Set(
                        settings().collectionFields.map((f) => f.key)
                      )
                      update({
                        collectionFields: [
                          ...settings().collectionFields,
                          {
                            key: phoneFieldKey("detail", taken),
                            label: "",
                            description: "",
                            required: false,
                          },
                        ],
                      })
                    }}
                    data-testid="agent-phone-add-field"
                  >
                    <T>Add detail</T>
                  </Button>
                  <Show when={settings().collectionFields.length === 0}>
                    <Button
                      variant="ghost"
                      size="sm"
                      onClick={() =>
                        update({
                          collectionFields: plainCopy(intakeTemplate),
                        })
                      }
                      data-testid="agent-phone-intake-template"
                    >
                      <T>Use intake template</T>
                    </Button>
                  </Show>
                </div>
              </div>
            </Section>

            <Section title={<T>Where to save</T>}>
              <ThemedSelect
                value={settings().memoryKgId}
                options={graphOptions()}
                onChange={(memoryKgId) => update({ memoryKgId })}
                aria-label={t(msg("Memory destination"))}
              />
              <p class="text-xs text-muted-foreground">
                <T>
                  Each call or text conversation is saved as one memory, with
                  what the caller said marked as their own, unverified
                  statements.
                </T>
              </p>
            </Section>

            <Section title={<T>Limits</T>}>
              <div class="grid grid-cols-2 gap-3 text-sm">
                <NumberField
                  label={<T>Longest call (minutes)</T>}
                  value={Math.round(settings().maxCallSeconds / 60)}
                  min={1}
                  max={60}
                  onChange={(v) => update({ maxCallSeconds: v * 60 })}
                />
                <NumberField
                  label={<T>Calls at once</T>}
                  value={settings().maxConcurrentCalls}
                  min={1}
                  max={10}
                  onChange={(v) => update({ maxConcurrentCalls: v })}
                />
                <NumberField
                  label={<T>Outbound calls per day</T>}
                  value={settings().outboundDailyLimit}
                  min={0}
                  max={500}
                  onChange={(v) => update({ outboundDailyLimit: v })}
                />
                <NumberField
                  label={<T>Texts per day</T>}
                  value={settings().smsDailyLimit}
                  min={0}
                  max={1000}
                  onChange={(v) => update({ smsDailyLimit: v })}
                />
              </div>
            </Section>
          </>
        )}
      </Show>
      <DialogFooter class="gap-2 pt-3">
        <Button variant="outline" onClick={() => props.onClose()}>
          <T>Close</T>
        </Button>
        <Button
          disabled={!draft() || saving()}
          aria-busy={saving()}
          onClick={() => void save()}
          data-testid="agent-phone-save"
        >
          <T>Save</T>
        </Button>
      </DialogFooter>
    </div>
  )
}

function NumberField(props: {
  label: JSX.Element
  value: number
  min: number
  max: number
  onChange: (value: number) => void
}) {
  return (
    <label class="flex flex-col gap-1">
      {props.label}
      <Input
        type="number"
        value={props.value}
        min={props.min}
        max={props.max}
        onInput={(e) => {
          const v = Number.parseInt(e.currentTarget.value, 10)
          if (Number.isFinite(v)) {
            props.onChange(Math.min(props.max, Math.max(props.min, v)))
          }
        }}
      />
    </label>
  )
}

function PhoneNumberSection(props: {
  agentId: string
  phone: AgentPhone
  onChanged: () => void
}): JSX.Element {
  const t = useT()
  const kg = useActiveGraphKgID()
  const [country, setCountry] = createSignal("US")
  const [areaCode, setAreaCode] = createSignal("")
  const [results, setResults] = createSignal<AvailableNumber[] | null>(null)
  const [price, setPrice] = createSignal("")
  const [busy, setBusy] = createSignal(false)
  // One idempotency key per chosen number: a retry after an unconfirmed
  // purchase resumes it instead of buying another number.
  const purchaseKeys = new Map<string, string>()

  const search = async () => {
    setBusy(true)
    try {
      const found = await searchPhoneNumbers({
        country: country(),
        areaCode: areaCode() || undefined,
      })
      setResults(found.numbers)
      setPrice(
        found.monthlyPrice ? `${found.monthlyPrice} ${found.priceUnit}` : ""
      )
    } catch (err) {
      notifyError(err, t, { operation: t(msg("Couldn't search numbers")) })
    } finally {
      setBusy(false)
    }
  }

  const buy = async (phoneNumber: string) => {
    let key = purchaseKeys.get(phoneNumber)
    if (!key) {
      key = newIdempotencyKey()
      purchaseKeys.set(phoneNumber, key)
    }
    setBusy(true)
    try {
      await provisionAgentPhoneNumber(
        props.agentId,
        { source: "purchase", phoneNumber, idempotencyKey: key },
        kg() || undefined
      )
      setResults(null)
      props.onChanged()
    } catch (err) {
      notifyError(err, t, { operation: t(msg("Couldn't get that number")) })
      props.onChanged()
    } finally {
      setBusy(false)
    }
  }

  const detach = async () => {
    if (
      !window.confirm(
        t(
          msg(
            "Stop routing calls and texts to this Ditto? The number stays yours until you release it."
          )
        )
      )
    ) {
      return
    }
    setBusy(true)
    try {
      await detachAgentPhoneNumber(props.agentId, kg() || undefined)
      props.onChanged()
    } catch (err) {
      notifyError(err, t, { operation: t(msg("Couldn't detach the number")) })
    } finally {
      setBusy(false)
    }
  }

  return (
    <Section title={<T>Number</T>}>
      <Show
        when={props.phone.number}
        fallback={
          <div class="flex flex-col gap-2">
            <div class="flex items-end gap-2">
              <label class="flex w-20 flex-col gap-1 text-xs">
                <T>Country</T>
                <Input
                  value={country()}
                  maxLength={2}
                  onInput={(e) =>
                    setCountry(e.currentTarget.value.toUpperCase())
                  }
                />
              </label>
              <label class="flex w-28 flex-col gap-1 text-xs">
                <T>Area code</T>
                <Input
                  value={areaCode()}
                  inputMode="numeric"
                  maxLength={5}
                  onInput={(e) => setAreaCode(e.currentTarget.value)}
                />
              </label>
              <Button
                variant="outline"
                disabled={busy() || !props.phone.providerConfigured}
                onClick={() => void search()}
                data-testid="agent-phone-search"
              >
                <T>Find numbers</T>
              </Button>
            </div>
            <Show when={price()}>
              <p class="text-xs text-muted-foreground">
                {t(msg("Numbers cost {{price}} a month."), { price: price() })}
              </p>
            </Show>
            <Show when={results()}>
              {(list) => (
                <Show
                  when={list().length > 0}
                  fallback={
                    <p class="text-sm text-muted-foreground">
                      <T>No numbers match. Try another area code.</T>
                    </p>
                  }
                >
                  <ul
                    class="flex flex-col gap-1"
                    data-testid="agent-phone-results"
                  >
                    <For each={list()}>
                      {(n) => (
                        <li class="flex items-center justify-between gap-2 text-sm">
                          <span>
                            {n.friendlyName}
                            <Show when={n.locality || n.region}>
                              <span class="text-muted-foreground">
                                {" "}
                                ·{" "}
                                {[n.locality, n.region]
                                  .filter(Boolean)
                                  .join(", ")}
                              </span>
                            </Show>
                          </span>
                          <Button
                            size="sm"
                            disabled={busy()}
                            onClick={() => void buy(n.phoneNumber)}
                          >
                            <T>Get this number</T>
                          </Button>
                        </li>
                      )}
                    </For>
                  </ul>
                </Show>
              )}
            </Show>
          </div>
        }
      >
        {(number) => (
          <div class="flex items-center justify-between gap-2">
            <div class="flex flex-col">
              <span
                class="text-base font-medium"
                data-testid="agent-phone-number"
              >
                {number().phoneNumber}
              </span>
              <span class="text-xs text-muted-foreground">
                {[
                  number().status,
                  number().voiceCapable ? t(msg("voice")) : "",
                  number().smsCapable ? t(msg("texts")) : "",
                ]
                  .filter(Boolean)
                  .join(" · ")}
              </span>
              <Show when={number().lastError}>
                <span class="text-xs text-destructive">
                  {number().lastError}
                </span>
              </Show>
            </div>
            <Show when={number().status === "provisioning"}>
              <Button
                size="sm"
                variant="outline"
                disabled={busy()}
                onClick={() => void buy(number().phoneNumber)}
              >
                <T>Check again</T>
              </Button>
            </Show>
            <Show when={number().status === "active"}>
              <Button
                size="sm"
                variant="outline"
                disabled={busy()}
                onClick={() => void detach()}
                data-testid="agent-phone-detach"
              >
                <T>Detach</T>
              </Button>
            </Show>
          </div>
        )}
      </Show>
    </Section>
  )
}

const captureLabels: Record<CaptureStatus, string> = {
  none: "Not captured",
  pending: "Saving soon",
  saving: "Saving",
  saved: "Saved to memory",
  failed: "Not saved",
  skipped: "Nothing to save",
}

function CaptureBadge(props: { status: CaptureStatus }) {
  const t = useT()
  return (
    <span
      class="rounded px-1.5 py-0.5 text-xs"
      classList={{
        "bg-muted text-muted-foreground": props.status !== "failed",
        "bg-destructive/10 text-destructive": props.status === "failed",
      }}
      data-capture={props.status}
    >
      {t(msg(captureLabels[props.status]))}
    </span>
  )
}

function CaptureDetails(props: { capture: PhoneCapture }) {
  return (
    <div class="flex flex-col gap-1 text-sm">
      <p>{props.capture.summary}</p>
      <Show when={props.capture.fields.length > 0}>
        <dl class="grid grid-cols-[auto_1fr] gap-x-3 gap-y-0.5 text-xs">
          <For each={props.capture.fields}>
            {(f) => (
              <>
                <dt class="text-muted-foreground">{f.label || f.key}</dt>
                <dd>
                  {f.value || "—"}
                  <Show when={f.status !== "provided"}>
                    <span class="text-muted-foreground"> ({f.status})</span>
                  </Show>
                </dd>
              </>
            )}
          </For>
        </dl>
      </Show>
      <Show when={props.capture.followUps.length > 0}>
        <ul class="list-disc pl-4 text-xs">
          <For each={props.capture.followUps}>{(item) => <li>{item}</li>}</For>
        </ul>
      </Show>
    </div>
  )
}

function PhoneActivity(props: {
  agentId: string
  phone: AgentPhone
}): JSX.Element {
  const t = useT()
  const kg = useActiveGraphKgID()
  const history = useQuery(() => ({
    queryKey: ["agent-phone-history", props.agentId, kg() ?? ""] as const,
    queryFn: () => getAgentPhoneHistory(props.agentId, kg() || undefined),
    enabled: kg() !== undefined,
    refetchInterval: 10_000,
    retry: false,
  }))
  const [to, setTo] = createSignal("")
  const [objective, setObjective] = createSignal("")
  const [text, setText] = createSignal("")
  const [busy, setBusy] = createSignal(false)
  const [expanded, setExpanded] = createSignal<string | null>(null)
  // Keys live as long as the inputs: retrying the same call/text reuses it.
  let callKey = newIdempotencyKey()
  let textKey = newIdempotencyKey()

  const placeCall = async () => {
    setBusy(true)
    try {
      await placeAgentPhoneCall(
        props.agentId,
        { to: to(), objective: objective(), idempotencyKey: callKey },
        kg() || undefined
      )
      callKey = newIdempotencyKey()
      setObjective("")
      void history.refetch()
    } catch (err) {
      notifyError(err, t, { operation: t(msg("Couldn't place the call")) })
    } finally {
      setBusy(false)
    }
  }

  const sendText = async () => {
    setBusy(true)
    try {
      await sendAgentPhoneMessage(
        props.agentId,
        { to: to(), body: text(), idempotencyKey: textKey },
        kg() || undefined
      )
      textKey = newIdempotencyKey()
      setText("")
      void history.refetch()
    } catch (err) {
      notifyError(err, t, { operation: t(msg("Couldn't send the text")) })
    } finally {
      setBusy(false)
    }
  }

  const retryCall = async (call: AgentPhoneCall) => {
    try {
      await retryAgentPhoneCallCapture(
        props.agentId,
        call.id,
        kg() || undefined
      )
      void history.refetch()
    } catch (err) {
      notifyError(err, t, { operation: t(msg("Couldn't retry saving")) })
    }
  }

  return (
    <div class="flex flex-col divide-y divide-border">
      <Show when={props.phone.outboundReady || props.phone.smsReady}>
        <Section title={<T>Reach someone</T>}>
          <Input
            value={to()}
            placeholder="+14155550100"
            aria-label={t(msg("Phone number"))}
            onInput={(e) => setTo(e.currentTarget.value)}
            data-testid="agent-phone-to"
          />
          <Show when={props.phone.outboundReady}>
            <div class="flex gap-2">
              <Input
                value={objective()}
                placeholder={t(msg("What should the call find out?"))}
                aria-label={t(msg("Call purpose"))}
                onInput={(e) => setObjective(e.currentTarget.value)}
              />
              <Button
                disabled={busy() || !to() || !objective()}
                onClick={() => void placeCall()}
                data-testid="agent-phone-call"
              >
                <T>Call</T>
              </Button>
            </div>
          </Show>
          <Show when={props.phone.smsReady}>
            <div class="flex gap-2">
              <Input
                value={text()}
                maxLength={1600}
                placeholder={t(msg("Message"))}
                aria-label={t(msg("Text message"))}
                onInput={(e) => setText(e.currentTarget.value)}
              />
              <Button
                disabled={busy() || !to() || !text()}
                onClick={() => void sendText()}
                data-testid="agent-phone-text"
              >
                <T>Text</T>
              </Button>
            </div>
          </Show>
        </Section>
      </Show>

      <Section title={<T>Calls</T>}>
        <Show
          when={history.isSuccess && history.data.calls.length > 0}
          fallback={
            <p class="text-sm text-muted-foreground">
              <T>No calls yet.</T>
            </p>
          }
        >
          <ul class="flex flex-col gap-2" data-testid="agent-phone-calls">
            <For each={history.isSuccess ? history.data.calls : []}>
              {(call) => (
                <li class="flex flex-col gap-1 rounded-md border border-border p-2">
                  <button
                    type="button"
                    class="flex items-center justify-between gap-2 text-left text-sm"
                    aria-expanded={expanded() === call.id}
                    onClick={() =>
                      setExpanded(expanded() === call.id ? null : call.id)
                    }
                  >
                    <span>
                      {call.direction === "inbound" ? "← " : "→ "}
                      {call.participant}
                      <span class="text-muted-foreground">
                        {" · "}
                        {call.outcome.replace("_", " ")}
                        {" · "}
                        {new Date(call.createdAt).toLocaleString()}
                      </span>
                    </span>
                    <CaptureBadge status={call.captureStatus} />
                  </button>
                  <Show when={call.captureStatus === "failed"}>
                    <div class="flex items-center justify-between gap-2 text-xs text-destructive">
                      <span>{call.captureError}</span>
                      <Button
                        size="sm"
                        variant="outline"
                        onClick={() => void retryCall(call)}
                      >
                        <T>Retry</T>
                      </Button>
                    </div>
                  </Show>
                  <Show when={expanded() === call.id}>
                    <Show when={call.capture}>
                      {(capture) => <CaptureDetails capture={capture()} />}
                    </Show>
                    <Show when={call.transcript?.length}>
                      <details class="text-xs">
                        <summary>
                          <T>Transcript</T>
                        </summary>
                        <For each={call.transcript}>
                          {(turn) => (
                            <>
                              <Show when={turn.caller}>
                                <p>
                                  <strong>
                                    <T>Caller</T>:
                                  </strong>{" "}
                                  {turn.caller}
                                </p>
                              </Show>
                              <Show when={turn.agent}>
                                <p>
                                  <strong>
                                    <T>Agent</T>:
                                  </strong>{" "}
                                  {turn.agent}
                                </p>
                              </Show>
                            </>
                          )}
                        </For>
                      </details>
                    </Show>
                  </Show>
                </li>
              )}
            </For>
          </ul>
        </Show>
      </Section>

      <Section title={<T>Texts</T>}>
        <Show
          when={history.isSuccess && history.data.smsThreads.length > 0}
          fallback={
            <p class="text-sm text-muted-foreground">
              <T>No texts yet.</T>
            </p>
          }
        >
          <ul class="flex flex-col gap-2" data-testid="agent-phone-threads">
            <For each={history.isSuccess ? history.data.smsThreads : []}>
              {(thread) => (
                <li class="flex flex-col gap-1 rounded-md border border-border p-2 text-sm">
                  <div class="flex items-center justify-between gap-2">
                    <span>
                      {thread.participant}
                      <span class="text-muted-foreground">
                        {" · "}
                        {new Date(thread.lastMessageAt).toLocaleString()}
                      </span>
                    </span>
                    <CaptureBadge status={thread.captureStatus} />
                  </div>
                  <Show when={thread.captureStatus === "failed"}>
                    <div class="flex items-center justify-between gap-2 text-xs text-destructive">
                      <span>{thread.captureError}</span>
                      <Button
                        size="sm"
                        variant="outline"
                        onClick={() =>
                          void retryAgentPhoneSmsCapture(
                            props.agentId,
                            thread.id,
                            kg() || undefined
                          )
                            .then(() => history.refetch())
                            .catch((err: unknown) =>
                              notifyError(err, t, {
                                operation: t(msg("Couldn't retry saving")),
                              })
                            )
                        }
                      >
                        <T>Retry</T>
                      </Button>
                    </div>
                  </Show>
                  <Show when={thread.capture}>
                    {(capture) => <CaptureDetails capture={capture()} />}
                  </Show>
                </li>
              )}
            </For>
          </ul>
        </Show>
      </Section>
    </div>
  )
}
