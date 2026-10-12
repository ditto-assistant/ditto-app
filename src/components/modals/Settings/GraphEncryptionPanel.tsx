import { Loader2, Lock, ShieldCheck } from "lucide-solid"
import {
  type Accessor,
  createEffect,
  createMemo,
  createSignal,
  createUniqueId,
  For,
  on,
  onCleanup,
  Show,
} from "solid-js"
import type { GraphEncryption } from "@/api/memoryEncryption"
import { enrolBlockedMessage } from "@/api/memoryEncryptionErrors"
import VaultSetupCard from "@/components/modals/Settings/secrets/VaultSetupCard"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { useConfirmationDialog } from "@/hooks/useConfirmationDialog"
import {
  useEnableGraphEncryption,
  useGraphEncryption,
  useInvalidateGraphEncryption,
  useUnsealGraph,
} from "@/hooks/useMemoryEncryption"
import { msg, T, useAppLocale, useT } from "@/i18n"

/** One storage policy. Never call a partial or unfinished conversion encrypted. */
export function memoryEncryptionStatus(
  s: GraphEncryption
): "off" | "partial" | "working" | "attention" | "decrypting" | "done" {
  if (!s.enrolled) return "off"
  if (s.backfillState === "decrypting") return "decrypting"
  if (s.backfillState === "failed" || s.tier !== "standard") return "attention"
  if (s.backfillState === "pending" || s.backfillState === "running")
    return "working"
  if (s.subjectTextMode !== "encrypted" || s.embeddingMode !== "encrypted")
    return "partial"
  if (s.backfillState !== "done" || s.unencryptedMemories !== 0)
    return "attention"
  return "done"
}

