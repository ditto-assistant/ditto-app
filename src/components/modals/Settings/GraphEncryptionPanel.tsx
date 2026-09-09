import { Lock, LockKeyhole, ShieldCheck, TriangleAlert } from "lucide-solid"
import {
  Accessor,
  Component,
  createMemo,
  createSignal,
  For,
  type JSX,
  Show,
} from "solid-js"
import type { GraphEncryption } from "@/api/memoryEncryption"
import { Button } from "@/components/ui/button"
import { Switch } from "@/components/ui/switch"
import { Input } from "@/components/ui/input"
import {
  useEnrolGraphEncryption,
  useGraphEncryption,
  useSealEmbeddings,
  useSealSubjectText,
  useSetEncryptionTier,
} from "@/hooks/useMemoryEncryption"

/**
 * Memory encryption for one graph.
 *
 * The backend has four independent controls and each costs the user something
 * real. This panel's whole job is to make the cost visible BEFORE the choice,
 * which is why every switch here is a disclosure with a button under it rather
 * than a toggle:
 *
 *   enrol            — protects the corpus; loses keyword search
 *   concept names    — loses indexed substring search over concepts
 *   embeddings       — loses approximate nearest-neighbour search
 *   sealed tier      — turns off every surface that runs without you present
 *
 * The consequence lists are rendered from the SERVER's response, never
 * hardcoded. A CI check on the backend keeps its list complete, so a capability
 * added there appears here without a frontend change — and, more to the point,
 * cannot be silently omitted from what a user is shown.
 */

/** A row of state with a label, for the summary at the top. */
const StateRow: Component<{ label: string; value: string; muted?: boolean }> = (
  props
) => (
  <div class="flex items-baseline justify-between gap-4 py-1.5">
    <span class="text-sm text-muted-foreground">{props.label}</span>
    <span
      class={
        props.muted
          ? "text-sm text-muted-foreground"
          : "text-sm font-medium text-foreground"
      }
    >
      {props.value}
    </span>
  </div>
)

/** One opt-in: what it protects, what it costs, and the action. */
const OptIn: Component<{
  title: string
  protects: string
  costs: string
  enabled: boolean
  enabledLabel: string
  actionLabel: string
  disabled?: boolean
  pending?: boolean
  onEnable: () => void
  children?: JSX.Element
}> = (props) => (
  <section class="rounded-lg border border-border p-4">
    <h4 class="text-sm font-semibold text-foreground">{props.title}</h4>
    <p class="mt-1 text-sm text-muted-foreground">{props.protects}</p>
    <p class="mt-2 flex items-start gap-2 text-sm text-amber-600 dark:text-amber-500">
      <TriangleAlert class="mt-0.5 size-4 shrink-0" aria-hidden="true" />
      <span>{props.costs}</span>
    </p>
    {props.children}
    <Show
      when={!props.enabled}
      fallback={
        <p class="mt-3 flex items-center gap-2 text-sm font-medium text-emerald-600 dark:text-emerald-500">
          <ShieldCheck class="size-4" aria-hidden="true" />
          {props.enabledLabel}
        </p>
      }
    >
      <Button
        class="mt-3"
        variant="outline"
        size="sm"
        disabled={props.disabled || props.pending}
        onClick={() => props.onEnable()}
      >
        {props.pending ? "Working…" : props.actionLabel}
      </Button>
    </Show>
  </section>
)

