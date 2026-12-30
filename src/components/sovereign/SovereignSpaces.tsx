import { Bot, ChevronLeft, Loader2, Lock, Plus } from "lucide-solid"
import {
  createMemo,
  createSignal,
  createUniqueId,
  For,
  onCleanup,
  Show,
} from "solid-js"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { Textarea } from "@/components/ui/textarea"
import { useConfirmationDialog } from "@/hooks/useConfirmationDialog"
import {
  type SpaceMemory,
  useApproveSpaceAgent,
  useRemoveSpaceAgent,
  useSovereignSpace,
  useSovereignSpaces,
  useStartSovereignSpace,
  useWriteSpaceMemory,
} from "@/hooks/useSovereignSpaces"
import { msg, T, useAppLocale, useT } from "@/i18n"
import { copyTextToClipboard } from "@/lib/clipboard"
import { queryData } from "@/lib/queryData"
import { SovereignCryptoError } from "@/lib/sovereign/crypto"
import { passkeyVaultAvailable } from "@/lib/sovereign/passkey"
import type { UnlockRequest } from "@/lib/sovereign/unlock"
import { toast } from "@/lib/toast"
import SovereignVaultSetupCard from "./SovereignVaultSetupCard"
import { sovereignErrorMessage } from "./sovereignErrors"

const MAX_NAME = 120

/** As `heyditto sovereign status` prints it. */
const shortAgentId = (agentId: string) =>
  agentId.replace("dev_", "").slice(0, 8)

function ErrorLine(props: { message: string }) {
  return (
    <Show when={props.message}>
      <p role="alert" class="text-xs text-destructive">
        {props.message}
      </p>
    </Show>
  )
}

function Busy(props: { when: boolean }) {
  return (
    <Show when={props.when}>
      <Loader2 class="mr-1.5 size-4 animate-spin" aria-hidden="true" />
    </Show>
  )
}

/** Before the first space: what it is, and keys for spaces alone. */
export function SovereignSpacesIntro(props: {
  open: boolean
  onOpenChange: (open: boolean) => void
}) {
  return (
    <section
      class="space-y-3 rounded-xl border border-border p-4"
      data-testid="sovereign-spaces-intro"
    >
      <Show
        when={props.open}
        fallback={
          <>
            <h4 class="flex items-center gap-1.5 text-sm font-semibold">
              <Lock class="size-4" aria-hidden="true" />
              <T>Sovereign spaces</T>
            </h4>
            <p class="text-sm text-muted-foreground">
              <T>
                Keep some memories in a space that only your devices, and the
                agents you approve, can read. Ditto stores it encrypted and has
                no key. The rest of your account stays as it is.
              </T>
            </p>
            <Button
              type="button"
              class="min-h-11"
              data-testid="sovereign-spaces-start"
              onClick={() => props.onOpenChange(true)}
            >
              <T>Set up sovereign spaces</T>
            </Button>
          </>
        }
      >
        <SovereignVaultSetupCard
          spacesOnly
          onSkip={() => props.onOpenChange(false)}
          onComplete={() => props.onOpenChange(false)}
        />
      </Show>
    </section>
  )
}

