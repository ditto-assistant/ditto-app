import { createMemo, createSignal, createUniqueId, Show } from "solid-js"
import { z } from "zod"
import { ProviderMark } from "@/components/modals/Settings/ProviderMark"
import { Check, ExternalLink, Loader2 } from "@/components/shell/AppIcons"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { useUpsertUserKeys, useUserKeyStorage } from "@/hooks/useKeyStorage"
import { msg, T, useT, Var } from "@/i18n"
import { notifyError } from "@/lib/errors/notifyError"
import { validateProviderAPIKeyDraft } from "@/lib/provider-key-validation"
import { queryData } from "@/lib/queryData"
import { useCardOutcome } from "./cardOutcome"

/** The one tool allowed to produce this card (backend trust binding too). */
export const PRESENT_PROVIDER_KEY_CARD_TOOL = "present_provider_key_card"

/**
 * present_provider_key_card's result (backend pkg/services/providerkeycard).
 * The backend names the provider from its key store; nothing in it is a key.
 */
export const ProviderKeyCardSchema = z
  .object({
    kind: z.literal("provider_key_card"),
    provider: z.object({
      id: z
        .string()
        .min(1)
        .max(40)
        .regex(/^[a-z0-9-]+$/),
      name: z.string().trim().min(1).max(80),
      keyUrl: z
        .string()
        .url()
        .refine((url) => url.startsWith("https://"), "an https key page"),
    }),
    replacesSavedKey: z.boolean().optional().default(false),
    /** Ties the card to its person and provider; its "saved" report echoes it. */
    binding: z.string().min(1).max(200),
  })
  .passthrough()

export type ProviderKeyCardValue = z.infer<typeof ProviderKeyCardSchema>

/**
 * "I have a Chutes key" in chat (DITTO-2731): a masked field that saves the
 * key to the encrypted key store with the same call Settings → API Keys makes
 * (PUT /api/v5/key-storage). The key goes from this field to that request and
 * nowhere else: not to the chat, the agent or a log. Once it is saved, the
 * card tells the agent (decision "saved"), which then offers that provider's
 * models.
 */
export function ProviderKeyCard(props: { card: ProviderKeyCardValue }) {
  const t = useT()
  const provider = () => props.card.provider
  const inputID = createUniqueId()
  const helpID = createUniqueId()
  const errorID = createUniqueId()
  const stored = useUserKeyStorage(provider().id)
  const upsert = useUpsertUserKeys()
  const reportOutcome = useCardOutcome()
  const [draft, setDraft] = createSignal("")
  const [saved, setSaved] = createSignal(false)
  const [replacing, setReplacing] = createSignal(false)

  // The original (unlabelled) key: the one chat runs on and this card writes.
  // Only whether it exists is shown; no part of a key is drawn in the chat.
  const savedKey = createMemo(() =>
    queryData(stored)?.keys.find(
      (key) => key.label === "" && key.configured && key.enabled
    )
  )
  const draftError = createMemo(() =>
    draft().trim() ? validateProviderAPIKeyDraft(provider().id, draft()) : null
  )
  const canSave = () => !!draft().trim() && !draftError() && !upsert.isPending

  const save = async () => {
    const key = draft().trim()
    if (!key || draftError() || upsert.isPending) return
    try {
      await upsert.mutate([{ provider: provider().id, key, enabled: true }])
      setDraft("")
      setSaved(true)
      setReplacing(false)
      reportOutcome("saved", undefined, {
        provider: provider().id,
        binding: props.card.binding,
      })
    } catch (error) {
      notifyError(error, t, {
        operation: t(msg("Couldn't save the {{name}} key"), {
          name: provider().name,
        }),
        where: "Chat / API key card",
      })
    }
  }

  return (
    <section
      class="rounded-2xl border border-border bg-card p-4 text-card-foreground"
      data-chat-inline-card
      data-testid="provider-key-card"
      data-provider={provider().id}
      aria-label={t(msg("{{name}} API key"), { name: provider().name })}
    >
      <div class="flex items-start gap-3">
        <ProviderMark providerID={provider().id} />
        <div class="min-w-0 flex-1">
          <h3 class="text-sm font-medium break-words">
            {t(msg("Add your {{name}} API key"), { name: provider().name })}
          </h3>
          <p
            id={helpID}
            class="mt-1 text-sm leading-relaxed text-muted-foreground"
          >
            <T>
              It is saved encrypted to your account and used to run{" "}
              <Var>{provider().name}</Var> models. It never appears in this
              chat.
            </T>
          </p>
        </div>
      </div>

      <Show
        when={!saved() || replacing()}
        fallback={
          <div class="mt-3 flex flex-wrap items-center gap-x-3 gap-y-2">
            <p
              class="flex items-center gap-2 text-sm text-[var(--app-positive,var(--status-positive))]"
              role="status"
            >
              <Check size={14} aria-hidden="true" />
              <span>
                {t(msg("{{name}} key saved"), { name: provider().name })}
              </span>
            </p>
            <Button
              variant="link"
              size="sm"
              class="min-h-11 px-0"
              onClick={() => setReplacing(true)}
            >
              <T>Replace key</T>
            </Button>
          </div>
        }
      >
        <div class="mt-3 space-y-2">
          <label
            for={inputID}
            class="block text-xs font-medium text-muted-foreground"
          >
            <T>API key</T>
          </label>
          <div class="flex flex-col gap-2 sm:flex-row sm:items-start">
            <Input
              id={inputID}
              type="password"
              autocomplete="off"
              autocapitalize="off"
              autocorrect="off"
              spellcheck={false}
              data-1p-ignore="true"
              data-lpignore="true"
              data-bwignore="true"
              data-form-type="other"
              class="h-11 flex-1 font-mono"
              aria-invalid={draftError() ? "true" : "false"}
              aria-describedby={draftError() ? `${helpID} ${errorID}` : helpID}
              placeholder={
                savedKey()
                  ? t(msg("Paste a replacement key"))
                  : t(msg("Paste your {{name}} API key"), {
                      name: provider().name,
                    })
              }
              value={draft()}
              onInput={(event) => setDraft(event.currentTarget.value)}
              onKeyDown={(event) => {
                if (event.key === "Enter") {
                  event.preventDefault()
                  void save()
                }
              }}
            />
            <Button
              type="button"
              class="min-h-11 w-full sm:w-auto"
              disabled={!canSave()}
              aria-busy={upsert.isPending ? "true" : undefined}
              onClick={() => void save()}
            >
              <Show when={upsert.isPending}>
                <Loader2
                  size={14}
                  class="animate-spin motion-reduce:animate-none"
                  aria-hidden="true"
                />
              </Show>
              <T>Save</T>
            </Button>
          </div>
          <Show when={draftError()}>
            {(message) => (
              <p id={errorID} class="text-xs text-destructive">
                {message()}
              </p>
            )}
          </Show>
          <Show when={savedKey()}>
            <p class="text-xs text-muted-foreground">
              {t(
                msg(
                  "A {{name}} key is already saved; saving a new one replaces it."
                ),
                {
                  name: provider().name,
                }
              )}
            </p>
          </Show>
        </div>
      </Show>

      <a
        href={provider().keyUrl}
        target="_blank"
        rel="noopener noreferrer"
        class="mt-2 inline-flex min-h-11 items-center gap-1.5 text-sm font-medium text-primary underline-offset-4 hover:underline"
      >
        {t(msg("Get a {{name}} key"), { name: provider().name })}
        <ExternalLink size={14} aria-hidden="true" />
      </a>
    </section>
  )
}
