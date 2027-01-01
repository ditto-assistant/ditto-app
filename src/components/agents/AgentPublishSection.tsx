import { useMutation, useQueryClient } from "@tanstack/solid-query"
import {
  type Component,
  createEffect,
  createMemo,
  createSignal,
  For,
  onCleanup,
  Show,
} from "solid-js"
import {
  type AgentPublishResponse,
  type AgentPublishSettings,
  type AgentPublishUpdate,
  PUBLISH_NAME_MAX,
  PUBLISH_TEXT_MAX,
  type PublishField,
  publishRefusal,
  saveAgentPublish,
} from "@/api/agentPublish"
import { Button } from "@/components/ui/button"
import {
  createDialogFailure,
  DialogFailure,
} from "@/components/ui/DialogFailure"
import { useAuth } from "@/hooks/useAuth"
import { msg, T, useT } from "@/i18n"
import { createCopyFeedback } from "@/lib/createCopyFeedback"
import {
  CREDITS_PER_USD,
  formatCredits,
  formatCreditsUSD,
  parseCreditsInput,
} from "@/lib/peerPrice"
import { queryData } from "@/lib/queryData"
import { openHandleField } from "@/lib/settingsDeepLinks"
import { toast } from "@/lib/toast"
import { agentPublishKey, useAgentPublish } from "@/hooks/useAgentPublish"
import { cn } from "@/lib/utils"

type Draft = {
  name: string
  description: string
  sharedNote: string
  fee: string
}

const draftFrom = (s: AgentPublishSettings): Draft => ({
  name: s.public_name,
  description: s.public_description,
  sharedNote: s.shared_note,
  fee: String(s.public_fee.fee_credits),
})

const inputClass =
  "w-full min-w-0 rounded-xl border border-input bg-background px-4 py-3 text-base focus:outline-none focus:ring-2 focus:ring-ring"

/**
 * The Publish section of the Edit agent screen (DITTO-2182). The owner opens
 * the agent to anyone on Ditto, names it, describes it, says what it may
 * share, and sets a fee per message in credits. Hidden entirely when the
 * backend says publishing isn't available for this account.
 */
