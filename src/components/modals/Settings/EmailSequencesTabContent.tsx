import { removesListItem } from "@/lib/doubleClick"
import { type Component, createSignal, For, Show } from "solid-js"
import { FLAG_EMAIL_SEQUENCES } from "@/api/features"
import {
  APPROVAL_MODES,
  type ApprovalMode,
  type EmailSeqEnrollResult,
  type EmailSeqInbox,
  type EmailSeqSend,
  type EmailSeqSequence,
  type EmailSeqStep,
  MAX_ENROLL_BATCH,
  MAX_STEPS,
  minuteToClock,
  parseRecipients,
} from "@/api/emailSequences"
import { Badge } from "@/components/ui/badge"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { Textarea } from "@/components/ui/textarea"
import { ThemedSelect } from "@/components/ui/themed-select"
import {
  SettingsEmpty,
  SettingsGroup,
  SettingsIntro,
  SettingsPage,
  SettingsRow,
} from "@/components/shell/SettingsPrimitives"
import { useFeature } from "@/hooks/useFeatures"
import {
  PENDING_PAGE,
  useCreateEmailSeqInbox,
  useDecideEmailSeqSends,
  useEditEmailSeqSend,
  useEmailSeqInboxes,
  useEmailSeqPendingSends,
  useEmailSeqSequences,
  useEnrollEmailSeq,
  useSaveEmailSeqSequence,
  useUpdateEmailSeqInbox,
} from "@/hooks/useEmailSequences"
import { msg, useT } from "@/i18n"
import { queryData } from "@/lib/queryData"
import { toast } from "@/lib/toast"

/**
 * Settings → Email sequences (DITTO-3903): cold outreach sent from the
 * person's own Google inboxes. Four parts, in the order people use them:
 * the approval queue, sequences, adding recipients, and the inboxes.
 *
 * Guards itself on the `email_sequences` flag as well as being hidden from the
 * nav, so a deep link to /settings/email-sequences cannot reach it flag-off.
 */
const EmailSequencesTabContent: Component = () => {
  const t = useT()
  const flagOn = useFeature(FLAG_EMAIL_SEQUENCES)
  return (
    <SettingsPage>
      <SettingsIntro
        title={t(msg("Email sequences"))}
        description={t(
          msg(
            "Send multi-step outreach from your own Google inboxes. Ditto keeps each inbox under its daily limit and inside its sending hours, adds an unsubscribe link to every email, and never writes to an address that unsubscribed."
          )
        )}
      />
      <Show
        when={flagOn()}
        fallback={
          <SettingsEmpty
            title={t(msg("Email sequences aren't enabled for your account"))}
          />
        }
      >
        <EmailSequencesBody />
      </Show>
    </SettingsPage>
  )
}

export default EmailSequencesTabContent

const EmailSequencesBody: Component = () => {
  const t = useT()
  const on = () => true
  const inboxesQuery = useEmailSeqInboxes(on)
  const sequencesQuery = useEmailSeqSequences(on)
  const pendingQuery = useEmailSeqPendingSends(on)
  const inboxes = () => queryData(inboxesQuery)?.inboxes ?? []
  const sequences = () => queryData(sequencesQuery)?.sequences ?? []
  const pending = () => queryData(pendingQuery)?.sends ?? []
  const loadFailed = () =>
    inboxesQuery.isError || sequencesQuery.isError || pendingQuery.isError

  return (
    <>
      <Show when={loadFailed()}>
        <SettingsGroup>
          <SettingsRow
            tone="warning"
            role="alert"
            title={t(msg("Email sequences didn't load"))}
            description={t(
              msg("Ditto couldn't load your sequences right now.")
            )}
            action={
              <Button
                type="button"
                variant="outline"
                size="sm"
                class="min-h-11"
                onClick={() => {
                  void inboxesQuery.refetch()
                  void sequencesQuery.refetch()
                  void pendingQuery.refetch()
                }}
              >
                {t(msg("Try again"))}
              </Button>
            }
          />
        </SettingsGroup>
      </Show>
      <Show when={queryData(inboxesQuery)?.ready === false}>
        <SettingsGroup>
          <SettingsRow
            tone="warning"
            role="status"
            title={t(msg("Sending isn't switched on yet"))}
            description={t(
              msg(
                "You can set up inboxes and sequences now. Nothing is sent until sending is switched on for Ditto."
              )
            )}
          />
        </SettingsGroup>
      </Show>
      <ApprovalQueue sends={pending()} />
      <SequencesGroup sequences={sequences()} />
      <EnrollGroup sequences={sequences()} inboxes={inboxes()} />
      <InboxesGroup inboxes={inboxes()} />
    </>
  )
}

