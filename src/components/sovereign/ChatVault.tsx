import { deliveryReceipt } from "@/lib/sovereign/chatDelivery"
import { createSignal, For, onCleanup, Show } from "solid-js"
import { sovereignHttpTransport } from "@/api/sovereignMemory"
import { SovereignFactsUnlock } from "@/components/memories/SovereignFactsUnlock"
import { Button } from "@/components/ui/button"
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog"
import { Input } from "@/components/ui/input"
import { Textarea } from "@/components/ui/textarea"
import { T } from "@/i18n"
import {
  AwaitingAnswer,
  type VaultSession,
  writeFromChat,
} from "@/lib/sovereign/chatVault"
import { createBrowserDeviceStore } from "@heyditto/sovereign-memory/opfsStore"
import {
  personalAgents,
  type Recipient,
  recipientKey,
  sendProfile,
  SharedChatError,
} from "@/lib/sovereign/profileAgents"
import {
  type Kind,
  profileKind,
  readProfile,
  templates,
  validLabels,
} from "@/lib/sovereign/profiles"
import { openSecretSession } from "@/lib/sovereign/secrets"
import type { UnlockRequest } from "@heyditto/sovereign-memory/unlock"

type Item = { id: string; name: string; kind: Kind }
type Mode = "Save" | "Update" | "Use"