export const AgentPublishSection: Component<{
  agentId: string
  /** Closes the editor hosting this section, then opens a Settings page. */
  leave?: (open: () => void) => void
  /**
   * Told when this section starts or stops holding edits that aren't saved,
   * and whether the agent they belong to is published. Null once none are.
   */
  onUnsavedChange?: (unsaved: "private" | "published" | null) => void
}> = (props) => {
  const t = useT()
  const auth = useAuth()
  const queryClient = useQueryClient()

  const query = useAgentPublish(() => props.agentId)
  const view = () => queryData(query)
  const settings = () => view()?.settings
  const needsHandle = () => !!view()?.needs_username
  const maxFee = () => view()?.max_fee_credits ?? 0

  const [draft, setDraft] = createSignal<Draft | null>(null)
  const [fieldError, setFieldError] = createSignal<PublishField | "form">()
  // Unpublishing clears the saved profile but keeps the text here, so a draft
  // that differs from the server isn't always something the person typed.
  const [edited, setEdited] = createSignal(false)
  // The form is seeded once per account and agent from the first answer, and
  // again from a save of the details; a background refetch never overwrites
  // what is being typed, and another account never inherits it.
  let seededFor: string | undefined
  createEffect(
    () => ({ id: props.agentId, uid: auth.user()?.uid, s: settings() }),
    ({ id, uid, s }) => {
      const key = `${uid ?? ""}:${id}`
      if (!s || seededFor === key) return
      seededFor = key
      setDraft(draftFrom(s))
      setEdited(false)
      setFieldError(undefined)
    }
  )

  const feeInput = createMemo(() =>
    parseCreditsInput(draft()?.fee ?? "", maxFee())
  )
  // Follows the typed amount too, so "10,000,000" selects $0.01.
  const isCurrentFee = (credits: number) => {
    const fee = feeInput()
    return fee.ok && fee.credits === credits
  }
  const dirty = createMemo(() => {
    const d = draft()
    const s = settings()
    if (!d || !s) return false
    const fee = feeInput()
    return (
      d.name !== s.public_name ||
      d.description !== s.public_description ||
      d.sharedNote !== s.shared_note ||
      !fee.ok ||
      fee.credits !== s.public_fee.fee_credits
    )
  })

  createEffect(
    () =>
      edited() && dirty()
        ? settings()?.public
          ? ("published" as const)
          : ("private" as const)
        : null,
    (unsaved) => {
      // Not returned: an effect takes what it returns as its cleanup.
      props.onUnsavedChange?.(unsaved)
    }
  )
  onCleanup(() => props.onUnsavedChange?.(null))

  // Each shows beside the button that was pressed: Unpublish is far above Save.
  const saveResult = createDialogFailure(() => props.agentId)
  const unpublishResult = createDialogFailure(() => props.agentId)

  const save = useMutation(() => ({
    mutationFn: async (update: AgentPublishUpdate) => {
      const user = auth.user()
      if (!user) throw new Error("Not signed in")
      const key = [...agentPublishKey(props.agentId), user.uid]
      const next = await saveAgentPublish(props.agentId, update, user)
      return { next, key }
    },
    onSuccess: ({
      next,
      key,
    }: {
      next: AgentPublishResponse
      key: unknown[]
    }) => {
      // Cached under the account that saved it, not whoever is signed in now.
      queryClient.setQueryData(key, next)
    },
  }))

  const submit = async (
    update: AgentPublishUpdate,
    keepEdits = false
  ): Promise<ReturnType<typeof saveResult.begin> | undefined> => {
    saveResult.clear()
    unpublishResult.clear()
    const report = (keepEdits ? unpublishResult : saveResult).begin()
    setFieldError(undefined)
    const account = auth.user()?.uid
    const agentId = props.agentId
    try {
      const { next, key } = await save.mutate(update)
      if (key[1] !== props.agentId || key[2] !== auth.user()?.uid) return
      // Unpublishing clears the server profile. Keep the local draft while editing.
      if (next.settings && !keepEdits) {
        setDraft(draftFrom(next.settings))
        setEdited(false)
      }
      return report
    } catch (error) {
      const refusal = publishRefusal(error)
      if (refusal?.kind === "field") {
        setFieldError(refusal.field ?? "form")
      } else if (refusal?.kind === "needs_username") {
        // Kept with the answer it corrects, so the next answer from the server
        // (after a handle is claimed elsewhere) allows publishing again.
        queryClient.setQueryData<AgentPublishResponse>(
          [...agentPublishKey(agentId), account],
          (current) => current && { ...current, needs_username: true }
        )
      } else if (refusal?.kind === "unavailable") {
        // The section hides once the refetch says so; say why first.
        toast.error(
          t(msg("Publishing agents isn't available on your account right now."))
        )
        void query.refetch()
      } else {
        report(error, {
          operation: t(msg("Couldn't save this agent's publish settings")),
          where: "Edit agent › Publish",
        })
      }
      return undefined
    }
  }

  const claimHandle = () =>
    props.leave ? props.leave(openHandleField) : openHandleField()

  const unpublish = async () => {
    if (save.isPending) return
    const report = await submit({ public: false }, true)
    report?.done(t(msg("This agent is private again")))
  }

  const saveDetails = async () => {
    const d = draft()
    const fee = feeInput()
    if (!d || save.isPending || needsHandle()) return
    if (!fee.ok) {
      setFieldError("public_fee_credits")
      return
    }
    // Private agents cannot store a public profile. Publish it with its fee.
    const publishing = !settings()?.public
    const report = await submit({
      ...(publishing ? { public: true } : {}),
      public_name: d.name.trim(),
      public_description: d.description.trim(),
      shared_note: d.sharedNote.trim(),
      public_fee_credits: fee.credits,
    })
    report?.done(
      publishing ? t(msg("Agent published")) : t(msg("Publish settings saved"))
    )
  }

  const update = (patch: Partial<Draft>) => {
    setEdited(true)
    setDraft((current) => (current ? { ...current, ...patch } : current))
  }

  const errorFor = (field: PublishField) => fieldError() === field

  return (
    <Show when={view()?.available && settings() && draft()}>
      {/* form="" keeps these independent fields out of Edit agent submission and validation. */}
      <section
        class="space-y-4"
        aria-labelledby="agent-publish-heading"
        data-testid="agent-publish-section"
      >
        <h3 id="agent-publish-heading" class="text-base font-semibold">
          <T>Publish</T>
        </h3>

        <Show when={settings()?.public}>
          <div class="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-border p-3">
            <span class="text-sm font-medium">
              {t(msg("Published · {{fee}} per message"), {
                fee: settings()?.public_fee.fee_label ?? "",
              })}
            </span>
            <Button
              type="button"
              variant="outline"
              disabled={save.isPending}
              onClick={() => void unpublish()}
            >
              <T>Unpublish</T>
            </Button>
          </div>
        </Show>
        <DialogFailure failure={unpublishResult.current()} />
        <p class="text-sm text-muted-foreground">
          <T>
            People with paid messaging can find this agent on your share page.
            Public replies use this profile and your public DittoHub memories.
            Private chats, tools and connected apps stay private.
          </T>
        </p>

        <Show when={needsHandle()}>
          <div
            role="status"
            class="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-border bg-muted/40 p-3 text-sm"
          >
            <span class="min-w-0">
              <T>Claim a Ditto handle before you publish an agent.</T>
            </span>
            <Button
              type="button"
              variant="outline"
              size="sm"
              onClick={claimHandle}
            >
              <T>Claim a handle</T>
            </Button>
          </div>
        </Show>

        <div class="space-y-1.5">
          <label
            for="agent-publish-name"
            class="mb-2 block text-sm font-medium"
          >
            <T>Public name</T>
          </label>
          <input
            form=""
            id="agent-publish-name"
            type="text"
            maxlength={PUBLISH_NAME_MAX}
            value={draft()?.name ?? ""}
            disabled={save.isPending}
            onInput={(e) => update({ name: e.currentTarget.value })}
            aria-invalid={errorFor("public_name") ? "true" : undefined}
            aria-describedby={
              errorFor("public_name") ? "agent-publish-name-error" : undefined
            }
            class={inputClass}
          />
          <Show when={errorFor("public_name")}>
            <p id="agent-publish-name-error" class="text-xs text-destructive">
              <T>Check this name and try again.</T>
            </p>
          </Show>
        </div>

        <div class="space-y-1.5">
          <label
            for="agent-publish-description"
            class="mb-2 block text-sm font-medium"
          >
            <T>Public description</T>
          </label>
          <textarea
            form=""
            id="agent-publish-description"
            rows={3}
            maxlength={PUBLISH_TEXT_MAX}
            value={draft()?.description ?? ""}
            disabled={save.isPending}
            onInput={(e) => update({ description: e.currentTarget.value })}
            placeholder={t(msg("What can people ask this agent?"))}
            aria-invalid={errorFor("public_description") ? "true" : undefined}
            aria-describedby={
              errorFor("public_description")
                ? "agent-publish-description-error"
                : undefined
            }
            class={cn(inputClass, "min-h-24 resize-y leading-6")}
          />
          <Show when={errorFor("public_description")}>
            <p
              id="agent-publish-description-error"
              class="text-xs text-destructive"
            >
              <T>Check this description and try again.</T>
            </p>
          </Show>
        </div>

        <div class="space-y-1.5">
          <label
            for="agent-publish-shared-note"
            class="mb-2 block text-sm font-medium"
          >
            <T>What this agent may share</T>
          </label>
          <textarea
            form=""
            id="agent-publish-shared-note"
            rows={3}
            maxlength={PUBLISH_TEXT_MAX}
            value={draft()?.sharedNote ?? ""}
            disabled={save.isPending}
            onInput={(e) => update({ sharedNote: e.currentTarget.value })}
            placeholder={t(
              msg(
                "e.g. I audit websites for small shops. An audit takes about a week, and I have openings in March."
              )
            )}
            aria-invalid={errorFor("shared_note") ? "true" : undefined}
            aria-describedby="agent-publish-shared-note-hint"
            class={cn(inputClass, "min-h-24 resize-y leading-6")}
          />
          <p
            id="agent-publish-shared-note-hint"
            class={cn(
              "text-xs",
              errorFor("shared_note")
                ? "text-destructive"
                : "text-muted-foreground"
            )}
          >
            <Show
              when={errorFor("shared_note")}
              fallback={
                <T>People see this note before they message the agent.</T>
              }
            >
              <T>Check this note and try again.</T>
            </Show>
          </p>
        </div>

        <div class="space-y-1.5">
          <label for="agent-publish-fee" class="mb-2 block text-sm font-medium">
            <T>Fee per message (credits)</T>
          </label>
          <input
            form=""
            id="agent-publish-fee"
            type="text"
            inputmode="numeric"
            autocomplete="off"
            value={draft()?.fee ?? ""}
            disabled={save.isPending}
            onInput={(e) => update({ fee: e.currentTarget.value })}
            aria-invalid={
              errorFor("public_fee_credits") || !feeInput().ok
                ? "true"
                : undefined
            }
            aria-describedby="agent-publish-fee-preview"
            class={inputClass}
          />
          <div class="flex flex-wrap gap-2">
            <For
              each={[0, 0.01, 0.1, 1].filter(
                (usd) => !maxFee() || usd * CREDITS_PER_USD <= maxFee()
              )}
            >
              {(usd) => (
                <Button
                  type="button"
                  variant="outline"
                  size="sm"
                  aria-pressed={
                    isCurrentFee(usd * CREDITS_PER_USD) ? "true" : "false"
                  }
                  disabled={save.isPending}
                  onClick={() => update({ fee: String(usd * CREDITS_PER_USD) })}
                >
                  {formatCreditsUSD(usd * CREDITS_PER_USD)}
                </Button>
              )}
            </For>
          </div>
          <p
            id="agent-publish-fee-preview"
            class={cn(
              "text-xs",
              feeInput().ok && !errorFor("public_fee_credits")
                ? "text-muted-foreground"
                : "text-destructive"
            )}
            aria-live="polite"
            data-testid="agent-publish-fee-preview"
          >
            {feeText(feeInput(), maxFee(), errorFor("public_fee_credits"), t)}
          </p>
        </div>

        <Show when={fieldError() === "form"}>
          <p role="alert" class="text-sm text-destructive">
            <T>Check these settings and try again.</T>
          </p>
        </Show>

        <p class="text-sm text-muted-foreground">
          <T>
            You earn the message fee in Ditto credits. You can spend credits in
            Ditto, but you can’t cash them out. The sender also pays for
            generating the answer.
          </T>
        </p>
        <div class="flex flex-wrap items-center justify-end gap-3">
          {/* The notice above is out of view by here, so the reason is repeated
              beside the button it turns off. */}
          <Show when={needsHandle()}>
            <p
              id="agent-publish-blocked"
              class="min-w-0 flex-1 basis-48 text-sm text-muted-foreground"
            >
              <T>Claim a Ditto handle before you publish an agent.</T>
            </p>
            <Button type="button" variant="outline" onClick={claimHandle}>
              <T>Claim a handle</T>
            </Button>
          </Show>
          <Button
            type="button"
            aria-describedby={
              needsHandle() ? "agent-publish-blocked" : undefined
            }
            disabled={
              needsHandle() ||
              (!!settings()?.public && !dirty()) ||
              save.isPending ||
              !feeInput().ok
            }
            onClick={() => void saveDetails()}
          >
            <Show when={settings()?.public} fallback={<T>Publish agent</T>}>
              <T>Save publish settings</T>
            </Show>
          </Button>
        </div>
        <DialogFailure failure={saveResult.current()} />

        <Show when={settings()?.public}>
          <div class="space-y-2 rounded-xl border border-border p-3 text-sm">
            <Show when={settings()?.talk_url}>
              {(url) => (
                <LinkRow
                  label={t(msg("Talk link"))}
                  url={url()}
                  copyLabel={t(msg("Copy talk link"))}
                />
              )}
            </Show>
            <Show when={settings()?.share_url}>
              {(url) => (
                <LinkRow
                  label={t(msg("Share page"))}
                  url={url()}
                  copyLabel={t(msg("Copy share page link"))}
                />
              )}
            </Show>
          </div>
        </Show>
      </section>
    </Show>
  )
}

