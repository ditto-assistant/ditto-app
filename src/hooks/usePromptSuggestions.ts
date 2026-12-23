import type { User } from "firebase/auth"
import {
  type Accessor,
  createEffect,
  createMemo,
  createSignal,
  onSettled,
  untrack,
} from "solid-js"
import {
  type PromptSuggestionRequest,
  streamPromptSuggestion,
} from "@/api/promptSuggestions"
import { isVisibleFollowUp, suggestionTextKey } from "@/lib/suggestionText"

// Only eligibility survives reload, scoped to Firebase's sign-in session.
// Ghost text stays runtime-only and never enters the draft before acceptance.
const sentThreads = new Map<string, number>()
// The last few messages sent per scope, as comparison keys. Runtime-only like
// ghost text: a suggestion that repeats one of them is an echo of what the
// person just said, not a next step (ditto-assistant/ditto-app#3759). The
// server's recent turns can lag a send that has not finished, so this check
// cannot be left to the model's context alone.
const sentTexts = new Map<string, string[]>()
const SENT_TEXTS_PER_SCOPE = 5
const ELIGIBILITY_KEY = "ditto-prompt-suggestion-eligibility-v1"
let turnRevision = 0
const DEBOUNCE_MS = 450

/**
 * Whether a finished suggestion would put a message the person just sent back
 * in their composer: a follow-up equal to it, or an autocomplete whose
 * completed draft is.
 */
function repeatsSentMessage(
  scope: string,
  suggestion: Pick<PromptSuggestion, "mode" | "prefix" | "text">
): boolean {
  const recent = sentTexts.get(scope)
  if (!recent?.length) return false
  const draft =
    suggestion.mode === "autocomplete"
      ? suggestion.prefix + suggestion.text
      : suggestion.text
  return recent.includes(suggestionTextKey(draft))
}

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
  inlineEnabled: Accessor<boolean>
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
  const recallKey = createMemo(() =>
    JSON.stringify([
      options.skipMemories?.() ?? false,
      [...(options.memorySourceProviders?.() ?? [])].sort(),
    ])
  )

  onSettled(() => {
    const change = () => setVisible(document.visibilityState !== "hidden")
    document.addEventListener("visibilitychange", change)
    return () => document.removeEventListener("visibilitychange", change)
  })

  createEffect(loginKey, (account) => {
    if (account !== currentAccount) {
      sentThreads.clear()
      sentTexts.clear()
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

  createEffect(
    () => {
      if (!options.enabled()) return null
      const text = options.text()
      if (text !== "" && !options.inlineEnabled()) return null
      const mode = text === "" ? "followup" : "autocomplete"
      return {
        user: options.user(),
        agentId: options.agentId(),
        kgId: options.kgId(),
        newThread: options.newThread?.() ?? false,
        login: loginKey(),
        accountVersion: options.accountVersion(),
        blocked: options.blocked(),
        busy: options.busy(),
        text,
        composing: options.composing(),
        isVisible: visible(),
        dismissedKey: dismissed(),
        skipMemories: options.skipMemories?.() ?? false,
        memorySourceProviders: [...(options.memorySourceProviders?.() ?? [])],
        recall: recallKey(),
        sentRevision: sentRevision(),
        mode,
        focused: mode === "autocomplete" ? options.focused() : true,
        selection: mode === "autocomplete" ? options.selection() : [0, 0],
      } as const
    },
    (input) => {
      if (activeController) {
        activeController.abort()
        activeController = undefined
      }
      if (untrack(suggestion) !== null) setSuggestion(null)
      if (!input) return
      const {
        user,
        agentId,
        kgId,
        newThread,
        login,
        blocked,
        busy,
        text,
        composing,
        isVisible,
        dismissedKey,
        skipMemories,
        memorySourceProviders,
        recall,
        mode,
        focused,
        selection: [start, end],
      } = input
      const scope = `${login}\0${kgId ?? ""}\0${agentId}${newThread ? "\0new-thread" : ""}`
      if (!user || !agentId || blocked || busy || composing || !isVisible)
        return
      const turn = sentThreads.get(scope)
      if (mode === "followup" && (newThread || !turn)) return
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
      let controller: AbortController | undefined
      const timer = setTimeout(
        () => {
          controller = new AbortController()
          activeController = controller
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
              memorySourceProviders: [...memorySourceProviders],
              ...(newThread ? { newThread: true } : {}),
            },
            controller.signal,
            (delta) => {
              if (controller?.signal.aborted) return
              state.text += delta
              // A rejected prediction must never flash in the empty composer.
              if (mode === "autocomplete") setSuggestion({ ...state })
            }
          )
            .then((complete) => {
              if (controller?.signal.aborted) return
              if (
                complete &&
                state.text.trim() &&
                !repeatsSentMessage(scope, state)
              )
                setSuggestion({ ...state, complete: true })
              else setSuggestion(null)
            })
            .catch(() => {
              if (!controller?.signal.aborted) setSuggestion(null)
            })
        },
        mode === "followup" ? 150 : DEBOUNCE_MS
      )
      return () => {
        clearTimeout(timer)
        if (controller) {
          controller.abort()
          if (activeController === controller) activeController = undefined
        }
      }
    }
  )

  // A follow-up that a card in the feed already offers as a button would be the
  // same suggestion twice on screen. Checked on read, so a card that mounts
  // after the ghost text finished still hides it.
  const shown = createMemo(() => {
    const current = suggestion()
    if (!current) return null
    if (
      current.mode === "followup" &&
      current.complete &&
      isVisibleFollowUp(current.text)
    )
      return null
    return current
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
    suggestion: shown,
    dismiss,
    /**
     * Record a send in this scope. `text` is the message as sent; later
     * suggestions that repeat it are dropped rather than offered back.
     */
    markSent(agentId: string, kgId: string | undefined, text = "") {
      untrack(() => {
        const scope = scopeFor(agentId, kgId)
        turnRevision = Math.max(turnRevision, sentThreads.get(scope) ?? 0) + 1
        sentThreads.set(scope, turnRevision)
        const key = suggestionTextKey(text)
        if (key) {
          const recent = (sentTexts.get(scope) ?? []).filter((k) => k !== key)
          recent.push(key)
          sentTexts.delete(scope)
          sentTexts.set(scope, recent.slice(-SENT_TEXTS_PER_SCOPE))
          while (sentTexts.size > 50)
            sentTexts.delete(sentTexts.keys().next().value!)
        }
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
      const current = shown()
      if (
        activeController?.signal.aborted ||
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
