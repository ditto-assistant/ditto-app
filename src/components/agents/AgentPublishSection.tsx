import { useMutation, useQueryClient } from "@tanstack/solid-query"
import {
  type Component,
  createEffect,
  createMemo,
  createSignal,
  Show,
} from "solid-js"
import {
  type AgentPublishResponse,
  AgentPublishResponseSchema,
  type AgentPublishSettings,
  type AgentPublishUpdate,
  agentPublishUrl,
  PUBLISH_NAME_MAX,
  PUBLISH_TEXT_MAX,
  type PublishField,
  publishRefusal,
  saveAgentPublish,
} from "@/api/agentPublish"
import { Button } from "@/components/ui/button"
import { Switch } from "@/components/ui/switch"
import { useAuth } from "@/hooks/useAuth"
import { requestSettings } from "@/hooks/useHomeScreen"
import { msg, T, useT } from "@/i18n"
import { copyTextToClipboard } from "@/lib/clipboard"
import { notifyError } from "@/lib/errors"
import {
  formatCredits,
  formatCreditsUSD,
  parseCreditsInput,
} from "@/lib/peerPrice"
import { queryData } from "@/lib/queryData"
import { toast } from "@/lib/toast"
import { useDittoQuery } from "@/lib/useDittoQuery"
import { cn } from "@/lib/utils"