// ---------------------------------------------------------- approval queue

const ApprovalQueue: Component<{ sends: EmailSeqSend[] }> = (props) => {
  const t = useT()
  const decide = useDecideEmailSeqSends()
  const run = (decision: "approve" | "reject", ids: string[]) =>
    decide.mutate({ decision, ids }).then(
      (r) =>
        toast.success(
          decision === "approve"
            ? t(msg("{{n}} approved"), { n: r.changed })
            : t(msg("{{n}} rejected"), { n: r.changed })
        ),
      () => {}
    )
  return (
    <SettingsGroup
      title={t(msg("Waiting for your approval"))}
      description={t(
        msg(
          "Nothing in this list is sent until you approve it. Approved emails go out during the inbox's sending hours."
        )
      )}
      action={
        <Show when={props.sends.length > 1}>
          <Button
            type="button"
            size="sm"
            class="min-h-11"
            disabled={decide.isPending}
            onClick={() =>
              run(
                "approve",
                props.sends.map((s) => s.id)
              )
            }
          >
            {t(msg("Approve all {{n}}"), { n: props.sends.length })}
          </Button>
        </Show>
      }
    >
      <Show
        when={props.sends.length > 0}
        fallback={
          <SettingsRow description={t(msg("No emails are waiting."))} />
        }
      >
        <ul class="m-0 list-none p-0">
          <For each={props.sends} keyed={(s) => s.id}>
            {(send) => (
              <PendingSendRow
                send={send()}
                busy={decide.isPending}
                onDecide={(d) => run(d, [send().id])}
              />
            )}
          </For>
        </ul>
        <Show when={props.sends.length >= PENDING_PAGE}>
          <SettingsRow
            role="status"
            description={t(
              msg(
                "Showing the oldest {{n}}. Any others appear here as you approve or reject these."
              ),
              { n: PENDING_PAGE }
            )}
          />
        </Show>
      </Show>
    </SettingsGroup>
  )
}

