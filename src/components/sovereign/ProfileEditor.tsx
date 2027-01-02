import { removesListItem } from "@/lib/doubleClick"
import { createSignal, For, onCleanup, Show } from "solid-js"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { Textarea } from "@/components/ui/textarea"
import { T } from "@/i18n"
import {
  encodeProfile,
  type Kind,
  type Profile,
  ProfileConflict,
  proposal,
  readProfile,
  templates,
} from "@/lib/sovereign/profiles"
import {
  draftReply,
  personalAgents,
  type Recipient,
  recipientKey,
  requestDraft,
  sendProfile,
  SharedChatError,
} from "@/lib/sovereign/profileAgents"

export interface Draft {
  kind: Kind
  name: string
  id?: string
  raw?: string
}

export function ProfileEditor(props: {
  draft: Draft
  uid: string
  close: () => void
  save: (name: string, value: string) => Promise<void>
  read: () => Promise<string>
  current: () => boolean
}) {
  const { raw, kind } = props.draft
  const stored: Profile = raw ? readProfile(raw) : { fields: [], agents: [] }
  const initial =
    kind === "Custom fields" && stored.fields.length
      ? stored.fields
      : templates[kind].map((label) => ({
          label,
          value:
            stored.fields.find(
              (f) => f.label.toLowerCase() === label.toLowerCase()
            )?.value ?? "",
        }))
  const [fields, setFields] = createSignal(initial)
  const [name, setName] = createSignal(props.draft.name)
  const [allowed, setAllowed] = createSignal(stored.agents)
  const [directory, setDirectory] = createSignal<Recipient[]>()
  const [recipient, setRecipient] = createSignal("")
  const [selected, setSelected] = createSignal<number[]>([])
  const [status, setStatus] = createSignal("")
  const [busy, setBusy] = createSignal(false)
  const controller = new AbortController()
  onCleanup(() => controller.abort())
  const current = () => !controller.signal.aborted && props.current()
  const agent = () => directory()?.find((a) => recipientKey(a) === recipient())
  const encoded = () => encodeProfile({ fields: fields(), agents: allowed() })
  const unchanged = () =>
    raw && raw === encoded() && name() === props.draft.name
  const canSend = () =>
    unchanged() && stored.agents.includes(recipient()) && selected().length > 0
  const run = async (work: () => Promise<void>) => {
    if (busy() || !current()) return
    setStatus("")
    setBusy(true)
    try {
      await work()
    } catch (error) {
      if (current() && error instanceof ProfileConflict) {
        setStatus(
          "This item changed on another device. Your draft is still here. Copy any edits you want to keep, then cancel and reopen the item."
        )
      } else if (current() && error instanceof SharedChatError) {
        setStatus(
          "Choose an agent without shared access or pending invitations."
        )
      } else if (current())
        setStatus(
          "Couldn’t confirm this action. Check the chat or reopen the item before retrying."
        )
    } finally {
      setBusy(false)
    }
  }
  const load = () =>
    run(async () => {
      const list = await personalAgents(props.uid, controller.signal)
      if (!current()) return
      setDirectory(list)
      if (!list.length) setStatus("No personal agents available.")
    })
  const update = (i: number, patch: Partial<Profile["fields"][number]>) =>
    setFields((prev) => prev.map((f, j) => (i === j ? { ...f, ...patch } : f)))
  const [pending, setPending] = createSignal<{
    recipient: string
    prompt: string
  }>()
  const ask = () =>
    run(async () => {
      const target = agent()
      if (!target || !allowed().includes(recipient())) return
      setPending(undefined)
      const prompt = await requestDraft(
        {
          uid: props.uid,
          agent: target,
          current,
          signal: controller.signal,
          clientMessageID: crypto.randomUUID(),
        },
        kind
      )
      if (current()) {
        setPending({ recipient: recipientKey(target), prompt })
        setStatus("Draft requested. Review the draft when the agent answers.")
      }
    })
  const importReply = () =>
    run(async () => {
      const target = agent()
      if (!target || !allowed().includes(recipient())) return
      const request = pending()
      if (!request || request.recipient !== recipientKey(target)) return
      const reply = await draftReply(
        props.uid,
        target,
        controller.signal,
        request.prompt
      )
      if (!current()) return
      if (!reply) {
        setStatus("No matching draft yet. Try again after the agent replies.")
        return
      }
      const next = proposal(kind, reply, fields())
      if (!next) {
        setStatus("No matching fields in the latest reply.")
        return
      }
      setFields(next)
      setSelected([])
      setStatus("Draft updated from chat. Review the fields before saving.")
    })
  const share = () =>
    run(async () => {
      const target = agent()
      if (!raw || !target || !canSend()) return
      await sendProfile({
        uid: props.uid,
        raw,
        agent: target,
        signal: controller.signal,
        current,
        read: props.read,
        selected: selected(),
        clientMessageID: crypto.randomUUID(),
      })
      if (current()) {
        setSelected([])
        setStatus("Queued in the agent’s chat.")
      }
    })
  return (
    <fieldset
      disabled={busy()}
      class="min-w-0 space-y-3 rounded-xl border border-border p-4"
    >
      <legend class="px-1 font-medium">{kind}</legend>
      <label class="block">
        <T>Item name</T>
        <Input
          maxlength={128}
          autocomplete="off"
          value={name()}
          onInput={(e) => setName(e.currentTarget.value)}
        />
      </label>
      <div class="grid gap-3 sm:grid-cols-2">
        <For each={fields().map((_, i) => i)}>
          {(i) => (
            <div
              class={
                kind === "Secure note" || kind === "Custom fields"
                  ? "col-span-full space-y-2"
                  : "min-w-0"
              }
            >
              <Show when={kind === "Custom fields"}>
                <label>
                  <T>Field name</T>
                  <Input
                    autocomplete="off"
                    maxlength={80}
                    value={fields()[i].label}
                    onInput={(e) => update(i, { label: e.currentTarget.value })}
                  />
                </label>
              </Show>
              <label class="block break-words">
                {fields()[i].label || "Value"}
                <Show
                  when={kind === "Secure note"}
                  fallback={
                    <Input
                      autocomplete="off"
                      spellcheck={false}
                      maxlength={8192}
                      value={fields()[i].value}
                      onInput={(e) =>
                        update(i, { value: e.currentTarget.value })
                      }
                    />
                  }
                >
                  <Textarea
                    rows={5}
                    autocomplete="off"
                    spellcheck={false}
                    maxlength={8192}
                    value={fields()[i].value}
                    onInput={(e) => update(i, { value: e.currentTarget.value })}
                  />
                </Show>
              </label>
              <Show when={kind === "Custom fields" && fields().length > 1}>
                <Button
                  ref={removesListItem}
                  variant="outline"
                  onClick={() =>
                    setFields((prev) => prev.filter((_, j) => i !== j))
                  }
                >
                  <T>Remove field</T>
                </Button>
              </Show>
            </div>
          )}
        </For>
      </div>
      <Show when={kind === "Custom fields" && fields().length < 32}>
        <Button
          variant="outline"
          onClick={() =>
            setFields((prev) => [...prev, { label: "", value: "" }])
          }
        >
          <T>Add field</T>
        </Button>
      </Show>
      <div class="space-y-2 border-t border-border pt-3">
        <h3 class="font-medium">
          <T>Agent access</T>
        </h3>
        <p class="text-sm text-muted-foreground">
          <T>
            Private by default. Allow personal agents to suggest edits and
            receive fields you choose. Every send requires your approval.
          </T>
        </p>
        <Show when={allowed().length}>
          <Button
            variant="outline"
            onClick={() => {
              setAllowed([])
              setSelected([])
            }}
          >
            <T>Remove all agents</T> ({allowed().length})
          </Button>
        </Show>
        <Show
          when={directory()}
          fallback={
            <Button variant="outline" onClick={() => void load()}>
              <T>Choose agents</T>
            </Button>
          }
        >
          <For each={directory()}>
            {(a) => (
              <label class="flex min-h-10 items-center gap-2 break-all">
                <input
                  type="checkbox"
                  checked={allowed().includes(recipientKey(a))}
                  onChange={(e) => {
                    const key = recipientKey(a)
                    const checked = e.currentTarget.checked
                    setAllowed((prev) =>
                      checked ? [...prev, key] : prev.filter((k) => k !== key)
                    )
                    setSelected([])
                    setRecipient(checked ? key : "")
                    setStatus("")
                  }}
                />
                {a.name} · {a.id}
              </label>
            )}
          </For>
          <Show when={allowed().length}>
            <label class="block">
              <T>Agent chat</T>
              <select
                class="block min-h-10 w-full rounded-md border border-border bg-background"
                value={recipient()}
                onChange={(e) => {
                  setRecipient(e.currentTarget.value)
                  setSelected([])
                  setStatus("")
                }}
              >
                <option value="">Choose an agent</option>
                <For
                  each={directory()?.filter((a) =>
                    allowed().includes(recipientKey(a))
                  )}
                >
                  {(a) => (
                    <option value={recipientKey(a)}>
                      {a.name} · {a.id}
                    </option>
                  )}
                </For>
              </select>
            </label>
            <Show when={agent() && allowed().includes(recipient())}>
              <p class="text-sm">
                <Show
                  when={kind === "Secure note"}
                  fallback={
                    <T>
                      Ask the agent for one field per line, like “City:
                      Portland”. Matching fields replace the current draft.
                    </T>
                  }
                >
                  <T>The requested draft will replace the note draft.</T>
                </Show>
              </p>
              <p class="text-sm text-muted-foreground">
                <T>
                  Request a draft in this agent’s main chat using only the item
                  type. No saved values will be sent.
                </T>
              </p>
              <div class="flex flex-wrap gap-2">
                <Button variant="outline" onClick={() => void ask()}>
                  <T>Request draft</T>
                </Button>
                <Button
                  disabled={pending()?.recipient !== recipient()}
                  variant="outline"
                  onClick={() => void importReply()}
                >
                  <T>Review draft</T>
                </Button>
              </div>
              <Show
                when={unchanged()}
                fallback={
                  <p>
                    <T>Save and reopen this item before sharing fields.</T>
                  </p>
                }
              >
                <p class="text-sm">
                  <T>
                    Selected fields will leave Vault and be visible to anyone
                    with access to this agent’s main chat. Removing access won’t
                    erase sent messages.
                  </T>
                </p>
                <For each={stored.fields.map((_, i) => i)}>
                  {(i) => (
                    <label class="flex items-start gap-2 whitespace-pre-wrap break-all">
                      <input
                        type="checkbox"
                        checked={selected().includes(i)}
                        onChange={(e) => {
                          setStatus("")
                          setSelected((prev) =>
                            e.currentTarget.checked
                              ? [...prev, i]
                              : prev.filter((j) => j !== i)
                          )
                        }}
                      />
                      {stored.fields[i].label} · {stored.fields[i].value}
                    </label>
                  )}
                </For>
                <Button disabled={!canSend()} onClick={() => void share()}>
                  <T>Send selected fields to</T> {agent()?.name}
                </Button>
              </Show>
            </Show>
          </Show>
        </Show>
      </div>
      <Show when={status()}>
        <p role="status">{status()}</p>
      </Show>
      <Show when={!encoded() && fields().some((f) => f.value)}>
        <p role="alert">
          <T>Use unique field names and keep the item under 8 KB.</T>
        </p>
      </Show>
      <div class="flex flex-wrap gap-2">
        <Button
          disabled={!name().trim() || !encoded()}
          onClick={() =>
            void run(async () => {
              const value = encoded()
              if (value && name().trim()) await props.save(name().trim(), value)
            })
          }
        >
          <T>Save item</T>
        </Button>
        <Button variant="outline" onClick={props.close}>
          <T>Cancel</T>
        </Button>
      </div>
    </fieldset>
  )
}