/** Passkey, passphrase or recovery code: a new space's id comes from the root key. */
function UnlockForm(props: {
  submitLabel: string
  disabled?: boolean
  pending: boolean
  onSubmit: (unlock: UnlockRequest) => Promise<void>
}) {
  const t = useT()
  const secretId = createUniqueId()
  const [secret, setSecret] = createSignal("")
  const [error, setError] = createSignal("")
  onCleanup(() => setSecret(""))
  const submit = async (unlock: UnlockRequest) => {
    if (props.pending || props.disabled) return
    setError("")
    try {
      await props.onSubmit(unlock)
      setSecret("")
    } catch (err) {
      setError(
        err instanceof SovereignCryptoError && err.code === "unwrap_failed"
          ? t(
              msg(
                "That passphrase or code doesn't open your vault. Nothing was changed."
              )
            )
          : sovereignErrorMessage(err, t, t(msg("Couldn't set up the space")))
      )
    }
  }
  return (
    <form
      class="space-y-2"
      onSubmit={(event) => {
        event.preventDefault()
        const value = secret()
        if (!value) return
        void submit(
          /^ditto_rec_[0-9a-f]{64}$/i.test(value.trim())
            ? { kind: "recovery", code: value.trim().toLowerCase() }
            : { kind: "passphrase", passphrase: value }
        )
      }}
    >
      <Show when={passkeyVaultAvailable()}>
        <Button
          type="button"
          class="min-h-11"
          disabled={props.disabled || props.pending}
          onClick={() => void submit({ kind: "passkey" })}
        >
          <T>Continue with a passkey</T>
        </Button>
      </Show>
      <label class="block text-sm font-medium" for={secretId}>
        <T>Vault passphrase or recovery code</T>
      </label>
      <div class="flex flex-wrap gap-2">
        <Input
          id={secretId}
          class="min-h-11 min-w-0 flex-1"
          type="password"
          autocomplete="off"
          value={secret()}
          disabled={props.pending}
          onInput={(event) => setSecret(event.currentTarget.value)}
        />
        <Button
          type="submit"
          variant="outline"
          class="min-h-11"
          disabled={props.disabled || props.pending || !secret()}
          aria-busy={props.pending ? "true" : "false"}
        >
          <Busy when={props.pending} />
          {props.submitLabel}
        </Button>
      </div>
      <ErrorLine message={error()} />
    </form>
  )
}

/** The person's sovereign spaces, on a device that is in the vault. */
export default function SovereignSpaces() {
  const t = useT()
  const query = useSovereignSpaces(() => true)
  const start = useStartSovereignSpace()
  const nameId = createUniqueId()
  const [openId, setOpenId] = createSignal<string | null>(null)
  const [creating, setCreating] = createSignal(false)
  const [name, setName] = createSignal("")
  const spaces = createMemo(() =>
    (queryData(query)?.graphs ?? [])
      .filter((space) => space.sovereign && !space.archived)
      .map(({ appID, name }) => ({ appID, name }))
  )
  const open = createMemo(() =>
    spaces().find((space) => space.appID === openId())
  )

  return (
    <section
      class="space-y-3 rounded-xl border border-border p-4"
      data-testid="sovereign-spaces"
    >
      <Show
        when={open()?.appID}
        keyed
        fallback={
          <>
            <h4 class="flex items-center gap-1.5 text-sm font-semibold">
              <Lock class="size-4" aria-hidden="true" />
              <T>Sovereign spaces</T>
            </h4>
            <p class="text-xs text-muted-foreground">
              <T>
                Only your devices and the agents you approve can read these
                spaces. Ditto can see a space's name, how much is in it and when
                it changes. Chat, search and connected apps can't use them.
              </T>
            </p>
            <Show when={query.isError}>
              <div role="alert" class="flex flex-wrap items-center gap-2">
                <p class="text-xs text-destructive">
                  <T>Couldn't load your sovereign spaces.</T>
                </p>
                <Button
                  type="button"
                  variant="outline"
                  size="sm"
                  onClick={() => void query.refetch()}
                >
                  <T>Try again</T>
                </Button>
              </div>
            </Show>
            <Show when={spaces().length > 0}>
              <ul class="list-none space-y-2 p-0">
                <For each={spaces()} keyed={(space) => space.appID}>
                  {(space) => (
                    <li>
                      <Button
                        type="button"
                        variant="outline"
                        class="min-h-11 w-full justify-start"
                        onClick={() => setOpenId(space().appID)}
                      >
                        <Lock class="mr-1.5 size-4" aria-hidden="true" />
                        <span class="truncate">{space().name}</span>
                      </Button>
                    </li>
                  )}
                </For>
              </ul>
            </Show>
            <Show
              when={creating()}
              fallback={
                <Button
                  type="button"
                  variant="secondary"
                  class="min-h-11"
                  onClick={() => setCreating(true)}
                >
                  <Plus class="mr-1.5 size-4" aria-hidden="true" />
                  <T>New sovereign space</T>
                </Button>
              }
            >
              <div class="space-y-3 rounded-lg bg-muted/20 p-3">
                <div class="space-y-1">
                  <label class="block text-sm font-medium" for={nameId}>
                    <T>Space name</T>
                  </label>
                  <Input
                    id={nameId}
                    class="min-h-11 w-full"
                    maxlength={MAX_NAME}
                    value={name()}
                    disabled={start.isPending}
                    onInput={(event) => setName(event.currentTarget.value)}
                  />
                  <p class="text-xs text-muted-foreground">
                    <T>Ditto can read the name, so keep it general.</T>
                  </p>
                </div>
                <UnlockForm
                  submitLabel={t(msg("Create space"))}
                  disabled={!name().trim()}
                  pending={start.isPending}
                  onSubmit={async (unlock) => {
                    const appID = await start.mutate({
                      name: name().trim(),
                      unlock,
                    })
                    setName("")
                    setCreating(false)
                    setOpenId(appID)
                  }}
                />
                <Button
                  type="button"
                  variant="ghost"
                  class="min-h-11"
                  disabled={start.isPending}
                  onClick={() => setCreating(false)}
                >
                  <T>Cancel</T>
                </Button>
              </div>
            </Show>
          </>
        }
      >
        {(appID) => (
          <SovereignSpace
            appID={appID}
            name={open()?.name ?? ""}
            onBack={() => setOpenId(null)}
          />
        )}
      </Show>
    </section>
  )
}