const PendingSendRow: Component<{
  send: EmailSeqSend
  busy: boolean
  onDecide: (decision: "approve" | "reject") => void
}> = (props) => {
  const t = useT()
  const edit = useEditEmailSeqSend()
  const [editing, setEditing] = createSignal(false)
  const [subject, setSubject] = createSignal("")
  const [body, setBody] = createSignal("")
  const startEdit = () => {
    setSubject(props.send.subject)
    setBody(props.send.body)
    setEditing(true)
  }
  const save = () =>
    edit.mutate({ id: props.send.id, subject: subject(), body: body() }).then(
      () => {
        setEditing(false)
        toast.success(t(msg("Email saved")))
      },
      () => {}
    )
  return (
    <li class="border-t px-4 py-3 first:border-t-0">
      <div class="flex flex-wrap items-baseline justify-between gap-2">
        <div class="min-w-0">
          <p class="m-0 text-sm font-medium break-all">{props.send.toEmail}</p>
          <p class="m-0 text-xs text-muted-foreground">
            {t(msg("Step {{n}}"), { n: props.send.step + 1 })}
          </p>
        </div>
        <Show when={!editing()}>
          <span class="flex flex-wrap gap-2">
            <Button
              type="button"
              size="sm"
              class="min-h-11"
              disabled={props.busy}
              onClick={() => props.onDecide("approve")}
            >
              {t(msg("Approve"))}
            </Button>
            <Button
              type="button"
              variant="outline"
              size="sm"
              class="min-h-11"
              onClick={startEdit}
            >
              {t(msg("Edit"))}
            </Button>
            <Button
              type="button"
              variant="ghost"
              size="sm"
              class="min-h-11"
              disabled={props.busy}
              onClick={() => props.onDecide("reject")}
            >
              {t(msg("Reject"))}
            </Button>
          </span>
        </Show>
      </div>
      <Show
        when={editing()}
        fallback={
          <div class="mt-2 rounded-md border bg-muted/30 p-3 text-sm">
            <p class="m-0 font-medium">{props.send.subject}</p>
            <p class="m-0 mt-2 whitespace-pre-wrap text-muted-foreground">
              {props.send.body}
            </p>
          </div>
        }
      >
        <div class="mt-2 flex flex-col gap-2">
          <Input
            aria-label={t(msg("Subject"))}
            value={subject()}
            onInput={(e) => setSubject(e.currentTarget.value)}
          />
          <Textarea
            aria-label={t(msg("Body"))}
            rows={8}
            value={body()}
            onInput={(e) => setBody(e.currentTarget.value)}
          />
          <p class="m-0 text-xs text-muted-foreground">
            {t(
              msg(
                "The footer and unsubscribe link are added again when you save."
              )
            )}
          </p>
          <span class="flex gap-2">
            <Button
              type="button"
              size="sm"
              class="min-h-11"
              disabled={edit.isPending}
              onClick={save}
            >
              {t(msg("Save"))}
            </Button>
            <Button
              type="button"
              variant="outline"
              size="sm"
              class="min-h-11"
              onClick={() => setEditing(false)}
            >
              {t(msg("Cancel"))}
            </Button>
          </span>
        </div>
      </Show>
    </li>
  )
}

// --------------------------------------------------------------- sequences

const approvalModeLabel = (
  t: ReturnType<typeof useT>,
  mode: string
): string => {
  switch (mode) {
    case "each":
      return t(msg("Approve every email"))
    case "first":
      return t(msg("Approve the first email only"))
    case "none":
      return t(msg("Send without approval"))
    default:
      return mode
  }
}

const sequenceStatusLabel = (
  t: ReturnType<typeof useT>,
  status: string
): string => {
  switch (status) {
    case "draft":
      return t(msg("Draft"))
    case "active":
      return t(msg("Active"))
    case "paused":
      return t(msg("Paused"))
    case "archived":
      return t(msg("Archived"))
    default:
      return status
  }
}

/** The empty editor; `null` id means a new sequence. */
type Draft = {
  id: string | null
  revision: number
  name: string
  approvalMode: ApprovalMode
  status: string
  footer: string
  steps: EmailSeqStep[]
}

const newDraft = (): Draft => ({
  id: null,
  revision: 0,
  name: "",
  approvalMode: "each",
  status: "draft",
  footer: "",
  steps: [{ subject: "", body: "", delayDays: 0 }],
})

/** Copies a sequence into plain values the editor can own. */
const draftOf = (s: EmailSeqSequence): Draft => ({
  id: s.id,
  revision: s.revision,
  name: s.name,
  approvalMode: (APPROVAL_MODES as readonly string[]).includes(s.approvalMode)
    ? (s.approvalMode as ApprovalMode)
    : "each",
  status: s.status,
  footer: s.footer,
  steps: s.steps.map((st) => ({
    subject: st.subject,
    body: st.body,
    delayDays: st.delayDays,
  })),
})

