import type { User } from "firebase/auth"
import {
  type Accessor,
  createEffect,
  createSignal,
  onCleanup,
  onMount,
  untrack,
} from "solid-js"
import {
  type PromptSuggestionRequest,
  streamPromptSuggestion,
} from "@/api/promptSuggestions"

// Only eligibility survives reload, scoped to Firebase's sign-in session.
// Ghost text stays runtime-only and never enters the draft before acceptance.
const sentThreads = new Map<string, number>()
const ELIGIBILITY_KEY = "ditto-prompt-suggestion-eligibility-v1"
let turnRevision = 0
const DEBOUNCE_MS = 450

export interface PromptSuggestion {
  text: string
  prefix: string
  mode: PromptSuggestionRequest["mode"]
  complete: boolean
}

interface PromptSuggestionOptions {
  user: Accessor<User | null | undefined>
  accountVersion: Accessor<number>
  agentId: Accessor<string>
  kgId: Accessor<string | undefined>
  enabled: Accessor<boolean>
  blocked: Accessor<boolean>
  busy: Accessor<boolean>
  focused: Accessor<boolean>
  text: Accessor<string>
  selection: Accessor<readonly [number, number]>
  composing: Accessor<boolean>
  newThread?: Accessor<boolean>
  skipMemories?: Accessor<boolean>
  memorySourceProviders?: Accessor<readonly string[]>
  request?: typeof streamPromptSuggestion
}

export function usePromptSuggestions(options: PromptSuggestionOptions) {
  const [suggestion, setSuggestion] = createSignal<PromptSuggestion | null>(
    null
  )
  const [sentRevision, setSentRevision] = createSignal(0)
  const [visible, setVisible] = createSignal(
    document.visibilityState !== "hidden"
  )
  const [dismissed, setDismissed] = createSignal("")
  let activeController: AbortController | undefined
  let currentAccount = ""
  const attempted = new Set<string>()
  const loginKey = () => {
    const user = options.user()
    return user
      ? `${user.uid}\0${user.metadata?.lastSignInTime ?? `runtime:${options.accountVersion()}`}`
      : ""
  }
  const scopeFor = (
    agentId: string,
    kgId: string | undefined,
    newThread = false
  ) =>
    `${loginKey()}\0${kgId ?? ""}\0${agentId}${newThread ? "\0new-thread" : ""}`
  const recallKey = () =>
    JSON.stringify([
      options.skipMemories?.() ?? false,
      [...(options.memorySourceProviders?.() ?? [])].sort(),
    ])

  onMount(() => {
    const change = () => setVisible(document.visibilityState !== "hidden")
    document.addEventListener("visibilitychange", change)
    onCleanup(() => document.removeEventListener("visibilitychange", change))
  })

  createEffect(() => {
    const account = loginKey()
    if (account !== currentAccount) {
      sentThreads.clear()
      attempted.clear()
      try {
        const stored: unknown = JSON.parse(
          sessionStorage.getItem(ELIGIBILITY_KEY) ?? "null"
        )
        if (
          account &&
          stored &&
          typeof stored === "object" &&
          "login" in stored &&
          stored.login === account &&
          "threads" in stored &&
          Array.isArray(stored.threads)
        ) {
          for (const entry of stored.threads.slice(-50))
            if (
              Array.isArray(entry) &&
              typeof entry[0] === "string" &&
              entry[0].startsWith(`${account}\0`) &&
              typeof entry[1] === "number" &&
              Number.isFinite(entry[1])
            ) {
              sentThreads.set(entry[0], entry[1])
              turnRevision = Math.max(turnRevision, entry[1])
            }
        } else sessionStorage.removeItem(ELIGIBILITY_KEY)
      } catch {
        /* Storage can be unavailable; eligibility remains local. */
      }
    }
    currentAccount = account
  })

  createEffect(() => {
    activeController?.abort()
    setSuggestion(null)
    if (!options.enabled()) return
    const user = options.user()
    const agentId = options.agentId()
    const kgId = options.kgId()
    const newThread = options.newThread?.() ?? false
    const scope = scopeFor(agentId, kgId, newThread)
    void options.accountVersion()
    const blocked = options.blocked()
    const busy = options.busy()
    const text = options.text()
    const composing = options.composing()
    const isVisible = visible()
    const dismissedKey = dismissed()
    const skipMemories = options.skipMemories?.() ?? false
    const memorySourceProviders = [...(options.memorySourceProviders?.() ?? [])]
    const recall = recallKey()
    void sentRevision()
    if (!user || !agentId || blocked || busy || composing || !isVisible) return
    const mode = text === "" ? "followup" : "autocomplete"
    const turn = sentThreads.get(scope)
    if (mode === "followup" && (newThread || !turn)) return
    const focused = mode === "autocomplete" ? options.focused() : true
    const [start, end] = mode === "autocomplete" ? options.selection() : [0, 0]
    if (
      mode === "autocomplete" &&
      (!focused ||
        text.trim().length < 3 ||
        start !== text.length ||
        end !== start)
    )
      return
    const key = `${scope}\0${turn ?? 0}\0${recall}\0${text}`
    if (dismissedKey === key || attempted.has(key)) return
    const controller = new AbortController()
    activeController = controller
    const timer = setTimeout(
      () => {
        attempted.add(key)
        if (attempted.size > 80)
          attempted.delete(attempted.values().next().value!)
        const request = options.request ?? streamPromptSuggestion
        const state: PromptSuggestion = {
          text: "",
          prefix: text,
          mode,
          complete: false,
        }
        void request(
          user,
          {
            mode,
            agentId,
            kgId,
            prefix: text,
            suffix: "",
            skipMemories,
            memorySourceProviders,
            ...(newThread ? { newThread: true } : {}),
          },
          controller.signal,
          (delta) => {
            if (controller.signal.aborted) return
            state.text += delta
            setSuggestion({ ...state })
          }
        )
          .then((complete) => {
            if (controller.signal.aborted) return
            if (complete && state.text.trim())
              setSuggestion({ ...state, complete: true })
            else setSuggestion(null)
          })
          .catch(() => {
            if (!controller.signal.aborted) setSuggestion(null)
          })
      },
      mode === "followup" ? 150 : DEBOUNCE_MS
    )
    onCleanup(() => {
      clearTimeout(timer)
      controller.abort()
    })
  })

  const dismiss = () => {
    const scope = scopeFor(
      options.agentId(),
      options.kgId(),
      options.newThread?.() ?? false
    )
    setDismissed(
      `${scope}\0${sentThreads.get(scope) ?? 0}\0${recallKey()}\0${options.text()}`
    )
    activeController?.abort()
    setSuggestion(null)
  }
  return {
    suggestion,
    dismiss,
    markSent(agentId: string, kgId: string | undefined) {
      untrack(() => {
        const scope = scopeFor(agentId, kgId)
        turnRevision = Math.max(turnRevision, sentThreads.get(scope) ?? 0) + 1
        sentThreads.set(scope, turnRevision)
      })
      while (sentThreads.size > 50)
        sentThreads.delete(sentThreads.keys().next().value!)
      try {
        sessionStorage.setItem(
          ELIGIBILITY_KEY,
          JSON.stringify({ login: loginKey(), threads: [...sentThreads] })
        )
      } catch {
        /* Keep the in-memory session when storage is blocked. */
      }
      setSentRevision((revision) => revision + 1)
    },
    accept(): string | null {
      const current = suggestion()
      if (
        !current?.complete ||
        !current.text ||
        current.prefix !== options.text()
      )
        return null
      const accepted = current.prefix + current.text
      dismiss()
      return accepted
    },
  }
}