function SovereignSpace(props: {
  appID: string
  name: string
  onBack: () => void
}) {
  const t = useT()
  const query = useSovereignSpace(() => props.appID)
  const start = useStartSovereignSpace()
  const write = useWriteSpaceMemory(() => props.appID)
  const textId = createUniqueId()
  const [text, setText] = createSignal("")
  const [error, setError] = createSignal("")
  const content = createMemo(() => queryData(query))

  const save = async () => {
    const value = text().trim()
    if (!value || write.isPending) return
    setError("")
    try {
      await write.mutate({ text: value })
      // Keep what was typed while the save was under way.
      if (text().trim() === value) setText("")
    } catch (err) {
      setError(
        sovereignErrorMessage(err, t, t(msg("Couldn't save the memory")))
      )
    }
  }

  return (
    <div class="space-y-4" data-testid="sovereign-space">
      <div class="flex items-center gap-1">
        <Button
          type="button"
          variant="ghost"
          size="icon"
          class="size-11"
          aria-label={t(msg("Back to sovereign spaces"))}
          onClick={() => props.onBack()}
        >
          <ChevronLeft class="size-4" aria-hidden="true" />
        </Button>
        <h4 class="min-w-0 truncate text-sm font-semibold">{props.name}</h4>
      </div>
      <Show when={query.isPending}>
        <div class="h-16 w-full animate-pulse rounded-lg bg-muted/40" />
      </Show>
      <Show when={query.isError}>
        <div role="alert" class="flex flex-wrap items-center gap-2">
          <p class="text-xs text-destructive">
            {sovereignErrorMessage(
              query.error,
              t,
              t(msg("Couldn't open this space"))
            )}
          </p>
          <Button
            type="button"
            variant="outline"
            size="sm"
            onClick={() => void query.refetch()}
          >
            <T>Try again</T>
          </Button>
        </div>
      </Show>
      <Show when={content()?.ready === false}>
        <div class="space-y-3" data-testid="sovereign-space-unfinished">
          <p class="text-sm text-muted-foreground">
            <T>
              This space has no keys on this device yet. Confirm it's you to
              finish setting it up.
            </T>
          </p>
          <UnlockForm
            submitLabel={t(msg("Finish setup"))}
            pending={start.isPending}
            onSubmit={async (unlock) => {
              await start.mutate({ appID: props.appID, unlock })
            }}
          />
        </div>
      </Show>
      <Show when={content()?.ready}>
        <form
          class="space-y-2"
          onSubmit={(event) => {
            event.preventDefault()
            void save()
          }}
        >
          <label class="block text-sm font-medium" for={textId}>
            <T>Add a memory</T>
          </label>
          <Textarea
            id={textId}
            value={text()}
            onInput={(event) => setText(event.currentTarget.value)}
          />
          <ErrorLine message={error()} />
          <Button
            type="submit"
            class="min-h-11"
            disabled={!text().trim() || write.isPending}
          >
            <Busy when={write.isPending} />
            <T>Save</T>
          </Button>
        </form>
        <Show
          when={(content()?.memories.length ?? 0) > 0}
          fallback={
            <p class="text-sm text-muted-foreground">
              <T>Nothing in this space yet.</T>
            </p>
          }
        >
          <ul
            class="max-h-96 list-none space-y-2 overflow-y-auto p-0"
            data-testid="sovereign-space-memories"
          >
            <For each={content()?.memories ?? []} keyed={(memory) => memory.id}>
              {(memory) => <MemoryRow appID={props.appID} memory={memory()} />}
            </For>
          </ul>
        </Show>
        <SpaceAgents
          appID={props.appID}
          agentIds={(content()?.agents ?? []).map((agent) => agent.agentId)}
        />
      </Show>
    </div>
  )
}

