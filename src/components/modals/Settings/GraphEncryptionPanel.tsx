import {
  Loader2,
  Lock,
  LockKeyhole,
  ShieldCheck,
  TriangleAlert,
} from "lucide-solid"
import {
  type Accessor,
  type Component,
  createEffect,
  createMemo,
  createSignal,
  createUniqueId,
  For,
  type JSX,
  Match,
  on,
  Show,
  Switch,
} from "solid-js"
import type { GraphEncryption } from "@/api/memoryEncryption"
import { enrolBlockedMessage } from "@/api/memoryEncryptionErrors"
import VaultSetupCard from "@/components/modals/Settings/secrets/VaultSetupCard"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { useConfirmationDialog } from "@/hooks/useConfirmationDialog"
import {
  useEnrolGraphEncryption,
  useGraphEncryption,
  useHideSearchData,
  useInvalidateGraphEncryption,
  useUnsealGraph,
} from "@/hooks/useMemoryEncryption"
import { msg, T, useAppLocale, useT, Var } from "@/i18n"

/**
 * Memory encryption for one graph.
 *
 * Every control here costs the user something real, and three of them cannot
 * be undone from the app — enrolment, concept names, embeddings. This panel's
 * job is to make the cost visible BEFORE the choice and to never offer a
 * control that can only fail:
 *
 * - What a caller may do comes from the SERVER (`canEnrol`,
 *   `enrolBlockedReason`, `canManage`). A non-owner, a company graph or a
 *   shared graph gets a read-only status and a reason, not buttons that 403.
 * - Every one-way action goes through the confirmation dialog, restating what
 *   is lost and that it cannot be turned off.
 * - The headline is driven by the backfill, not by `enrolled`: a graph whose
 *   existing memories are still converting, or failed to, is not "Encrypted".
 * - Sealing is not offered (the backend refuses it). A graph that is already
 *   sealed shows that honestly and can be unsealed, behind a confirmation.
 *
 * Without a secrets vault there is no passphrase to enrol with, so the vault
 * setup card is rendered here rather than leaving a dead-end form.
 */

/** A labelled value in the status summary. */
const StateRow: Component<{
  label: JSX.Element
  muted?: boolean
  children: JSX.Element
}> = (props) => (
  <div class="flex items-baseline justify-between gap-4 py-1.5">
    <dt class="text-sm text-muted-foreground">{props.label}</dt>
    <dd
      class={
        props.muted
          ? "text-sm text-muted-foreground"
          : "text-sm font-medium text-foreground"
      }
    >
      {props.children}
    </dd>
  </div>
)

/** What a choice costs, in the warning colour. */
const Cost: Component<{ id?: string; children: JSX.Element }> = (props) => (
  <p
    id={props.id}
    class="mt-2 flex items-start gap-2 text-sm text-amber-600 dark:text-amber-500"
  >
    <TriangleAlert class="mt-0.5 size-4 shrink-0" aria-hidden="true" />
    <span>{props.children}</span>
  </p>
)

/** One opt-in: what it protects, what it costs, and the action. */
const OptIn: Component<{
  title: JSX.Element
  protects: JSX.Element
  costs: JSX.Element
  enabled: boolean
  complete: boolean
  enabledLabel: JSX.Element
  actionLabel: JSX.Element
  /** Disables the action; `blockedReason` says why and is announced with it. */
  blocked?: boolean
  blockedReason?: JSX.Element
  pending: boolean
  onEnable: () => void
}> = (props) => {
  const costId = createUniqueId()
  const reasonId = createUniqueId()
  return (
    <section class="rounded-lg border border-border p-4">
      <h4 class="text-sm font-semibold text-foreground">{props.title}</h4>
      <p class="mt-1 text-sm text-muted-foreground">{props.protects}</p>
      <Show when={!props.enabled}>
        <Cost id={costId}>{props.costs}</Cost>
      </Show>
      <Show
        when={!props.enabled}
        fallback={
          <p
            class="mt-3 flex items-center gap-2 text-sm font-medium"
            classList={{
              "text-emerald-600 dark:text-emerald-500": props.complete,
              "text-muted-foreground": !props.complete,
            }}
          >
            <Show
              when={props.complete}
              fallback={<Lock class="size-4" aria-hidden="true" />}
            >
              <ShieldCheck class="size-4" aria-hidden="true" />
            </Show>
            {props.enabledLabel}
          </p>
        }
      >
        <Show when={props.blocked}>
          <p id={reasonId} class="mt-2 text-sm text-muted-foreground">
            {props.blockedReason}
          </p>
        </Show>
        {/* The accessible name stays the same while working; aria-busy says
            it is busy instead of swapping the label mid-mutation. */}
        <Button
          class="mt-3"
          variant="outline"
          size="sm"
          disabled={props.blocked || props.pending}
          aria-busy={props.pending}
          aria-describedby={props.blocked ? `${reasonId} ${costId}` : costId}
          onClick={() => props.onEnable()}
        >
          <Show when={props.pending}>
            <Loader2 class="mr-2 size-4 animate-spin" aria-hidden="true" />
          </Show>
          {props.actionLabel}
        </Button>
      </Show>
    </section>
  )
}