export function GraphEncryptionPanel(props: { kg: Accessor<string> }) {
  const t = useT()
  const { locale } = useAppLocale()
  const query = useGraphEncryption(props.kg)
  const enable = useEnableGraphEncryption()
  const invalidate = useInvalidateGraphEncryption()
  const unseal = useUnsealGraph()
  const { showConfirmationDialog } = useConfirmationDialog()
  const headingID = createUniqueId()
  const passphraseID = createUniqueId()
  const consentID = createUniqueId()
  const [passphrase, setPassphrase] = createSignal("")
  const [draft, setDraft] = createSignal<{
    kgID: string
    needsVault: boolean
  } | null>(null)
  const [holdRecovery, setHoldRecovery] = createSignal(false)
  let disposed = false
  onCleanup(() => {
    disposed = true
    setPassphrase("")
    setDraft(null)
  })
  createEffect(
    on(
      props.kg,
      () => {
        setPassphrase("")
        // Keep the one-time recovery kit visible even if the graph changes.
        // Its acknowledgement must NEVER authorize the newly selected graph.
        if (!holdRecovery()) setDraft(null)
      },
      { defer: true }
    )
  )
  const state = createMemo(() => (query.isSuccess ? query.data : undefined))
  const status = () => {
    const s = state()
    return s ? memoryEncryptionStatus(s) : "off"
  }
  const needsVault = (s: GraphEncryption) =>
    s.unifiedEncryptionAvailable === true &&
    s.enableBlockedReason === "vault_not_configured"
  const canStart = (s: GraphEncryption) =>
    s.unifiedEncryptionAvailable === true &&
    (s.canEnableEncryption === true || needsVault(s))
  const actionLabel = () =>
    status() === "partial"
      ? t(msg("Complete encryption"))
      : status() === "attention"
        ? t(msg("Retry encryption"))
        : t(msg("Encrypt"))
  const statusLabel = () =>
    ({
      off: t(msg("Not encrypted")),
      partial: t(msg("Encryption incomplete")),
      working: t(msg("Encrypting…")),
      attention: t(msg("Needs attention")),
      decrypting: t(msg("Decrypting…")),
      done: t(msg("Encrypted")),
    })[status()]
  const submit = (pass: string, kgID: string) => {
    if (disposed || kgID !== props.kg() || !pass || enable.isPending) return
    const s = state()
    if (!s || s.kgId !== kgID || !canStart(s)) return
    enable.mutate(
      { kgID, passphrase: pass },
      {
        onSuccess: () => {
          if (!disposed) {
            setDraft(null)
            setHoldRecovery(false)
          }
        },
        onSettled: () => {
          if (!disposed) setPassphrase("")
        },
      }
    )
  }
  const begin = () => {
    const s = state()
    if (!s || s.kgId !== props.kg() || !canStart(s) || enable.isPending) return
    setDraft({ kgID: props.kg(), needsVault: needsVault(s) })
  }

  return (
    <section
      aria-labelledby={headingID}
      class="space-y-3"
      data-testid="memory-encryption-settings"
    >
      <div class="flex items-center justify-between gap-3">
        <h3
          id={headingID}
          class="flex items-center gap-2 text-base font-semibold"
        >
          <Lock class="size-4" aria-hidden="true" />
          <T>Encryption</T>
        </h3>
        <Show when={state() && !query.isError}>
          <span
            role="status"
            class="flex items-center gap-1.5 text-sm"
            classList={{
              "text-emerald-600 dark:text-emerald-500": status() === "done",
              "text-muted-foreground": status() !== "done",
            }}
          >
            <Show when={status() === "done"}>
              <ShieldCheck class="size-4" aria-hidden="true" />
            </Show>
            <Show when={status() === "working"}>
              <Loader2 class="size-4 animate-spin" aria-hidden="true" />
            </Show>
            {statusLabel()}
          </span>
        </Show>
      </div>
      <p class="text-sm text-muted-foreground">
        <T>
          Protect this Memory and its search data from a database leak. Ditto
          still decrypts them to help you; this isn't end-to-end encryption.
        </T>
      </p>
      <Show when={query.isError}>
        <div role="alert" class="space-y-2">
          <p class="text-sm text-destructive">
            <T>Couldn't load encryption status.</T>
          </p>
          <Button
            variant="outline"
            size="sm"
            onClick={() => void query.refetch()}
          >
            <T>Try again</T>
          </Button>
        </div>
      </Show>
      <Show when={!query.isError && state()}>
        {(s) => (
          <>
            <Show when={status() === "working"}>
              <p class="text-sm text-muted-foreground">
                <T>
                  You can keep using this Memory while existing content is
                  encrypted.
                </T>{" "}
                <Show when={s().unencryptedMemories > 0}>
                  <T>
                    <span>
                      {s().unencryptedMemories.toLocaleString(locale())}
                    </span>{" "}
                    memories remaining.
                  </T>
                </Show>
              </p>
            </Show>
            <Show when={status() === "partial"}>
              <p class="text-sm text-muted-foreground">
                <T>
                  Earlier encryption didn't include all search data. Complete it
                  using your existing vault passphrase.
                </T>
              </p>
            </Show>
            <Show when={status() === "attention"}>
              <p class="text-sm text-destructive">
                <T>
                  Some existing content hasn't finished converting. Retry with
                  your vault passphrase, or contact support if it stops again.
                </T>
              </p>
            </Show>
            <Show
              when={
                !draft() &&
                status() !== "done" &&
                status() !== "working" &&
                status() !== "decrypting"
              }
            >
              <Show
                when={canStart(s())}
                fallback={
                  <p class="text-sm text-muted-foreground">
                    {s().unifiedEncryptionAvailable ? (
                      enrolBlockedMessage(s().enableBlockedReason ?? "", t)
                    ) : (
                      <T>
                        This preview needs the updated encryption backend.
                        Nothing has been changed.
                      </T>
                    )}
                  </p>
                }
              >
                <Button size="sm" onClick={begin}>
                  {actionLabel()}
                </Button>
              </Show>
            </Show>
            <details class="text-xs text-muted-foreground">
              <summary class="cursor-pointer py-2">
                <T>What this covers</T>
              </summary>
              <p class="mt-1">
                <T>
                  Includes this Memory's stored content, topic names and search
                  vectors, plus graph-scoped chat and tool records supported by
                  Ditto. Search by meaning and topics remains available without
                  a memory-count cutoff, but may take longer as your Memory
                  grows.
                </T>
              </p>
              <p class="mt-2">
                <T>
                  Keyword search is unavailable after encryption. AI providers
                  still process plaintext to answer you. Encrypting one Memory
                  does not enroll account-wide retained AI traffic.
                </T>
              </p>
              <Show when={(s().notYetProtected ?? []).length > 0}>
                <p class="mt-2 font-medium">
                  <T>Other copies not covered</T>
                </p>
                <ul class="mt-1 list-inside list-disc space-y-1">
                  <For each={s().notYetProtected ?? []}>
                    {(item) => <li>{item}</li>}
                  </For>
                </ul>
              </Show>
              <Show when={s().backfillError}>
                <p class="mt-2 break-words">
                  <T>Conversion detail:</T> {s().backfillError}
                </p>
              </Show>
              <Show when={s().tier === "sealed" && s().canManage}>
                <p class="mt-2">
                  <T>
                    This legacy Memory is sealed. Background access must be
                    restored before completing encryption.
                  </T>
                </p>
                <Button
                  variant="outline"
                  size="sm"
                  class="mt-2"
                  disabled={unseal.isPending}
                  onClick={() => {
                    const kgID = props.kg()
                    showConfirmationDialog({
                      title: t(msg("Restore background access?")),
                      content: t(
                        msg(
                          "Ditto's background jobs will be able to read this Memory again. Sealing can't be re-enabled from the app."
                        )
                      ),
                      confirmLabel: t(msg("Restore access")),
                      onConfirm: () => unseal.mutate({ kgID }),
                    })
                  }}
                >
                  <T>Restore background access</T>
                </Button>
              </Show>
            </details>
          </>
        )}
      </Show>
      {/* Not nested in the query state: refetch must not discard the only kit. */}
      <Show when={draft()}>
        {(d) => (
          <div class="space-y-3 rounded-xl border border-border bg-muted/20 p-4">
            <p id={consentID} class="text-sm text-muted-foreground">
              <T>
                Encrypt this Memory and its search data. Keyword search will be
                unavailable; search by meaning and topics stays available.
                Encryption can't be turned off from the app.
              </T>
            </p>
            <Show
              when={d().needsVault}
              fallback={
                <form
                  class="flex flex-wrap items-center gap-2"
                  onSubmit={(e) => {
                    e.preventDefault()
                    submit(passphrase(), d().kgID)
                  }}
                >
                  <label class="sr-only" for={passphraseID}>
                    <T>Vault passphrase</T>
                  </label>
                  <Input
                    id={passphraseID}
                    class="min-w-0 flex-1"
                    type="password"
                    autocomplete="current-password"
                    placeholder={t(msg("Vault passphrase"))}
                    aria-describedby={consentID}
                    value={passphrase()}
                    onInput={(e) => setPassphrase(e.currentTarget.value)}
                    disabled={enable.isPending}
                  />
                  <Button
                    type="submit"
                    size="sm"
                    disabled={!passphrase() || enable.isPending}
                    aria-busy={enable.isPending}
                  >
                    <T>Confirm encryption</T>
                  </Button>
                </form>
              }
            >
              <VaultSetupCard
                onSetupStarted={() => setHoldRecovery(true)}
                onSetupFailed={() => {
                  setHoldRecovery(false)
                  if (props.kg() !== d().kgID) setDraft(null)
                }}
                onRecoveryCodeShown={() => setHoldRecovery(true)}
                onCreated={() => invalidate(props.kg())}
                onCreatedWithPassphrase={(pass) => {
                  setHoldRecovery(false)
                  const kgID = d().kgID
                  // A graph switch invalidates this consent, not the newly saved vault.
                  if (props.kg() !== kgID) {
                    setDraft(null)
                    return
                  }
                  // On failure let the user retry their now-existing vault, without setup.
                  setDraft({ kgID, needsVault: false })
                  submit(pass, kgID)
                }}
              />
            </Show>
            <Show when={!holdRecovery()}>
              <Button
                variant="ghost"
                size="sm"
                disabled={enable.isPending}
                onClick={() => {
                  setPassphrase("")
                  setDraft(null)
                }}
              >
                <T>Cancel</T>
              </Button>
            </Show>
          </div>
        )}
      </Show>
    </section>
  )
}
