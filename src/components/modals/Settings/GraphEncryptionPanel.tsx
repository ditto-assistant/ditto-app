import { ChevronDown, Loader2, Lock, ShieldCheck } from "lucide-solid"
import {
  type Accessor,
  createEffect,
  createMemo,
  createSignal,
  createUniqueId,
  For,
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
import { msg, T, useAppLocale, useT, Var } from "@/i18n"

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

/**
 * What the progress bar may honestly claim while converting. `percent` is null
 * when nothing is measurable (an older backend, an empty graph), and the bar
 * is then indeterminate. It stops at 99: after the last counted row the
 * backfill still seals derived copies and verifies, and only "done" ends that.
 */
export function encryptionProgress(s: GraphEncryption): {
  percent: number | null
  memories?: { done: number; total: number }
  searchData?: { done: number; total: number }
  verifying: boolean
} {
  const p = s.conversionProgress
  if (!p) return { percent: null, verifying: false }
  const memories = Math.min(p.memoriesEncrypted, p.memoriesTotal)
  const searchData = Math.min(p.searchDataEncrypted, p.searchDataTotal)
  const total = p.memoriesTotal + p.searchDataTotal
  const done = memories + searchData
  return {
    percent: total > 0 ? Math.min(99, Math.floor((done * 100) / total)) : null,
    memories: { done: memories, total: p.memoriesTotal },
    searchData:
      p.searchDataTotal > 0
        ? { done: searchData, total: p.searchDataTotal }
        : undefined,
    verifying: done === total,
  }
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
  const progressID = createUniqueId()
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
    props.kg,
    () => {
      setPassphrase("")
      // Keep the one-time recovery kit visible even if the graph changes.
      // Its acknowledgement must NEVER authorize the newly selected graph.
      if (!holdRecovery()) setDraft(null)
    },
    { defer: true }
  )
  const state = createMemo(() => (query.isSuccess ? query.data : undefined))
  const status = () => {
    const s = state()
    return s ? memoryEncryptionStatus(s) : "off"
  }
  const progress = () => {
    const s = state()
    return s ? encryptionProgress(s) : { percent: null, verifying: false }
  }
  const n = (v: number) => v.toLocaleString(locale())
  const needsVault = (s: GraphEncryption) =>
    s.unifiedEncryptionAvailable === true &&
    s.enableBlockedReason === "vault_not_configured"
  const canStart = (s: GraphEncryption) =>
    s.unifiedEncryptionAvailable === true &&
    (s.canEnableEncryption === true || needsVault(s))
  const actionLabel = () => t(msg("Encrypt my memories"))
  const statusLabel = () =>
    ({
      off: t(msg("Not encrypted")),
      partial: t(msg("Not fully encrypted")),
      working: t(msg("Encrypting…")),
      attention: t(msg("Needs attention")),
      decrypting: t(msg("Decrypting…")),
      done: t(msg("Encrypted")),
    })[status()]
  const submit = (pass: string, kgID: string) => {
    if (disposed || kgID !== props.kg() || !pass || enable.isPending) return
    const s = state()
    if (!s || s.kgId !== kgID || !canStart(s)) return
    enable
      .mutate({ kgID, passphrase: pass })
      .then(() => {
        if (!disposed) {
          setDraft(null)
          setHoldRecovery(false)
        }
      })
      .catch(() => {})
      .finally(() => {
        if (!disposed) setPassphrase("")
      })
  }
  const begin = () => {
    const s = state()
    if (!s || s.kgId !== props.kg() || !canStart(s) || enable.isPending) return
    setDraft({ kgID: props.kg(), needsVault: needsVault(s) })
  }

  return (
    <section
      aria-labelledby={headingID}
      class="space-y-3 rounded-xl border border-border bg-card p-4 sm:p-5"
      data-testid="memory-encryption-settings"
    >
      <div class="flex flex-wrap items-center justify-between gap-3">
        <h3
          id={headingID}
          class="flex items-center gap-2 text-base font-semibold"
        >
          <Lock class="size-4" aria-hidden="true" />
          <T>Protect your memories</T>
        </h3>
        <Show when={state() && !query.isError}>
          <span
            role="status"
            class={[
              "flex shrink-0 items-center gap-1.5 text-sm",
              {
                "text-emerald-600 dark:text-emerald-500": status() === "done",
                "text-muted-foreground": status() !== "done",
              },
            ]}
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
        <T>Keep your saved memories protected with a passphrase.</T>
      </p>
      <Show when={query.isError}>
        <div role="alert" class="space-y-2">
          <p class="text-sm text-destructive">
            <T>Couldn't load encryption status.</T>
          </p>
          <Button
            variant="outline"
            class="min-h-11"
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
              <div class="space-y-2">
                <div
                  class="h-2 overflow-hidden rounded-full bg-muted"
                  role="progressbar"
                  aria-label={t(msg("Encryption progress"))}
                  aria-describedby={progressID}
                  aria-valuemin={0}
                  aria-valuemax={100}
                  aria-valuenow={progress().percent ?? undefined}
                  data-testid="memory-encryption-progress"
                >
                  <div
                    class={[
                      "h-full bg-primary transition-[width] duration-300",
                      {
                        "motion-safe:animate-pulse":
                          progress().percent === null,
                      },
                    ]}
                    style={{ width: `${progress().percent ?? 100}%` }}
                  />
                </div>
                <p id={progressID} class="text-xs text-muted-foreground">
                  <Show
                    when={progress().memories}
                    fallback={
                      <Show when={s().unencryptedMemories > 0}>
                        <T>
                          <span>{n(s().unencryptedMemories)}</span> memories
                          remaining.
                        </T>
                      </Show>
                    }
                  >
                    {(m) => (
                      <Show
                        when={!progress().verifying}
                        fallback={<T>Checking that everything is protected…</T>}
                      >
                        <T>
                          Saved memories: <Var>{n(m().done)}</Var> of{" "}
                          <Var>{n(m().total)}</Var>
                        </T>
                        <Show when={progress().searchData}>
                          {(d) => (
                            <>
                              {" · "}
                              <T>
                                Search data: <Var>{n(d().done)}</Var> of{" "}
                                <Var>{n(d().total)}</Var>
                              </T>
                            </>
                          )}
                        </Show>
                      </Show>
                    )}
                  </Show>
                </p>
                <p class="text-sm text-muted-foreground">
                  <T>
                    You can keep using Ditto while we encrypt your memories.
                  </T>
                </p>
              </div>
            </Show>
            <Show when={status() === "partial"}>
              <p class="text-sm text-muted-foreground">
                <T>
                  Finish protecting your memories with your existing passphrase.
                </T>
              </p>
            </Show>
            <Show when={status() === "attention"}>
              <p class="text-sm text-destructive">
                <Show
                  when={s().tier === "sealed"}
                  fallback={
                    <T>
                      Encryption needs another try. Enter your passphrase to
                      continue, or contact support if it stops again.
                    </T>
                  }
                >
                  <T>
                    This Memory is sealed. Its owner can restore background
                    access under About encryption.
                  </T>
                </Show>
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
                <Button
                  class="min-h-11 w-full sm:w-auto"
                  onClick={begin}
                  disabled={enable.isPending}
                >
                  {actionLabel()}
                </Button>
              </Show>
            </Show>
            <details class="group text-xs text-muted-foreground">
              <summary class="flex min-h-11 cursor-pointer items-center justify-between gap-2">
                <T>About encryption</T>
                <ChevronDown
                  class="size-4 shrink-0 transition-transform group-open:rotate-180"
                  aria-hidden="true"
                />
              </summary>
              <p class="mt-1">
                <T>
                  Protects saved memories and the information used to find them.
                  Ditto can still read them to answer you. This protects against
                  a database leak; it isn't end-to-end encryption.
                </T>
              </p>
              <p class="mt-2">
                <T>
                  Search by meaning still works, but may take longer for large
                  Memories. Keyword search is unavailable. AI providers still
                  receive readable text to answer you.
                </T>
              </p>
              <p class="mt-2">
                <T>
                  This protects the selected Memory, not every copy of your
                  chats or files. Account-wide AI request storage is managed
                  separately.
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
              <Show when={s().tier === "sealed" && s().canManage}>
                <p class="mt-2">
                  <T>
                    Restore background access to finish protecting this Memory.
                  </T>
                </p>
                <Button
                  variant="outline"
                  class="mt-2 min-h-11"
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
                Search by meaning still works. Keyword search will be
                unavailable. Encryption can't be turned off from the app.
              </T>
            </p>
            <Show
              when={d().needsVault}
              fallback={
                <form
                  class="space-y-3"
                  onSubmit={(e) => {
                    e.preventDefault()
                    submit(passphrase(), d().kgID)
                  }}
                >
                  <label class="block text-sm font-medium" for={passphraseID}>
                    <T>Your passphrase</T>
                  </label>
                  <Input
                    id={passphraseID}
                    class="min-h-11 w-full"
                    type="password"
                    autocomplete="current-password"
                    placeholder={t(msg("Enter your passphrase"))}
                    aria-describedby={consentID}
                    value={passphrase()}
                    onInput={(e) => setPassphrase(e.currentTarget.value)}
                    disabled={enable.isPending}
                  />
                  <Button
                    type="submit"
                    class="min-h-11 w-full sm:w-auto"
                    disabled={!passphrase() || enable.isPending}
                    aria-busy={enable.isPending ? "true" : "false"}
                  >
                    <T>Encrypt my memories</T>
                  </Button>
                </form>
              }
            >
              <VaultSetupCard
                purpose="memories"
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
                class="min-h-11"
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