function feeText(
  fee: ReturnType<typeof parseCreditsInput>,
  max: number,
  rejected: boolean,
  t: ReturnType<typeof useT>
): string {
  if (!fee.ok) {
    return fee.reason === "max"
      ? t(msg("The most an agent can charge is {{max}} credits."), {
          max: formatCredits(max),
        })
      : t(msg("Enter a whole number of credits."))
  }
  if (rejected) return t(msg("Check this fee and try again."))
  if (fee.credits === 0) return t(msg("Free: people pay only for the answer."))
  return t(msg("≈ {{usd}} per message"), { usd: formatCreditsUSD(fee.credits) })
}

const LinkRow: Component<{
  label: string
  url: string
  copyLabel: string
}> = (props) => {
  const t = useT()
  const linkCopy = createCopyFeedback()
  return (
    <div class="flex min-w-0 flex-wrap items-center justify-between gap-2">
      <div class="min-w-0 flex-1">
        <div class="text-xs text-muted-foreground">{props.label}</div>
        <a
          href={props.url}
          target="_blank"
          rel="noopener noreferrer"
          class="block truncate text-primary underline-offset-2 hover:underline"
        >
          {props.url}
        </a>
      </div>
      <Button
        type="button"
        variant="outline"
        size="sm"
        aria-label={linkCopy.copied() ? t(msg("Copied")) : props.copyLabel}
        onClick={() => void linkCopy.copy(props.url)}
      >
        <span aria-live="polite">
          {linkCopy.copied() ? t(msg("Copied")) : t(msg("Copy"))}
        </span>
      </Button>
      <Show when={linkCopy.outcome(props.url) === "failed"}>
        <p role="alert" class="w-full text-destructive">
          <T>Failed to copy link</T>
        </p>
      </Show>
    </div>
  )
}

export default AgentPublishSection