const SequencesGroup: Component<{ sequences: EmailSeqSequence[] }> = (
  props
) => {
  const t = useT()
  const [draft, setDraft] = createSignal<Draft | null>(null)
  return (
    <SettingsGroup
      title={t(msg("Sequences"))}
      description={t(
        msg(
          "A sequence is a first email and up to nine follow-ups. Put a column from your recipient list in a subject or body, like {{example}}."
        ),
        { example: "{{first_name}}" }
      )}
      action={
        <Show when={!draft()}>
          <Button
            type="button"
            variant="outline"
            size="sm"
            class="min-h-11"
            onClick={() => setDraft(newDraft())}
          >
            {t(msg("New sequence"))}
          </Button>
        </Show>
      }
    >
      <Show
        when={draft()}
        fallback={
          <Show
            when={props.sequences.length > 0}
            fallback={<SettingsRow description={t(msg("No sequences yet."))} />}
          >
            <ul class="m-0 list-none p-0">
              <For each={props.sequences} keyed={(s) => s.id}>
                {(seq) => (
                  <SettingsRow
                    as="li"
                    title={seq().name}
                    description={`${t(msg("{{n}} steps"), { n: seq().steps.length })} · ${approvalModeLabel(t, seq().approvalMode)}`}
                    action={
                      <span class="flex items-center gap-2">
                        <Badge variant="outline">
                          {sequenceStatusLabel(t, seq().status)}
                        </Badge>
                        <Button
                          type="button"
                          variant="outline"
                          size="sm"
                          class="min-h-11"
                          onClick={() => setDraft(draftOf(seq()))}
                        >
                          {t(msg("Edit"))}
                        </Button>
                      </span>
                    }
                  />
                )}
              </For>
            </ul>
          </Show>
        }
      >
        {(d) => <SequenceEditor initial={d()} onDone={() => setDraft(null)} />}
      </Show>
    </SettingsGroup>
  )
}