export const AGENT_PUBLISH_QUERY_KEY = "agentPublish"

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
export const AgentPublishSection: Component<{ agentId: string }> = (props) => {
  const t = useT()
  const auth = useAuth()
  const queryClient = useQueryClient()

  const queryKey = () => [AGENT_PUBLISH_QUERY_KEY, props.agentId]
  const query = useDittoQuery({
    queryKey,
    url: () => agentPublishUrl(props.agentId),
    schema: AgentPublishResponseSchema,
    enabled: () => !!props.agentId,
    retry: false,
    staleTime: 30_000,
  })
  const view = () => queryData(query)
  const settings = () => view()?.settings
  const maxFee = () => view()?.max_fee_credits ?? 0

  const [draft, setDraft] = createSignal<Draft | null>(null)
  const [fieldError, setFieldError] = createSignal<PublishField | "form">()
  const [needsUsername, setNeedsUsername] = createSignal(false)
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
      setFieldError(undefined)
      setNeedsUsername(false)
    }
  )

  const feeInput = createMemo(() =>
    parseCreditsInput(draft()?.fee ?? "", maxFee())
  )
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

  const save = useMutation(() => ({
    mutationFn: async (update: AgentPublishUpdate) => {
      const user = auth.user()
      if (!user) throw new Error("Not signed in")
      const next = await saveAgentPublish(props.agentId, update, user)
      return { next, key: [...queryKey(), user.uid] }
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
  ): Promise<boolean> => {
    setFieldError(undefined)
    setNeedsUsername(false)
    try {
      const { next } = await save.mutate(update)
      // Flipping the toggle saves only `public`: unsaved details stay.
      if (next.settings && !keepEdits) setDraft(draftFrom(next.settings))
      return true
    } catch (error) {
      const refusal = publishRefusal(error)
      if (refusal?.kind === "field") {
        setFieldError(refusal.field ?? "form")
      } else if (refusal?.kind === "needs_username") {
        setNeedsUsername(true)
      } else if (refusal?.kind === "unavailable") {
        // The section hides once the refetch says so; say why first.
        toast.error(
          t(msg("Publishing agents isn't available on your account right now."))
        )
        void query.refetch()
      } else {
        notifyError(error, t, {
          operation: t(msg("Couldn't save this agent's publish settings")),
          where: "Edit agent › Publish",
        })
      }
      return false
    }
  }

  const togglePublic = async (next: boolean) => {
    if (save.isPending) return
    const ok = await submit({ public: next }, dirty())
    if (ok) {
      toast.success(
        next
          ? t(msg("Anyone on Ditto can now message this agent"))
          : t(msg("This agent is private again"))
      )
    }
  }

  const saveDetails = async () => {
    const d = draft()
    const fee = feeInput()
    if (!d || save.isPending) return
    if (!fee.ok) {
      setFieldError("public_fee_credits")
      return
    }
    const ok = await submit({
      public_name: d.name.trim(),
      public_description: d.description.trim(),
      shared_note: d.sharedNote.trim(),
      public_fee_credits: fee.credits,
    })
    if (ok) toast.success(t(msg("Publish settings saved")))
  }

  const update = (patch: Partial<Draft>) =>
    setDraft((current) => (current ? { ...current, ...patch } : current))

  const copy = (text: string) =>
    void copyTextToClipboard(text).then((copied) => {
      if (copied) toast.success(t(msg("Link copied")))
    })

  const errorFor = (field: PublishField) => fieldError() === field

  return (
    <Show when={view()?.available && settings() && draft()}>
      <section
        class="space-y-4"
        aria-labelledby="agent-publish-heading"
        data-testid="agent-publish-section"
      >
        <h3 id="agent-publish-heading" class="text-base font-semibold">
          <T>Publish</T>
        </h3>

        <div class="flex items-center justify-between gap-3 rounded-xl border border-border p-3">
          <span class="min-w-0 text-sm font-medium">
            <T>Anyone on Ditto can message this agent</T>
          </span>
          <Switch
            aria-label={t(msg("Anyone on Ditto can message this agent"))}
            checked={!!settings()?.public}
            disabled={save.isPending}
            onChange={(next) => void togglePublic(next)}
          />
        </div>

        <Show when={needsUsername() || view()?.needs_username}>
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
              onClick={() => requestSettings("general")}
            >
              <T>Claim a handle</T>
            </Button>
          </div>
        </Show>

        <div class="space-y-1.5">
          <label for="agent-publish-name" class="text-sm font-medium">
            <T>Public name</T>
          </label>
          <input
            id="agent-publish-name"
            type="text"
            maxlength={PUBLISH_NAME_MAX}
            value={draft()?.name ?? ""}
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
          <label for="agent-publish-description" class="text-sm font-medium">
            <T>Public description</T>
          </label>
          <textarea
            id="agent-publish-description"
            rows={3}
            maxlength={PUBLISH_TEXT_MAX}
            value={draft()?.description ?? ""}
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
          <label for="agent-publish-shared-note" class="text-sm font-medium">
            <T>What this agent may share</T>
          </label>
          <textarea
            id="agent-publish-shared-note"
            rows={3}
            maxlength={PUBLISH_TEXT_MAX}
            value={draft()?.sharedNote ?? ""}
            onInput={(e) => update({ sharedNote: e.currentTarget.value })}
            placeholder={t(
              msg("e.g. My public travel plans, nothing about my work.")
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
          <label for="agent-publish-fee" class="text-sm font-medium">
            <T>Fee per message (credits)</T>
          </label>
          <input
            id="agent-publish-fee"
            type="text"
            inputmode="numeric"
            autocomplete="off"
            value={draft()?.fee ?? ""}
            onInput={(e) => update({ fee: e.currentTarget.value })}
            aria-invalid={
              errorFor("public_fee_credits") || !feeInput().ok
                ? "true"
                : undefined
            }
            aria-describedby="agent-publish-fee-preview"
            class={inputClass}
          />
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

        <div class="flex justify-end">
          <Button
            type="button"
            disabled={!dirty() || save.isPending}
            onClick={() => void saveDetails()}
          >
            <T>Save publish settings</T>
          </Button>
        </div>

        <Show when={settings()?.public}>
          <div class="space-y-2 rounded-xl border border-border p-3 text-sm">
            <Show when={settings()?.talk_url}>
              {(url) => (
                <LinkRow
                  label={t(msg("Talk link"))}
                  url={url()}
                  onCopy={() => copy(url())}
                  copyLabel={t(msg("Copy talk link"))}
                />
              )}
            </Show>
            <Show when={settings()?.share_url}>
              {(url) => (
                <LinkRow
                  label={t(msg("Share page"))}
                  url={url()}
                  onCopy={() => copy(url())}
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
  onCopy: () => void
}> = (props) => (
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
      aria-label={props.copyLabel}
      onClick={props.onCopy}
    >
      <T>Copy</T>
    </Button>
  </div>
)

export default AgentPublishSection