function MemoryRow(props: { appID: string; memory: SpaceMemory }) {
  const t = useT()
  const { locale } = useAppLocale()
  const write = useWriteSpaceMemory(() => props.appID)
  const { showConfirmationDialog } = useConfirmationDialog()
  const [draft, setDraft] = createSignal<string | null>(null)
  const [error, setError] = createSignal("")

  const save = async () => {
    const value = draft()?.trim()
    if (!value || write.isPending) return
    setError("")
    try {
      if (value !== props.memory.text)
        await write.mutate({ id: props.memory.id, text: value })
      setDraft(null)
    } catch (err) {
      setError(
        sovereignErrorMessage(err, t, t(msg("Couldn't save the memory")))
      )
    }
  }
  const remove = () =>
    showConfirmationDialog({
      title: t(msg("Delete this memory?")),
      content: () => (
        <T>
          It disappears from all your devices and from the agents in this space.
        </T>
      ),
      confirmLabel: t(msg("Delete")),
      variant: "destructive",
      onConfirm: async () => {
        try {
          await write.mutate({ id: props.memory.id, text: null })
        } catch (err) {
          toast.error(
            sovereignErrorMessage(err, t, t(msg("Couldn't delete the memory")))
          )
        }
      },
    })

  return (
    <li class="space-y-2 rounded-lg border border-border p-3">
      <Show
        when={draft() !== null}
        fallback={
          <p class="text-sm whitespace-pre-wrap [overflow-wrap:anywhere]">
            {props.memory.text}
          </p>
        }
      >
        <Textarea
          aria-label={t(msg("Edit memory"))}
          value={draft() ?? ""}
          onInput={(event) => setDraft(event.currentTarget.value)}
        />
        <ErrorLine message={error()} />
      </Show>
      <div class="flex flex-wrap items-center gap-2 text-xs text-muted-foreground">
        <span>
          {new Date(props.memory.updatedAt).toLocaleString(locale(), {
            dateStyle: "medium",
            timeStyle: "short",
          })}
        </span>
        <Show when={props.memory.agentId}>
          {(agentId) => (
            <span class="flex items-center gap-1">
              <Bot class="size-3.5" aria-hidden="true" />
              {t(msg("By agent {{id}}"), { id: shortAgentId(agentId()) })}
            </span>
          )}
        </Show>
        <Show
          when={draft() !== null}
          fallback={
            <>
              <Button
                type="button"
                variant="ghost"
                class="min-h-11"
                onClick={() => setDraft(props.memory.text)}
              >
                <T>Edit</T>
              </Button>
              <Button
                type="button"
                variant="ghost"
                class="min-h-11"
                disabled={write.isPending}
                onClick={remove}
              >
                <T>Delete</T>
              </Button>
            </>
          }
        >
          <Button
            type="button"
            class="min-h-11"
            disabled={!draft()?.trim() || write.isPending}
            onClick={() => void save()}
          >
            <Busy when={write.isPending} />
            <T>Save</T>
          </Button>
          <Button
            type="button"
            variant="ghost"
            class="min-h-11"
            disabled={write.isPending}
            onClick={() => {
              setDraft(null)
              setError("")
            }}
          >
            <T>Cancel</T>
          </Button>
        </Show>
      </div>
    </li>
  )
}