const SequenceEditor: Component<{ initial: Draft; onDone: () => void }> = (
  props
) => {
  const t = useT()
  const save = useSaveEmailSeqSequence()
  // The editor owns a plain copy; nothing here is a live query value.
  const initial = props.initial
  const [name, setName] = createSignal(initial.name)
  const [mode, setMode] = createSignal<ApprovalMode>(initial.approvalMode)
  const [status, setStatus] = createSignal(initial.status)
  const [footer, setFooter] = createSignal(initial.footer)
  const [steps, setSteps] = createSignal<EmailSeqStep[]>(initial.steps)
  const updateStep = (i: number, patch: Partial<EmailSeqStep>) =>
    setSteps((all) => all.map((s, j) => (j === i ? { ...s, ...patch } : s)))
  const submit = () =>
    save
      .mutate({
        id: initial.id ?? undefined,
        input: {
          name: name(),
          approvalMode: mode(),
          footer: footer(),
          steps: steps(),
          ...(initial.id
            ? { status: status(), revision: initial.revision }
            : {}),
        },
      })
      .then(
        () => {
          toast.success(t(msg("Sequence saved")))
          props.onDone()
        },
        () => {}
      )
  return (
    <form
      class="flex flex-col gap-3 px-4 py-3"
      onSubmit={(e) => {
        e.preventDefault()
        submit()
      }}
    >
      <label class="flex flex-col gap-1 text-sm font-medium">
        {t(msg("Name"))}
        <Input
          value={name()}
          maxlength={200}
          onInput={(e) => setName(e.currentTarget.value)}
        />
      </label>
      <div class="flex flex-wrap gap-3">
        <div class="flex min-w-56 flex-col gap-1">
          <span id="email-seq-mode" class="text-sm font-medium">
            {t(msg("Approval"))}
          </span>
          <ThemedSelect
            aria-labelledby="email-seq-mode"
            value={mode()}
            options={APPROVAL_MODES.map((m) => ({
              value: m,
              label: approvalModeLabel(t, m),
            }))}
            onChange={setMode}
          />
        </div>
        <Show when={initial.id}>
          <div class="flex min-w-40 flex-col gap-1">
            <span id="email-seq-status" class="text-sm font-medium">
              {t(msg("Status"))}
            </span>
            <ThemedSelect
              aria-labelledby="email-seq-status"
              value={status()}
              options={["draft", "active", "paused", "archived"].map((s) => ({
                value: s,
                label: sequenceStatusLabel(t, s),
              }))}
              onChange={setStatus}
            />
          </div>
        </Show>
      </div>
      <ol class="m-0 flex list-none flex-col gap-3 p-0">
        <For each={steps()} keyed={false}>
          {(step, i) => (
            <li class="flex flex-col gap-2 rounded-md border p-3">
              <div class="flex items-center justify-between gap-2">
                <span class="text-sm font-medium">
                  {i === 0
                    ? t(msg("First email"))
                    : t(msg("Follow-up {{n}}"), { n: i })}
                </span>
                <Show when={i > 0}>
                  <Button
                    ref={removesListItem}
                    type="button"
                    variant="ghost"
                    size="sm"
                    class="min-h-11"
                    onClick={() =>
                      setSteps((all) => all.filter((_, j) => j !== i))
                    }
                  >
                    {t(msg("Remove"))}
                  </Button>
                </Show>
              </div>
              <Show when={i > 0}>
                <label class="flex items-center gap-2 text-sm">
                  {t(msg("Days after the previous email"))}
                  <Input
                    type="number"
                    min={1}
                    max={90}
                    class="w-20"
                    value={String(step().delayDays)}
                    onInput={(e) =>
                      updateStep(i, {
                        delayDays: Number(e.currentTarget.value) || 0,
                      })
                    }
                  />
                </label>
              </Show>
              <Input
                aria-label={t(msg("Subject"))}
                placeholder={
                  i === 0
                    ? t(msg("Subject"))
                    : t(
                        msg("Subject (leave empty to reply in the same thread)")
                      )
                }
                value={step().subject}
                onInput={(e) =>
                  updateStep(i, { subject: e.currentTarget.value })
                }
              />
              <Textarea
                aria-label={t(msg("Body"))}
                rows={6}
                placeholder="Hi {{first_name}},"
                value={step().body}
                onInput={(e) => updateStep(i, { body: e.currentTarget.value })}
              />
            </li>
          )}
        </For>
      </ol>
      <Show when={steps().length < MAX_STEPS}>
        <Button
          type="button"
          variant="outline"
          size="sm"
          class="min-h-11 self-start"
          onClick={() =>
            setSteps((all) => [...all, { subject: "", body: "", delayDays: 3 }])
          }
        >
          {t(msg("Add a follow-up"))}
        </Button>
      </Show>
      <label class="flex flex-col gap-1 text-sm font-medium">
        {t(msg("Footer"))}
        <Textarea
          rows={2}
          maxlength={1000}
          placeholder={t(msg("Your name, company and postal address"))}
          value={footer()}
          onInput={(e) => setFooter(e.currentTarget.value)}
        />
        <span class="text-xs font-normal text-muted-foreground">
          {t(
            msg(
              "Added to every email, above the unsubscribe link. Anti-spam laws usually require a postal address."
            )
          )}
        </span>
      </label>
      <span class="flex gap-2">
        <Button
          type="submit"
          size="sm"
          class="min-h-11"
          disabled={save.isPending}
        >
          {t(msg("Save sequence"))}
        </Button>
        <Button
          type="button"
          variant="outline"
          size="sm"
          class="min-h-11"
          onClick={() => props.onDone()}
        >
          {t(msg("Cancel"))}
        </Button>
      </span>
    </form>
  )
}

// -------------------------------------------------------------- recipients