export function GraphEncryptionPanel(props: { kg: Accessor<string> }) {
  const query = useGraphEncryption(props.kg)
  const enrol = useEnrolGraphEncryption(props.kg)
  const sealSubjects = useSealSubjectText(props.kg)
  const sealEmbeddings = useSealEmbeddings(props.kg)
  const setTier = useSetEncryptionTier(props.kg)

  const [passphrase, setPassphrase] = createSignal("")
  const [acknowledged, setAcknowledged] = createSignal<Set<string>>(new Set())

  // Guarded on isSuccess before touching .data: this panel sits inside Settings,
  // whose nearest Suspense boundary is high enough that an unguarded read blanks
  // a whole surface. See AGENTS.md, "Solid Query".
  const state = createMemo<GraphEncryption | undefined>(() =>
    query.isSuccess ? query.data : undefined
  )
  const consequences = createMemo(() => state()?.sealedTierConsequences ?? [])
  const notYetProtected = createMemo(() => state()?.notYetProtected ?? [])

  const backfillDone = createMemo(() => {
    const s = state()?.backfillState ?? ""
    return s === "" || s === "done"
  })

  // Every consequence must be ticked. The backend refuses the request otherwise,
  // so this mirrors the server rule rather than inventing a client-side one.
  const allAcknowledged = createMemo(() => {
    const list = consequences()
    return list.length > 0 && list.every((c) => acknowledged().has(c.id))
  })

  const toggle = (id: string, on: boolean) => {
    const next = new Set(acknowledged())
    if (on) next.add(id)
    else next.delete(id)
    setAcknowledged(next)
  }

  return (
    <div class="space-y-4">
      <div>
        <h3 class="flex items-center gap-2 text-base font-semibold text-foreground">
          <Lock class="size-4" aria-hidden="true" />
          Encryption
        </h3>
        <p class="mt-1 text-sm text-muted-foreground">
          Encrypt this graph's memories so a copy of the database does not
          contain them. Ditto still reads them for you; each option below trades
          a way of searching for a narrower set of people who could read them.
        </p>
      </div>

      <Show
        when={!query.isError}
        fallback={
          <p role="alert" class="text-sm text-destructive">
            Could not load this graph's encryption state.
          </p>
        }
      >
        <Show when={state()} keyed>
          {(s) => (
            <>
              <div class="rounded-lg border border-border p-4">
                <StateRow
                  label="Memories"
                  value={s.enrolled ? "Encrypted" : "Not encrypted"}
                  muted={!s.enrolled}
                />
                <Show when={s.enrolled && !backfillDone()}>
                  <StateRow
                    label="Converting existing memories"
                    value={s.backfillState}
                  />
                </Show>
                <Show when={s.enrolled}>
                  <StateRow
                    label="Keyword search"
                    value={s.lexicalSearchDisabled ? "Off" : "On"}
                    muted={s.lexicalSearchDisabled}
                  />
                </Show>
                {/* Rendered only when the server says something is uncovered.
                    It is empty today; showing it when it is not is the whole
                    reason the field exists. */}
                <Show when={notYetProtected().length > 0}>
                  <div class="mt-3 rounded-md bg-amber-50 p-3 dark:bg-amber-950/40">
                    <p class="text-sm font-medium text-amber-900 dark:text-amber-200">
                      Not covered yet
                    </p>
                    <ul class="mt-1 list-inside list-disc text-sm text-amber-800 dark:text-amber-300">
                      <For each={notYetProtected()}>{(x) => <li>{x}</li>}</For>
                    </ul>
                  </div>
                </Show>
              </div>

              <Show
                when={s.enrolled}
                fallback={
                  <section class="rounded-lg border border-border p-4">
                    <h4 class="text-sm font-semibold text-foreground">
                      Turn on encryption
                    </h4>
                    <p class="mt-1 text-sm text-muted-foreground">
                      Your vault passphrase unlocks the key this graph is
                      encrypted with. Ditto cannot recover it for you.
                    </p>
                    <p class="mt-2 flex items-start gap-2 text-sm text-amber-600 dark:text-amber-500">
                      <TriangleAlert
                        class="mt-0.5 size-4 shrink-0"
                        aria-hidden="true"
                      />
                      <span>
                        Keyword search over this graph stops working. Search by
                        meaning is unaffected.
                      </span>
                    </p>
                    <form
                      class="mt-3 flex flex-wrap items-center gap-2"
                      onSubmit={(e) => {
                        e.preventDefault()
                        if (passphrase().length > 0) enrol.mutate(passphrase())
                      }}
                    >
                      <label class="sr-only" for="memcrypt-passphrase">
                        Vault passphrase
                      </label>
                      <Input
                        id="memcrypt-passphrase"
                        type="password"
                        autocomplete="current-password"
                        class="max-w-xs"
                        placeholder="Vault passphrase"
                        value={passphrase()}
                        onInput={(e) => setPassphrase(e.currentTarget.value)}
                      />
                      <Button
                        type="submit"
                        size="sm"
                        disabled={passphrase().length === 0 || enrol.isPending}
                      >
                        {enrol.isPending ? "Encrypting…" : "Encrypt this graph"}
                      </Button>
                    </form>
                  </section>
                }
              >
                <OptIn
                  title="Encrypt concept names"
                  protects="The knowledge graph's subjects and their descriptions — the concepts Ditto has learned from this graph."
                  costs="Searching concepts for part of a word stops using an index. On a large graph that search is turned off rather than made slow."
                  enabled={s.subjectTextMode === "encrypted"}
                  enabledLabel="Concept names are encrypted"
                  actionLabel="Encrypt concept names"
                  pending={sealSubjects.isPending}
                  onEnable={() => sealSubjects.mutate()}
                />

                <OptIn
                  title="Encrypt embeddings"
                  protects="The vectors Ditto searches by meaning. Left readable, a copy of the database is an approximate reconstruction of what this graph contains."
                  costs={`Search by meaning stops using an index. Above ${s.exhaustiveRescoreCap.toLocaleString()} memories this graph loses search by meaning entirely, falling back to concepts and recency.`}
                  enabled={s.embeddingMode === "encrypted"}
                  enabledLabel="Embeddings are encrypted"
                  actionLabel="Encrypt embeddings"
                  pending={sealEmbeddings.isPending}
                  onEnable={() => sealEmbeddings.mutate()}
                />

                {/* The sealed tier is offered only when the server sends its
                    consequence list. An empty list means the backend's
                    memory_sealed_tier flag is off for this account — the tier
                    exists and still enforces itself for any graph already
                    sealed, but it is not on offer, and a permanently disabled
                    section with no explanation would be worse than none. */}
                <Show when={consequences().length > 0 || s.tier === "sealed"}>
                  <OptIn
                    title="Seal this graph"
                    protects="Removes Ditto's ability to read this graph without you. Nothing can open it unless you are signed in and unlocked — including Ditto's own servers."
                    costs="Everything that runs in the background for this graph stops. Each item below is turned off until you unseal it."
                    enabled={s.tier === "sealed"}
                    enabledLabel="This graph is sealed"
                    actionLabel="Seal this graph"
                    disabled={!allAcknowledged() || !backfillDone()}
                    pending={setTier.isPending}
                    onEnable={() =>
                      setTier.mutate({
                        tier: "sealed",
                        acknowledged: consequences().map((c) => c.id),
                      })
                    }
                  >
                    <Show when={s.tier !== "sealed"}>
                      {/* One checkbox per consequence, all required. The list comes
                        from the server so a capability added there cannot be
                        omitted from what the user confirms. */}
                      <fieldset class="mt-3 space-y-2">
                        <legend class="sr-only">
                          Confirm what sealing turns off
                        </legend>
                        <For each={consequences()}>
                          {(c) => (
                            <div class="flex items-start gap-3">
                              <Switch
                                class="mt-0.5 shrink-0"
                                aria-label={`I understand: ${c.capability}`}
                                checked={acknowledged().has(c.id)}
                                onChange={(on: boolean) => toggle(c.id, on)}
                              />
                              <span class="text-sm">
                                <span class="font-medium text-foreground">
                                  {c.capability}
                                </span>
                                <span class="block text-muted-foreground">
                                  {c.detail}
                                </span>
                              </span>
                            </div>
                          )}
                        </For>
                      </fieldset>
                      {/* Sealing before conversion finishes is refused by the
                        backend, because the job that converts existing memories
                        has no user present either — they would stay readable. */}
                      <Show when={!backfillDone()}>
                        <p class="mt-2 text-sm text-muted-foreground">
                          Wait until this graph's existing memories finish
                          encrypting. Sealing now would leave them readable.
                        </p>
                      </Show>
                    </Show>
                    <Show when={s.tier === "sealed"}>
                      <Button
                        class="mt-3"
                        variant="outline"
                        size="sm"
                        disabled={setTier.isPending}
                        onClick={() =>
                          setTier.mutate({ tier: "standard", acknowledged: [] })
                        }
                      >
                        <LockKeyhole class="mr-2 size-4" aria-hidden="true" />
                        Unseal this graph
                      </Button>
                    </Show>
                  </OptIn>
                </Show>
              </Show>
            </>
          )}
        </Show>
      </Show>
    </div>
  )
}
