import { createSignal, onCleanup, Show, untrack } from "solid-js"
import {
  type Keyring,
  putSecret,
  type SecretMetadata,
  type WalletUnlockProof,
} from "@/api/secrets"
import { registerSurfaceLeaveGuard } from "@/lib/surfaceLeaveGuard"
import { Button } from "@/components/ui/button"
import { msg, T, useT } from "@/i18n"
import WalletUnlockPrompt from "./secrets/WalletUnlockPrompt"

export type TelegramDraft = {
  name: string
  project: string
  note: string
  mode: string
}
const validName = /^[A-Z][A-Z0-9_]{0,63}$/
const validProject = /^[a-zA-Z0-9][a-zA-Z0-9_.-]{0,63}$/
const ignore = {
  autocomplete: "off" as const,
  "data-1p-ignore": true,
  "data-lpignore": "true",
  "data-bwignore": "true",
}
const inputClass =
  "mt-1 block w-full min-w-0 rounded-lg border bg-background px-3 py-2 text-base"

// Older receipts predate server defaults. Keep the resulting namespace local
// to this Space and agent even when their identifiers contain punctuation.
function legacyProject(kg: string, agent: string) {
  let hash = 2166136261
  for (const ch of JSON.stringify([kg, agent]))
    hash = Math.imul(hash ^ ch.charCodeAt(0), 16777619)
  return "telegram-" + (hash >>> 0).toString(16)
}
export default function TelegramCreate(props: {
  agent: string
  kg: string
  draft?: TelegramDraft
  secrets: SecretMetadata[]
  vault?: Keyring
  onBusy?: (value: boolean) => void
  ready: boolean
  visible: boolean
  close: () => void
  saved: (s: SecretMetadata) => void
  expose: (open: () => void) => void
}) {
  const t = useT()
  // Snapshot once. List refetches and streamed tool updates must never reset
  // the editor. Credentials stay only in the mounted password controls.
  const draft = untrack(() => props.draft)
  const base = draft && validName.test(draft.name) ? draft.name : "TELEGRAM_BOT"
  const [scope, setScope] = createSignal(
    draft && /^telegram-[a-f0-9]{1,16}$/.test(draft.project)
      ? draft.project
      : untrack(() => legacyProject(props.kg, props.agent))
  )
  const [note, setNote] = createSignal(draft?.note ?? "Telegram bot")
  const taken = (n: string) =>
    props.secrets.some((s) => s.scope === scope().trim() && s.name === n)
  function unused() {
    let n = base
    for (let i = 2; taken(n); i++) n = base.slice(0, 55) + "_" + i
    return n
  }
  const [name, setName] = createSignal(untrack(unused))
  const [busy, setBusy] = createSignal(false)
  const [error, setError] = createSignal("")
  let token!: HTMLInputElement,
    pass: HTMLInputElement | undefined,
    details!: HTMLDetailsElement
  let alive = true
  const wallet = () =>
    props.vault?.hasPassphrase === false ? props.vault?.wallet : undefined
  const dirty = () => !!(token?.value || pass?.value)
  function clear() {
    if (token) token.value = ""
    if (pass) pass.value = ""
    setError("")
  }
  function confirmDiscard() {
    return (
      !busy() &&
      (!dirty() ||
        window.confirm(
          t(
            msg(
              "Discard the pasted credentials? Choose Cancel to keep editing."
            )
          )
        ))
    )
  }
  const beforeUnload = (e: BeforeUnloadEvent) => {
    if (dirty()) {
      e.preventDefault()
      e.returnValue = true
    }
  }
  window.addEventListener("beforeunload", beforeUnload)
  const unregister = registerSurfaceLeaveGuard({
    shouldBlock: dirty,
    beforeLeave: async () => confirmDiscard(),
  })
  onCleanup(() => {
    alive = false
    props.onBusy?.(false)
    clear()
    unregister()
    window.removeEventListener("beforeunload", beforeUnload)
  })
  props.expose(() => {
    if (!dirty() && taken(name())) setName(unused())
    requestAnimationFrame(() => {
      if (alive && props.visible) token.focus()
    })
  })
  function validate() {
    if (!alive || busy() || !props.ready || !props.visible) return false
    if (!token.value.trim()) {
      token.focus()
      return false
    }
    if (
      !validName.test(name().trim()) ||
      !validProject.test(scope().trim()) ||
      /^(all|global)$/i.test(scope().trim()) ||
      taken(name().trim())
    ) {
      details.open = true
      setError(
        t(
          msg(
            "Choose an unused uppercase name and a specific project in Details."
          )
        )
      )
      return false
    }
    return true
  }
  async function save(walletProof?: WalletUnlockProof) {
    if (!validate()) return
    if (!walletProof && !pass?.value) {
      pass?.focus()
      return
    }
    setBusy(true)
    props.onBusy?.(true)
    setError("")
    try {
      const result = await putSecret({
        createOnly: true,
        provider: "telegram_bot",
        name: name().trim(),
        scope: scope().trim(),
        description: note().trim(),
        value: token.value.trim(),
        ...(walletProof ? { walletProof } : { passphrase: pass!.value }),
      })
      if (!alive) return
      if (result.err || !result.ok) throw new Error()
      clear()
      props.saved(result.ok)
    } catch {
      if (alive)
        setError(
          t(
            msg(
              "Couldn’t verify and save. Check your token, vault access and whether this name is already used."
            )
          )
        )
    } finally {
      if (alive) {
        setBusy(false)
        props.onBusy?.(false)
      }
    }
  }
  return (
    <div
      hidden={!props.visible}
      class="space-y-3"
      onKeyDown={(e) => {
        e.stopPropagation()
        if (
          e.key === "Enter" &&
          e.target === pass &&
          !wallet() &&
          !e.isComposing
        ) {
          e.preventDefault()
          void save()
        }
        if (e.key === "Escape" && !busy()) {
          e.preventDefault()
          props.close()
        }
      }}
    >
      <p class="break-all font-medium">
        {name()} · {scope()}
      </p>
      <fieldset disabled={busy() || !props.ready} class="min-w-0 space-y-3">
        <label class="block">
          <T>Bot token</T>
          <input
            {...ignore}
            ref={token}
            class={inputClass}
            type="password"
            required
            spellcheck={false}
          />
        </label>
        <Show
          when={wallet()}
          fallback={
            <label class="block">
              <T>Vault passphrase</T>
              <input
                {...ignore}
                ref={pass}
                class={inputClass}
                type="password"
                required
              />
            </label>
          }
        >
          {(w) => (
            <WalletUnlockPrompt
              address={w().address}
              cryptoType={w().cryptoType}
              mode={w().mode}
              actionLabel={t(msg("Sign with TAO wallet to check and save"))}
              pending={busy()}
              beforeSign={validate}
              onProof={(proof) => save(proof)}
              testIdPrefix="telegram-wallet"
            />
          )}
        </Show>
        <details ref={details} class="space-y-2">
          <summary class="cursor-pointer">
            <T>Details</T>
          </summary>
          <label class="block">
            <T>Name</T>
            <input
              {...ignore}
              class={inputClass}
              maxlength={64}
              value={name()}
              onInput={(e) => setName(e.currentTarget.value.toUpperCase())}
            />
          </label>
          <Show when={taken(name())}>
            <Button type="button" onClick={() => setName(unused())}>
              <T>Use next available name</T>
            </Button>
          </Show>
          <label class="block">
            <T>Project</T>
            <input
              {...ignore}
              class={inputClass}
              maxlength={64}
              value={scope()}
              onInput={(e) => setScope(e.currentTarget.value)}
            />
          </label>
          <label class="block">
            <T>Note</T>
            <input
              {...ignore}
              class={inputClass}
              maxlength={160}
              value={note()}
              onInput={(e) => setNote(e.currentTarget.value)}
            />
          </label>
        </details>
        <Show when={error()}>
          <p role="alert">{error()}</p>
        </Show>
        <p class="text-xs">
          <T>
            Saving verifies the bot. Connect and pair privately next. Group
            Q&amp;A needs separate approval.
          </T>
        </p>
        <div class="flex flex-wrap gap-2">
          <Show when={!wallet()}>
            <Button
              type="button"
              onClick={() => void save()}
              disabled={!props.ready || busy()}
            >
              <T>Verify and save</T>
            </Button>
          </Show>
          <Button type="button" variant="outline" onClick={props.close}>
            <T>Collapse</T>
          </Button>
          <Button
            type="button"
            variant="ghost"
            onClick={() => {
              if (confirmDiscard()) {
                clear()
                props.close()
              }
            }}
          >
            <T>Discard</T>
          </Button>
        </div>
      </fieldset>
    </div>
  )
}