const skipReasonLabel = (
  t: ReturnType<typeof useT>,
  reason: string
): string => {
  switch (reason) {
    case "invalid-address":
      return t(msg("Not a valid email address"))
    case "duplicate-in-batch":
      return t(msg("Listed twice"))
    case "suppressed":
      return t(msg("Unsubscribed or blocked"))
    case "already-in-a-live-sequence":
      return t(msg("Already in a running sequence"))
    case "previously-contacted":
      return t(msg("Already contacted by an earlier sequence"))
    case "missing-variable":
      return t(msg("Missing a value the emails use"))
    case "rendered-message-too-long":
      return t(msg("The email would be too long"))
    default:
      return reason
  }
}

const SPREAD = "__spread__"

const EnrollGroup: Component<{
  sequences: EmailSeqSequence[]
  inboxes: EmailSeqInbox[]
}> = (props) => {
  const t = useT()
  const enroll = useEnrollEmailSeq()
  const [sequenceId, setSequenceId] = createSignal("")
  const [inboxId, setInboxId] = createSignal(SPREAD)
  const [text, setText] = createSignal("")
  const [check, setCheck] = createSignal<EmailSeqEnrollResult | null>(null)
  const parsed = () => parseRecipients(text())
  const live = () => props.sequences.filter((s) => s.status === "active")
  const chosen = () =>
    live().some((s) => s.id === sequenceId()) ? sequenceId() : ""
  const send = (dryRun: boolean) => {
    const p = parsed()
    enroll
      .mutate({
        sequenceId: chosen(),
        inboxId: inboxId() === SPREAD ? undefined : inboxId(),
        recipients: p.recipients,
        dryRun,
      })
      .then(
        (r) => {
          if (dryRun) {
            setCheck(r)
            return
          }
          setCheck(null)
          setText("")
          toast.success(
            t(msg("{{n}} recipients added"), { n: r.enrolled.length })
          )
        },
        () => {}
      )
  }
  const tooMany = () => parsed().recipients.length > MAX_ENROLL_BATCH
  return (
    <SettingsGroup
      title={t(msg("Add recipients"))}
      description={t(
        msg(
          "Paste a list with a header row, for example email,first_name,company. A range copied from a spreadsheet works too. Check the list first: Ditto shows who would be added and why anyone would be left out."
        )
      )}
    >
      <Show
        when={live().length > 0}
        fallback={
          <SettingsRow
            description={t(
              msg("Set a sequence to Active to add recipients to it.")
            )}
          />
        }
      >
        <div class="flex flex-col gap-3 px-4 py-3">
          <div class="flex flex-wrap gap-3">
            <div class="flex min-w-56 flex-col gap-1">
              <span id="email-seq-enroll-seq" class="text-sm font-medium">
                {t(msg("Sequence"))}
              </span>
              <ThemedSelect
                aria-labelledby="email-seq-enroll-seq"
                value={chosen()}
                placeholder={t(msg("Choose a sequence"))}
                options={live().map((s) => ({ value: s.id, label: s.name }))}
                onChange={(v) => {
                  setSequenceId(v)
                  setCheck(null)
                }}
              />
            </div>
            <div class="flex min-w-56 flex-col gap-1">
              <span id="email-seq-enroll-inbox" class="text-sm font-medium">
                {t(msg("Send from"))}
              </span>
              <ThemedSelect
                aria-labelledby="email-seq-enroll-inbox"
                value={inboxId()}
                options={[
                  {
                    value: SPREAD,
                    label: t(msg("Spread across active inboxes")),
                  },
                  ...props.inboxes
                    .filter((i) => i.status === "active")
                    .map((i) => ({ value: i.id, label: i.fromEmail })),
                ]}
                onChange={(v) => {
                  setInboxId(v)
                  setCheck(null)
                }}
              />
            </div>
          </div>
          <Textarea
            aria-label={t(msg("Recipients"))}
            rows={6}
            class="font-mono text-xs"
            placeholder={
              "email,first_name,company\npat@example.com,Pat,Example Co"
            }
            value={text()}
            onInput={(e) => {
              setText(e.currentTarget.value)
              setCheck(null)
            }}
          />
          <Show when={parsed().error === "no_email_column"}>
            <p class="m-0 text-sm text-destructive" role="alert">
              {t(
                msg(
                  "The first line must name the columns, and one of them must be email."
                )
              )}
            </p>
          </Show>
          <Show when={tooMany()}>
            <p class="m-0 text-sm text-destructive" role="alert">
              {t(msg("Add at most {{n}} recipients at a time."), {
                n: MAX_ENROLL_BATCH,
              })}
            </p>
          </Show>
          <Show when={check()}>
            {(r) => (
              <div class="rounded-md border p-3 text-sm" role="status">
                <p class="m-0 font-medium">
                  {t(msg("{{n}} would be added"), { n: r().enrolled.length })}
                </p>
                <Show when={r().skipped.length > 0}>
                  <p class="m-0 mt-2 text-muted-foreground">
                    {t(msg("{{n}} would be left out:"), {
                      n: r().skipped.length,
                    })}
                  </p>
                  <ul class="m-0 mt-1 list-disc pl-5 text-muted-foreground">
                    <For each={r().skipped.slice(0, 50)}>
                      {(s) => (
                        <li class="break-all">
                          {s.email || s.dealId} · {skipReasonLabel(t, s.reason)}
                        </li>
                      )}
                    </For>
                  </ul>
                </Show>
              </div>
            )}
          </Show>
          <span class="flex flex-wrap gap-2">
            <Button
              type="button"
              variant="outline"
              size="sm"
              class="min-h-11"
              disabled={
                enroll.isPending ||
                !chosen() ||
                parsed().recipients.length === 0 ||
                tooMany()
              }
              onClick={() => send(true)}
            >
              {t(msg("Check the list"))}
            </Button>
            <Show when={chosen() && (check()?.enrolled.length ?? 0) > 0}>
              <Button
                type="button"
                size="sm"
                class="min-h-11"
                disabled={enroll.isPending}
                onClick={() => send(false)}
              >
                {t(msg("Add {{n}} recipients"), {
                  n: check()?.enrolled.length ?? 0,
                })}
              </Button>
            </Show>
          </span>
        </div>
      </Show>
    </SettingsGroup>
  )
}