function SpaceAgents(props: { appID: string; agentIds: string[] }) {
  const t = useT()
  const approve = useApproveSpaceAgent(() => props.appID)
  const remove = useRemoveSpaceAgent(() => props.appID)
  const { showConfirmationDialog } = useConfirmationDialog()
  const codeId = createUniqueId()
  const [code, setCode] = createSignal("")
  const [checkCode, setCheckCode] = createSignal("")
  const [error, setError] = createSignal("")

  const submit = async () => {
    if (!code().trim() || approve.isPending) return
    setError("")
    setCheckCode("")
    try {
      const approval = await approve.mutate(code())
      setCode("")
      setCheckCode(approval.checkCode)
    } catch (err) {
      setError(
        sovereignErrorMessage(err, t, t(msg("Couldn't approve the agent")))
      )
    }
  }
  const confirmRemove = (agentId: string) =>
    showConfirmationDialog({
      title: t(msg("Remove this agent?")),
      content: () => (
        <T>
          The space gets a new key that this agent never sees. It may have kept
          what it already read.
        </T>
      ),
      confirmLabel: t(msg("Remove agent")),
      pendingLabel: t(msg("Changing the key…")),
      variant: "destructive",
      onConfirm: async () => {
        try {
          await remove.mutate(agentId)
          setCheckCode("")
          toast.success(t(msg("Agent removed. The space has a new key.")))
        } catch (err) {
          toast.error(
            sovereignErrorMessage(err, t, t(msg("Couldn't remove the agent")))
          )
        }
      },
    })

  return (
    <div class="space-y-3 border-t border-border pt-4">
      <h5 class="text-sm font-semibold">
        <T>Agents with access</T>
      </h5>
      <ul class="list-none space-y-2 p-0" data-testid="sovereign-space-agents">
        <For each={props.agentIds}>
          {(agentId) => (
            <li class="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-border p-3">
              <span class="flex items-center gap-2 text-sm">
                <Bot class="size-4" aria-hidden="true" />
                {t(msg("Agent {{id}}"), { id: shortAgentId(agentId) })}
              </span>
              <Button
                type="button"
                variant="outline"
                class="min-h-11"
                disabled={remove.isPending}
                onClick={() => confirmRemove(agentId)}
              >
                <T>Remove</T>
              </Button>
            </li>
          )}
        </For>
      </ul>
      <Show when={checkCode()}>
        {(value) => (
          <div
            role="status"
            class="space-y-2 rounded-lg bg-muted/40 p-3 text-sm"
            data-testid="sovereign-check-code"
          >
            <p class="m-0">
              <T>The agent is approved. On its computer, run this to finish:</T>
            </p>
            <p class="font-mono [overflow-wrap:anywhere]">
              heyditto sovereign confirm {value()}
            </p>
            <Button
              type="button"
              variant="outline"
              class="min-h-11"
              onClick={() =>
                void copyTextToClipboard(
                  `heyditto sovereign confirm ${value()}`
                ).then((copied) =>
                  copied
                    ? toast.success(t(msg("Copied")))
                    : toast.error(
                        t(msg("Couldn't copy. Select the text instead."))
                      )
                )
              }
            >
              <T>Copy</T>
            </Button>
          </div>
        )}
      </Show>
      <form
        class="space-y-2"
        onSubmit={(event) => {
          event.preventDefault()
          void submit()
        }}
      >
        <label class="block text-sm font-medium" for={codeId}>
          <T>Connect code</T>
        </label>
        <p class="text-xs text-muted-foreground">
          <T>
            On the agent's computer, run “heyditto sovereign connect” and paste
            its code here. The agent can then read and change everything in this
            space, and sends what it reads to the AI model it uses.
          </T>
        </p>
        <Input
          id={codeId}
          class="min-h-11 w-full font-mono"
          autocomplete="off"
          spellcheck={false}
          placeholder="dac1_…"
          value={code()}
          disabled={approve.isPending}
          onInput={(event) => setCode(event.currentTarget.value)}
        />
        <ErrorLine message={error()} />
        <Button
          type="submit"
          variant="outline"
          class="min-h-11"
          disabled={!code().trim() || approve.isPending}
        >
          <Busy when={approve.isPending} />
          <T>Approve agent</T>
        </Button>
      </form>
    </div>
  )
}