/** One conversion state shared by the summary and the option cards. */
const EncryptionModeStatus: Component<{
  state: GraphEncryption
  mode: GraphEncryption["embeddingMode"]
  doneLabel?: JSX.Element
}> = (props) => (
  <Switch fallback={<T>Encrypting…</T>}>
    <Match when={props.mode !== "encrypted"}>
      <T>Not encrypted</T>
    </Match>
    <Match when={props.state.backfillState === "failed"}>
      <T>Encryption failed</T>
    </Match>
    <Match when={props.state.backfillState === "decrypting"}>
      <T>Decrypting…</T>
    </Match>
    <Match when={props.state.backfillState === "done"}>
      {props.doneLabel ?? <T>Encrypted</T>}
    </Match>
  </Switch>
)

/** The summary at the top: what is true about this graph right now. */
const EncryptionStatus: Component<{
  s: Accessor<GraphEncryption>
  count: (n: number) => string
}> = (props) => {
  const s = props.s
  const notYetProtected = () => s().notYetProtected ?? []
  const converting = () =>
    s().backfillState === "pending" || s().backfillState === "running"
  const failed = () => s().enrolled && s().backfillState === "failed"
  const modeLabel = (mode: GraphEncryption["embeddingMode"]) => (
    <EncryptionModeStatus state={s()} mode={mode} />
  )

  return (
    <div
      class="rounded-xl border border-border bg-muted/20 p-4"
      data-testid="memory-encryption-summary"
    >
      <dl>
        <StateRow label={<T>Memories</T>} muted={!s().enrolled}>
          <Switch fallback={<T>Encrypted</T>}>
            <Match when={!s().enrolled}>
              <T>Not encrypted</T>
            </Match>
            <Match when={converting()}>
              <Show
                when={s().unencryptedMemories > 0}
                fallback={<T>Encrypting…</T>}
              >
                <T>
                  Encrypting… <Var>{props.count(s().unencryptedMemories)}</Var>{" "}
                  remaining
                </T>
              </Show>
            </Match>
            <Match when={failed()}>
              <span class="text-destructive">
                <T>Encryption failed</T>
              </span>
            </Match>
            <Match when={s().backfillState === "decrypting"}>
              <T>Decrypting…</T>
            </Match>
          </Switch>
        </StateRow>
        <Show when={s().enrolled}>
          <StateRow label={<T>Search privacy</T>}>
            <Switch fallback={<T>Standard</T>}>
              <Match
                when={
                  s().subjectTextMode === "encrypted" &&
                  s().embeddingMode === "encrypted"
                }
              >
                <EncryptionModeStatus
                  state={s()}
                  mode={s().embeddingMode}
                  doneLabel={<T>Extra privacy</T>}
                />
              </Match>
              <Match when={s().subjectTextMode !== s().embeddingMode}>
                <T>Partly enabled</T>
              </Match>
            </Switch>
          </StateRow>
          <details class="mt-2 text-sm">
            <summary class="cursor-pointer py-2 text-muted-foreground">
              <T>Technical details</T>
            </summary>
            <dl>
              <StateRow
                label={<T>Keyword search</T>}
                muted={s().lexicalSearchDisabled}
              >
                {s().lexicalSearchDisabled ? <T>Off</T> : <T>On</T>}
              </StateRow>
              <StateRow
                label={<T>Concept names</T>}
                muted={s().subjectTextMode !== "encrypted"}
              >
                {modeLabel(s().subjectTextMode)}
              </StateRow>
              <StateRow
                label={<T>Embeddings</T>}
                muted={s().embeddingMode !== "encrypted"}
              >
                {modeLabel(s().embeddingMode)}
              </StateRow>
            </dl>
          </details>
          <Show when={s().tier === "sealed"}>
            <StateRow label={<T>Tier</T>}>
              <T>Sealed</T>
            </StateRow>
          </Show>
        </Show>
      </dl>

      {/* A parked backfill has no retry path the user can reach, so say what
          is and is not protected and who can restart it — "wait" would be a
          promise nothing keeps. */}
      <Show when={failed()}>
        <div class="mt-3 rounded-md bg-destructive/10 p-3 text-sm">
          <p class="font-medium text-destructive">
            <Show
              when={s().backfillError}
              fallback={<T>Ditto didn't record why the conversion stopped.</T>}
            >
              {s().backfillError}
            </Show>
          </p>
          <p class="mt-1 text-muted-foreground">
            <T>
              Some existing content has not finished converting. New writes use
              your selected encryption settings. Contact Ditto support to
              restart the conversion.
            </T>
          </p>
        </div>
      </Show>
      <Show when={s().backfillState === "decrypting"}>
        <p class="mt-3 text-sm text-muted-foreground">
          <T>
            Ditto support is removing encryption from this graph. Keyword search
            comes back when it finishes.
          </T>
        </p>
      </Show>

      {/* Keep exclusions visible even after conversion finishes. */}
      <Show when={notYetProtected().length > 0}>
        <div class="mt-3 border-t border-border pt-3">
          <p class="text-xs text-muted-foreground">
            <T>
              Not every copy is covered. Ditto and its AI providers still read
              your messages to respond.
            </T>
          </p>
          <details class="mt-1 text-xs text-muted-foreground">
            <summary class="cursor-pointer py-2">
              <T>Not covered yet</T>
            </summary>
            <ul class="mt-1 list-inside list-disc">
              <For each={notYetProtected()}>{(x) => <li>{x}</li>}</For>
            </ul>
          </details>
        </div>
      </Show>
    </div>
  )
}

export function GraphEncryptionPanel(props: { kg: Accessor<string> }) {
  const t = useT()
  const { locale } = useAppLocale()
  const { showConfirmationDialog } = useConfirmationDialog()
  const query = useGraphEncryption(props.kg)
  const enrol = useEnrolGraphEncryption()
  const hideSearchData = useHideSearchData()
  const unseal = useUnsealGraph()
  const invalidate = useInvalidateGraphEncryption()

  const headingId = createUniqueId()
  const passphraseId = createUniqueId()
  const enrolCostId = createUniqueId()
  const enrolNoteId = createUniqueId()

  const [passphrase, setPassphrase] = createSignal("")
  // Per-USER, not per-graph: the vault card holds the only copy of the
  // recovery code, so it stays up from the moment the code is shown until the
  // user acknowledges it — through a refetch that reports the vault as
  // configured, and through a graph switch.
  const [holdVaultCard, setHoldVaultCard] = createSignal(false)

  // A passphrase typed for graph A must not be sitting in the field — or be
  // submitted — for graph B.
  createEffect(on(props.kg, () => setPassphrase(""), { defer: true }))

  // Guarded on isSuccess before touching .data: this panel sits inside
  // Settings, whose nearest Suspense boundary is high enough that an unguarded
  // read blanks a whole surface. See AGENTS.md, "Solid Query".
  const state = createMemo<GraphEncryption | undefined>(() =>
    query.isSuccess ? query.data : undefined
  )

  const count = (n: number) => n.toLocaleString(locale())

  // The vault is the prerequisite only when it is the thing standing in the
  // way. A company graph's member with no vault cannot enrol either way, and
  // sending them through vault setup would promise something it cannot give.
  const needsVault = createMemo(() => {
    const s = state()
    return (
      !!s &&
      !s.enrolled &&
      !s.vaultConfigured &&
      (s.canEnrol || s.enrolBlockedReason === "vault_not_configured")
    )
  })
  const showVaultSetup = () => holdVaultCard() || needsVault()

  const aboveCap = (s: GraphEncryption) =>
    !s.privateSearchIndexAvailable && s.memoryCount > s.exhaustiveRescoreCap

  const irreversible = () =>
    t(msg("This can't be turned off from the app once it's on."))

  const confirmEnrol = () => {
    const kgID = props.kg()
    const pass = passphrase()
    if (!kgID || pass.length === 0 || enrol.isPending) return
    showConfirmationDialog({
      title: t(msg("Encrypt this graph?")),
      // The recovery sentence must not overstate: the keyring's server
      // wrapping keeps a standard graph readable in Ditto even if the user
      // loses both passphrase and recovery code. What they lose is the vault.
      content: `${t(msg("Keyword search over this graph stops working. Search by meaning is unaffected."))} ${irreversible()} ${t(msg("If you lose both your vault passphrase and your recovery code, you can't unlock your vault again. This graph stays readable in Ditto, but anything you sealed in your vault is gone for good."))}`,
      confirmLabel: t(msg("Encrypt this graph")),
      variant: "destructive",
      onConfirm: () =>
        enrol.mutate(
          { kgID, passphrase: pass },
          { onSuccess: () => setPassphrase("") }
        ),
    })
  }

  const confirmSearchPrivacy = (s: GraphEncryption) => {
    const kgID = props.kg()
    if (
      !kgID ||
      !s.canManage ||
      hideSearchData.isPending ||
      (aboveCap(s) && s.embeddingMode !== "encrypted")
    )
      return
    showConfirmationDialog({
      title: t(msg("Hide search data too?")),
      content: `${
        s.privateSearchIndexAvailable
          ? t(
              msg(
                "Search data is encrypted too. Search by meaning stays available without a memory-count cutoff. Searches may take longer as your memory grows, especially the first search or after updates while the private index is prepared. Ditto still decrypts the index on its servers to search it."
              )
            )
          : t(
              msg(
                "Search by meaning over this graph stops using an index and gets slower. If the graph grows past {{cap}} memories it turns off entirely; it has {{count}} now."
              ),
              {
                cap: count(s.exhaustiveRescoreCap),
                count: count(s.memoryCount),
              }
            )
      } ${irreversible()}`,
      confirmLabel: t(msg("Hide search data too")),
      variant: "destructive",
      onConfirm: () => hideSearchData.mutate({ kgID }),
    })
  }

  // Unsealing restores capability, so the backend asks nothing — but it turns
  // back on every background reader the owner once agreed to stop, and since
  // sealing is no longer offered it cannot be redone from the app. Both belong
  // in front of the user before the click, not after.
  const confirmUnseal = (s: GraphEncryption) => {
    const kgID = props.kg()
    if (!kgID || unseal.isPending) return
    const resumes = t(
      msg(
        "Everything that runs in the background for this graph starts reading it again without you signed in."
      )
    )
    const oneWay = t(
      msg(
        "Sealing is no longer offered, so you can't seal this graph again from the app."
      )
    )
    // Plain values only: this JSX is built in an event handler, outside any
    // reactive owner, so nothing in it may need tracking (hence no <For>).
    const items: JSX.Element[] = []
    for (const c of s.sealedTierConsequences ?? []) {
      const capability = c.capability
      items.push(<li>{capability}</li>)
    }
    const list =
      items.length > 0 ? (
        <ul class="list-inside list-disc">{items}</ul>
      ) : undefined
    showConfirmationDialog({
      title: t(msg("Unseal this graph?")),
      content: (
        <div class="space-y-2 text-sm text-muted-foreground">
          <p>{resumes}</p>
          {list}
          <p>{oneWay}</p>
        </div>
      ),
      confirmLabel: t(msg("Unseal")),
      variant: "destructive",
      onConfirm: () => unseal.mutate({ kgID }),
    })
  }

  return (
    <section
      aria-labelledby={headingId}
      class="space-y-3"
      data-testid="memory-encryption-settings"
    >
      <div>
        <h3
          id={headingId}
          class="flex items-center gap-2 text-base font-semibold text-foreground"
        >
          <Lock class="size-4" aria-hidden="true" />
          <T>Encryption</T>
        </h3>
        <p class="mt-1 text-sm text-muted-foreground">
          <T>
            Protect stored memories from a database leak. Ditto can still read
            them to help you; this isn't end-to-end encryption.
          </T>
        </p>
      </div>

      <Show
        when={!query.isError}
        fallback={
          <div role="alert" class="space-y-2">
            <p class="text-sm text-destructive">
              <T>Could not load this graph's encryption state.</T>
            </p>
            <Button
              variant="outline"
              size="sm"
              onClick={() => void query.refetch()}
            >
              <T>Try again</T>
            </Button>
          </div>
        }
      >
        <Show when={state()}>
          {(s) => <EncryptionStatus s={s} count={count} />}
        </Show>
      </Show>

      {/* Outside the graph-state blocks on purpose: see holdVaultCard. */}
      <Show when={showVaultSetup()}>
        <section class="space-y-3">
          <p class="text-sm text-muted-foreground">
            <T>
              Encrypting a graph needs a secrets vault: its passphrase is what
              unlocks the graph's key. Set one up here, then come back to turn
              encryption on.
            </T>
          </p>
          <VaultSetupCard
            onRecoveryCodeShown={() => setHoldVaultCard(true)}
            onCreated={() => {
              setHoldVaultCard(false)
              invalidate(props.kg())
            }}
          />
        </section>
      </Show>

      <Show when={!query.isError && state()}>
        {(s) => (
          <Show
            when={s().enrolled}
            fallback={
              <Switch>
                <Match when={s().canEnrol && !holdVaultCard()}>
                  <section class="rounded-lg border border-border p-4">
                    <h4 class="text-sm font-semibold text-foreground">
                      <T>Turn on encryption</T>
                    </h4>
                    <p class="mt-1 text-sm text-muted-foreground">
                      <T>
                        Your vault passphrase unlocks the key this graph is
                        encrypted with.
                      </T>
                    </p>
                    <Cost id={enrolCostId}>
                      <T>
                        Keyword search over this graph stops working. Search by
                        meaning is unaffected. Encryption can't be turned off
                        from the app once it's on.
                      </T>
                    </Cost>
                    <form
                      class="mt-3 flex flex-wrap items-center gap-2"
                      onSubmit={(e) => {
                        e.preventDefault()
                        confirmEnrol()
                      }}
                    >
                      <label class="sr-only" for={passphraseId}>
                        <T>Vault passphrase</T>
                      </label>
                      {/* current-password on purpose: a password manager
                          holding the vault passphrase is the likeliest
                          defence against losing it, and losing it with the
                          recovery code is unrecoverable. */}
                      <Input
                        id={passphraseId}
                        type="password"
                        autocomplete="current-password"
                        class="max-w-xs"
                        placeholder={t(msg("Vault passphrase"))}
                        aria-describedby={enrolNoteId}
                        value={passphrase()}
                        onInput={(e) => setPassphrase(e.currentTarget.value)}
                      />
                      <Button
                        type="submit"
                        size="sm"
                        disabled={passphrase().length === 0 || enrol.isPending}
                        aria-busy={enrol.isPending}
                        aria-describedby={enrolCostId}
                      >
                        <Show when={enrol.isPending}>
                          <Loader2
                            class="mr-2 size-4 animate-spin"
                            aria-hidden="true"
                          />
                        </Show>
                        <T>Encrypt this graph</T>
                      </Button>
                    </form>
                    <p
                      id={enrolNoteId}
                      class="mt-2 text-xs text-muted-foreground"
                    >
                      <T>
                        If you lose both your vault passphrase and your recovery
                        code, you can't unlock your vault again. This graph's
                        memories stay readable in Ditto, but you can't do
                        anything that needs your passphrase, like encrypting
                        another graph, and anything you sealed in your vault is
                        gone for good.
                      </T>
                    </p>
                  </section>
                </Match>
                <Match when={!s().canEnrol && !showVaultSetup()}>
                  <p class="rounded-lg border border-border bg-muted/40 p-4 text-sm text-muted-foreground">
                    {enrolBlockedMessage(s().enrolBlockedReason, t)}
                  </p>
                </Match>
              </Switch>
            }
          >
            <Show
              when={s().canManage}
              fallback={
                <p class="rounded-lg border border-border bg-muted/40 p-4 text-sm text-muted-foreground">
                  <T>Only this graph's owner can change how it is stored.</T>
                </p>
              }
            >
              <OptIn
                title={<T>Search privacy</T>}
                protects={
                  <Switch
                    fallback={
                      <T>
                        Your memories are encrypted. Search data can still
                        reveal topics and meaning; encrypt it for extra privacy.
                      </T>
                    }
                  >
                    <Match
                      when={
                        s().subjectTextMode === "encrypted" &&
                        s().embeddingMode === "encrypted"
                      }
                    >
                      <T>
                        Extra privacy: search data is included in your
                        encryption settings.
                      </T>
                    </Match>
                    <Match when={s().subjectTextMode !== s().embeddingMode}>
                      <T>
                        Search privacy is partly enabled. Finish the update to
                        protect the remaining search data. You can retry if an
                        earlier update stopped.
                      </T>
                    </Match>
                  </Switch>
                }
                costs={
                  s().privateSearchIndexAvailable ? (
                    <T>
                      Search stays available at any memory count, but may take
                      longer as your memory grows. Ditto decrypts search data on
                      its servers. This can't be turned off from the app once
                      it's on.
                    </T>
                  ) : (
                    <T>
                      Search by meaning stops using an index and gets slower.
                      Above <Var>{count(s().exhaustiveRescoreCap)}</Var>{" "}
                      memories it turns off entirely. Partial-word topic search
                      is also limited. This can't be turned off from the app
                      once it's on.
                    </T>
                  )
                }
                enabled={
                  s().embeddingMode === "encrypted" &&
                  s().subjectTextMode === "encrypted"
                }
                complete={s().backfillState === "done"}
                enabledLabel={
                  <EncryptionModeStatus
                    state={s()}
                    mode={s().embeddingMode}
                    doneLabel={<T>Extra privacy is on</T>}
                  />
                }
                actionLabel={<T>Hide search data too</T>}
                blocked={aboveCap(s()) && s().embeddingMode !== "encrypted"}
                blockedReason={
                  <T>
                    This graph has <Var>{count(s().memoryCount)}</Var> memories,
                    more than the <Var>{count(s().exhaustiveRescoreCap)}</Var>{" "}
                    that extra-private search supports. Continuing would turn
                    search by meaning off for this graph entirely, so it isn't
                    offered.
                  </T>
                }
                pending={hideSearchData.isPending}
                onEnable={() => confirmSearchPrivacy(s())}
              />
            </Show>

            {/* Sealing is not offered, whatever the response carries. A graph
                already sealed keeps a truthful description and a way out. */}
            <Show when={s().tier === "sealed"}>
              <section class="rounded-lg border border-border p-4">
                <h4 class="text-sm font-semibold text-foreground">
                  <T>This graph is sealed</T>
                </h4>
                <p class="mt-1 text-sm text-muted-foreground">
                  <T>
                    Ditto won't read this graph unless you are signed in and
                    have unlocked your vault, so features that run in the
                    background for it are stopped. This is a rule Ditto's
                    servers follow, not a lock they can't open.
                  </T>
                </p>
                <Show
                  when={s().canManage}
                  fallback={
                    <p class="mt-2 text-sm text-muted-foreground">
                      <T>Only this graph's owner can unseal it.</T>
                    </p>
                  }
                >
                  <Button
                    class="mt-3"
                    variant="outline"
                    size="sm"
                    disabled={unseal.isPending}
                    aria-busy={unseal.isPending}
                    onClick={() => confirmUnseal(s())}
                  >
                    <LockKeyhole class="mr-2 size-4" aria-hidden="true" />
                    <T>Unseal this graph</T>
                  </Button>
                </Show>
              </section>
            </Show>
          </Show>
        )}
      </Show>
    </section>
  )
}