// ----------------------------------------------------------------- inboxes

const browserTimezone = (): string => {
  try {
    return Intl.DateTimeFormat().resolvedOptions().timeZone || "UTC"
  } catch {
    return "UTC"
  }
}

const InboxesGroup: Component<{ inboxes: EmailSeqInbox[] }> = (props) => {
  const t = useT()
  const update = useUpdateEmailSeqInbox()
  const [adding, setAdding] = createSignal(false)
  return (
    <SettingsGroup
      title={t(msg("Sending inboxes"))}
      description={t(
        msg(
          "Use a separate domain for cold email so your main address keeps its reputation. A new inbox starts with a low daily limit that rises each day."
        )
      )}
      action={
        <Show when={!adding()}>
          <Button
            type="button"
            variant="outline"
            size="sm"
            class="min-h-11"
            onClick={() => setAdding(true)}
          >
            {t(msg("Add inbox"))}
          </Button>
        </Show>
      }
    >
      <Show when={adding()}>
        <AddInboxForm onDone={() => setAdding(false)} />
      </Show>
      <Show
        when={props.inboxes.length > 0}
        fallback={
          <Show when={!adding()}>
            <SettingsRow description={t(msg("No inboxes yet."))} />
          </Show>
        }
      >
        <ul class="m-0 list-none p-0">
          <For each={props.inboxes} keyed={(i) => i.id}>
            {(inbox) => (
              <SettingsRow
                as="li"
                tone={inbox().status === "active" ? "neutral" : "warning"}
                title={
                  <span class="break-all">
                    {inbox().fromName
                      ? `${inbox().fromName} <${inbox().fromEmail}>`
                      : inbox().fromEmail}
                  </span>
                }
                description={
                  inbox().status === "active"
                    ? t(
                        msg(
                          "{{sent}} of {{cap}} sent today · {{start}}–{{end}} {{tz}}"
                        ),
                        {
                          sent: inbox().sentToday,
                          cap: inbox().todayCap,
                          start: minuteToClock(inbox().windowStartMinute),
                          end: minuteToClock(inbox().windowEndMinute),
                          tz: inbox().timezone,
                        }
                      )
                    : inbox().pauseReason
                      ? t(msg("Paused: {{reason}}"), {
                          reason: inbox().pauseReason,
                        })
                      : t(msg("Paused"))
                }
                action={
                  <Button
                    type="button"
                    variant="outline"
                    size="sm"
                    class="min-h-11"
                    disabled={update.isPending}
                    onClick={() =>
                      update.mutate({
                        id: inbox().id,
                        input: {
                          status:
                            inbox().status === "active" ? "paused" : "active",
                        },
                      })
                    }
                  >
                    {inbox().status === "active"
                      ? t(msg("Pause"))
                      : t(msg("Resume"))}
                  </Button>
                }
              />
            )}
          </For>
        </ul>
      </Show>
    </SettingsGroup>
  )
}