export default function ChatVault(props: {
  uid: string
  thread: string
  current: () => boolean
  close: () => void
}) {
  const { uid, thread } = props
  const pending = deliveryReceipt(uid, thread)
  const [resume, setResume] = createSignal<string>()
  const [interrupted, setInterrupted] = createSignal(pending.read())
  const [outcome, setOutcome] =
    createSignal<Awaited<ReturnType<typeof pending.check>>>()
  const controller = new AbortController()
  const { signal } = controller
  let session: VaultSession | undefined
  const [agent, setAgent] = createSignal<Recipient>()
  const [items, setItems] = createSignal<Item[]>([])
  const [mode, setMode] = createSignal<Mode>("Save")
  const [kind, setKind] = createSignal<Kind>("Address")
  const [name, setName] = createSignal("")
  const [custom, setCustom] = createSignal("")
  const [task, setTask] = createSignal("")
  const [picked, setPicked] = createSignal<{ id: string; raw: string }>()
  const [selected, setSelected] = createSignal<string[]>([])
  const [busy, setBusy] = createSignal(false)
  const [error, setError] = createSignal("")
  const [receipt, setReceipt] = createSignal("")
  const current = () => !signal.aborted && !document.hidden && props.current()
  const lock = () => {
    controller.abort()
    session?.close()
    session = undefined
    setPicked(undefined)
    setTask("")
    setName("")
    setCustom("")
    setSelected([])
  }
  const close = () => {
    lock()
    props.close()
  }
  const hide = () => {
    if (document.hidden) close()
  }
  let timer: ReturnType<typeof setTimeout>
  const arm = () => {
    clearTimeout(timer)
    timer = setTimeout(close, 120000)
  }
  arm()
  document.addEventListener("visibilitychange", hide)
  onCleanup(() => {
    clearTimeout(timer)
    document.removeEventListener("visibilitychange", hide)
    lock()
  })

  const reconcile = async (id: string) => {
    setInterrupted(id)
    setOutcome(undefined)
    const message = await pending.check(id, signal).catch(() => ({
      waiting: true,
      message:
        "Couldn’t verify delivery. Check chat and Vault before starting another task.",
    }))
    if (current()) setOutcome(message)
  }
  const unlock = async (request: UnlockRequest) => {
    const list = await personalAgents(uid, signal)
    if (!current()) return
    const recipients = list.filter((a) => a.thread === thread)
    if (recipients.length !== 1) {
      setError("Open a personal agent’s main chat to use Vault.")
      return
    }
    const opened = await openSecretSession(
      {
        uid,
        transport: sovereignHttpTransport,
        store: createBrowserDeviceStore(),
        current,
      },
      request
    )
    try {
      const rows = await opened.list()
      if (!current()) {
        opened.close()
        return
      }
      setItems(
        rows.flatMap((row) => {
          const type = profileKind(row.source)
          return type ? [{ id: row.id, name: row.name, kind: type }] : []
        })
      )
      session = opened
      setAgent(recipients[0])
      const prior = pending.read()
      if (prior) await reconcile(prior)
      setError("")
      arm()
    } catch (e) {
      opened.close()
      throw e
    }
  }
  const reset = () => {
    setPicked(undefined)
    setName("")
    setCustom("")
    setSelected([])
    setTask("")
    setError("")
  }
  const choose = async (id: string) => {
    const item = items().find((row) => row.id === id)
    const active = session
    reset()
    if (!item || !active || !current()) return
    setBusy(true)
    try {
      const raw = await active.reveal(item.id)
      if (!current()) return
      if (!readProfile(raw).agents.includes(recipientKey(agent()!))) {
        setError(
          "This item is private to you or another agent. Allow this agent in Vault settings first."
        )
        return
      }
      setName(item.name)
      setKind(item.kind)
      setPicked({ id, raw })
    } catch {
      if (current()) setError("Couldn’t open the item. Unlock again.")
    } finally {
      if (current()) setBusy(false)
    }
  }
  const existingFields = () =>
    picked() ? readProfile(picked()!.raw).fields : []
  const choices = () =>
    mode() === "Use" || kind() === "Custom fields"
      ? existingFields().map((f) => f.label)
      : templates[kind()]
  const labels = () =>
    mode() === "Save"
      ? kind() === "Custom fields"
        ? custom()
            .split(",")
            .map((s) => s.trim())
            .filter(Boolean)
        : templates[kind()]
      : selected()
  const valid = () =>
    !!name().trim() &&
    !!task().trim() &&
    validLabels(labels()) &&
    (mode() === "Save" || !!picked())
  const submit = async () => {
    const active = session,
      target = agent(),
      existing = picked()
    if (!active || !target || busy() || !current() || !valid()) return
    const clientMessageID = resume() ?? crypto.randomUUID()
    const delivery = {
      uid,
      agent: target,
      signal,
      current,
      clientMessageID,
      beforePost: () => pending.start(clientMessageID),
      task: task(),
    }
    setBusy(true)
    setError("")
    clearTimeout(timer)
    timer = setTimeout(close, 180000)
    try {
      if (mode() === "Use" && existing) {
        const selectedIndices = existingFields().flatMap((f, i) =>
          selected().includes(f.label) ? [i] : []
        )
        await sendProfile({
          ...delivery,
          raw: existing.raw,
          read: () => active.reveal(existing.id),
          selected: selectedIndices,
        })
      } else {
        await writeFromChat({
          ...delivery,
          existing,
          resume: !!resume(),
          session: active,
          kind: kind(),
          name: name(),
          labels: labels(),
        })
      }
      if (!current()) return
      pending.finish(clientMessageID)
      setReceipt(
        mode() === "Use"
          ? "Sent the selected fields to this chat."
          : mode() === "Update"
            ? "Updated in Vault."
            : "Saved in Vault."
      )
      lock()
    } catch (e) {
      if (!current()) return
      if (e instanceof AwaitingAnswer) {
        setResume(clientMessageID)
        setError(
          "The request was sent. Check for its reply without sending another message."
        )
        return
      }
      const prior = pending.read()
      if (prior) {
        setResume(undefined)
        await reconcile(prior)
        if (current())
          setError(
            e instanceof SharedChatError
              ? "Agent access changed. No Vault fields were updated. Choose an unshared agent."
              : mode() === "Use"
                ? "Couldn’t confirm the field handoff. Check this chat before trying again."
                : "Couldn’t confirm the Vault change. Reopen the item before trying again."
          )
        return
      }
      if (current())
        setError(
          e instanceof SharedChatError
            ? "This chat has other viewers or a pending invitation."
            : "Couldn’t confirm the action. Check Vault and this chat before retrying."
        )
    } finally {
      setBusy(false)
      if (current()) arm()
    }
  }
  const activity = () => {
    if (!busy() && current()) arm()
  }
  return (
    <Dialog
      open
      onOpenChange={(open) => {
        if (!open) close()
      }}
    >
      <DialogContent
        onInput={activity}
        onPointerDown={activity}
        onKeyDown={activity}
        class="max-h-[85dvh] overflow-y-auto"
      >
        <DialogHeader>
          <DialogTitle>
            <T>Vault in chat</T>
          </DialogTitle>
          <DialogDescription>
            <Show
              when={agent()}
              fallback={<T>Unlock on this device to give this agent a task.</T>}
            >
              {(a) => (
                <span>
                  {a().name} · <T>Permission for one task</T>
                </span>
              )}
            </Show>
          </DialogDescription>
        </DialogHeader>
        <Show
          when={!receipt()}
          fallback={
            <>
              <p role="status">{receipt()}</p>
              <Button onClick={close}>
                <T>Done</T>
              </Button>
            </>
          }
        >
          <Show
            when={agent()}
            fallback={<SovereignFactsUnlock vault unlock={unlock} />}
          >
            <Show
              when={!interrupted()}
              fallback={
                <>
                  <p role="status">
                    {outcome()?.message || "Checking previous delivery…"}
                  </p>
                  <Button
                    variant="outline"
                    disabled={!outcome() || busy()}
                    onClick={() => {
                      const id = interrupted()
                      if (id) void reconcile(id)
                    }}
                  >
                    <T>Check delivery</T>
                  </Button>
                  <Button
                    disabled={
                      !outcome() || outcome()?.waiting === true || busy()
                    }
                    onClick={() => {
                      const id = interrupted()
                      if (id) pending.finish(id)
                      setInterrupted(undefined)
                      reset()
                    }}
                  >
                    <T>Dismiss and start a new task</T>
                  </Button>
                </>
              }
            >
              <fieldset
                disabled={busy() || !!resume()}
                class="min-w-0 space-y-3"
              >
                <div class="flex gap-2">
                  <For each={["Save", "Update", "Use"] as Mode[]}>
                    {(action) => (
                      <Button
                        aria-pressed={mode() === action ? "true" : "false"}
                        variant={mode() === action ? "default" : "outline"}
                        onClick={() => {
                          if (mode() !== action) {
                            reset()
                            setKind("Address")
                            setMode(action)
                          }
                        }}
                      >
                        {action}
                      </Button>
                    )}
                  </For>
                </div>
                <Show
                  when={mode() === "Save"}
                  fallback={
                    <>
                      <label class="block">
                        <T>Vault item</T>
                        <select
                          class="block min-h-11 w-full rounded-md border bg-background"
                          value={picked()?.id ?? ""}
                          onChange={(e) => void choose(e.currentTarget.value)}
                        >
                          <option value="">Choose an item</option>
                          <For each={items()}>
                            {(item) => (
                              <option value={item.id}>
                                {item.name} · {item.kind}
                              </option>
                            )}
                          </For>
                        </select>
                      </label>
                      <Show when={picked()}>
                        <p class="text-sm">
                          {mode() === "Use"
                            ? "Send only these fields. They will remain in chat history."
                            : "Allow changes to these fields only. Existing values stay on this device."}
                        </p>
                        <For each={choices()}>
                          {(label) => (
                            <label class="flex min-h-9 items-center gap-2 break-all">
                              <input
                                type="checkbox"
                                checked={selected().includes(label)}
                                onChange={(e) =>
                                  setSelected(
                                    e.currentTarget.checked
                                      ? [...selected(), label]
                                      : selected().filter((l) => l !== label)
                                  )
                                }
                              />
                              {label}
                              <Show when={mode() === "Use"}>
                                {" "}
                                ·{" "}
                                {
                                  existingFields().find(
                                    (f) => f.label === label
                                  )?.value
                                }
                              </Show>
                            </label>
                          )}
                        </For>
                      </Show>
                    </>
                  }
                >
                  <label class="block">
                    <T>New item</T>
                    <select
                      class="block min-h-11 w-full rounded-md border bg-background"
                      value={kind()}
                      onChange={(e) => setKind(e.currentTarget.value as Kind)}
                    >
                      <For each={Object.keys(templates)}>
                        {(k) => <option>{k}</option>}
                      </For>
                    </select>
                  </label>
                  <label class="block">
                    <T>Item name</T>
                    <Input
                      maxlength={128}
                      value={name()}
                      autocomplete="off"
                      onInput={(e) => setName(e.currentTarget.value)}
                    />
                  </label>
                  <Show when={kind() === "Custom fields"}>
                    <label class="block">
                      <T>Field names separated by commas</T>
                      <Input
                        maxlength={512}
                        value={custom()}
                        onInput={(e) => setCustom(e.currentTarget.value)}
                      />
                    </label>
                  </Show>
                  <p class="text-sm">
                    <T>
                      This agent will be listed on the new item. Future tasks
                      still need permission.
                    </T>
                  </p>
                </Show>
                <label class="block">
                  <T>Message to agent</T>
                  <Textarea
                    maxlength={1024}
                    value={task()}
                    onInput={(e) => setTask(e.currentTarget.value)}
                    placeholder={
                      mode() === "Use"
                        ? "Fill the form and show me before submitting."
                        : "Save the details we just discussed."
                    }
                  />
                </label>
                <p class="text-sm text-muted-foreground">
                  <T>
                    Your message, requested field names and the reply stay in
                    chat. Keep this window open until the task finishes.
                  </T>
                </p>
                <Button
                  class="w-full"
                  disabled={!valid() || !!resume()}
                  onClick={() => void submit()}
                >
                  {busy()
                    ? "Working…"
                    : mode() === "Use"
                      ? "Send selected fields"
                      : mode() === "Update"
                        ? "Allow update"
                        : "Allow save"}
                </Button>
              </fieldset>
              <Show when={resume()}>
                <Button disabled={busy()} onClick={() => void submit()}>
                  <T>Check for reply</T>
                </Button>
              </Show>
            </Show>
          </Show>
          <Show when={error()}>
            <p role="alert">{error()}</p>
          </Show>
        </Show>
      </DialogContent>
    </Dialog>
  )
}