const AddInboxForm: Component<{ onDone: () => void }> = (props) => {
  const t = useT()
  const create = useCreateEmailSeqInbox()
  const [account, setAccount] = createSignal("")
  const [fromName, setFromName] = createSignal("")
  const [timezone, setTimezone] = createSignal(browserTimezone())
  const [start, setStart] = createSignal("09:00")
  const [end, setEnd] = createSignal("17:00")
  const submit = () =>
    create
      .mutate({
        googleAccount: account().trim(),
        fromName: fromName().trim(),
        timezone: timezone().trim(),
        windowStart: start(),
        windowEnd: end(),
      })
      .then(
        () => {
          toast.success(t(msg("Inbox added")))
          props.onDone()
        },
        () => {}
      )
  return (
    <form
      class="flex flex-col gap-3 border-b px-4 py-3"
      onSubmit={(e) => {
        e.preventDefault()
        submit()
      }}
    >
      <label class="flex flex-col gap-1 text-sm font-medium">
        {t(msg("Google account"))}
        <Input
          type="email"
          required
          placeholder="omar@outreach.example.com"
          value={account()}
          onInput={(e) => setAccount(e.currentTarget.value)}
        />
        <span class="text-xs font-normal text-muted-foreground">
          {t(
            msg(
              "Connect this Google account in Settings → Connectors first, with permission to send email."
            )
          )}
        </span>
      </label>
      <label class="flex flex-col gap-1 text-sm font-medium">
        {t(msg("Sender name"))}
        <Input
          value={fromName()}
          onInput={(e) => setFromName(e.currentTarget.value)}
        />
      </label>
      <div class="flex flex-wrap gap-3">
        <label class="flex flex-col gap-1 text-sm font-medium">
          {t(msg("Time zone"))}
          <Input
            class="w-56"
            value={timezone()}
            onInput={(e) => setTimezone(e.currentTarget.value)}
          />
        </label>
        <label class="flex flex-col gap-1 text-sm font-medium">
          {t(msg("Sends from"))}
          <Input
            type="time"
            class="w-32"
            value={start()}
            onInput={(e) => setStart(e.currentTarget.value)}
          />
        </label>
        <label class="flex flex-col gap-1 text-sm font-medium">
          {t(msg("Until"))}
          <Input
            type="time"
            class="w-32"
            value={end()}
            onInput={(e) => setEnd(e.currentTarget.value)}
          />
        </label>
      </div>
      <span class="flex gap-2">
        <Button
          type="submit"
          size="sm"
          class="min-h-11"
          disabled={create.isPending || !account().trim()}
        >
          {t(msg("Add inbox"))}
        </Button>
        <Button
          type="button"
          variant="outline"
          size="sm"
          class="min-h-11"
          onClick={() => props.onDone()}
        >
          {t(msg("Cancel"))}
        </Button>
      </span>
    </form>
  )
}
