import { useQueryClient } from "@tanstack/solid-query"
import {
  type Accessor,
  createEffect,
  createSignal,
  onCleanup,
  untrack,
} from "solid-js"
import {
  activateJourney,
  getJourney,
  type OnboardingJourney,
  patchJourney,
  resolveRequirement,
} from "@/api/onboarding"
import { useAuth } from "@/hooks/useAuth"
import {
  onboardingJourneyKey,
  onboardingJourneysKey,
} from "@/hooks/useOnboarding"
import {
  type OnboardingCommand,
  OnboardingQueue,
  type OnboardingSelection,
} from "@/lib/onboardingQueue"

const storageKey = (uid: string, id: string) =>
  `onboarding-selections:v1:${encodeURIComponent(uid)}:${encodeURIComponent(id)}`

export function useOnboardingEditor(
  source: Accessor<OnboardingJourney | undefined>
) {
  const { user } = useAuth()
  const client = useQueryClient()
  const [revision, changed] = createSignal(0)
  let queue: OnboardingQueue | undefined
  let scope = ""
  const currentScope = () => `${user()?.uid ?? ""}:${source()?.id ?? ""}`
  createEffect(
    () => ({ uid: user()?.uid, journey: source() }),
    ({ uid, journey }) => {
      const nextScope = `${uid ?? ""}:${journey?.id ?? ""}`
      if (scope !== nextScope) {
        queue?.dispose()
        queue = undefined
        scope = nextScope
      }
      if (!uid || !journey) {
        changed((n) => n + 1)
        return
      }
      if (queue) {
        queue.adopt(journey)
        return
      }
      const id = journey.id
      const key = storageKey(uid, id)
      queue = new OnboardingQueue(journey, {
        changed: () => changed((n) => n + 1),
        persist: (selections) => {
          try {
            if (selections.length)
              sessionStorage.setItem(key, JSON.stringify(selections))
            else sessionStorage.removeItem(key)
          } catch {
            /* Saving to the backend remains available without storage. */
          }
        },
        saved: (saved) => {
          if (untrack(currentScope) === nextScope) {
            client.setQueryData([...onboardingJourneyKey(id), uid], saved)
            void client.invalidateQueries({
              queryKey: [...onboardingJourneysKey, uid],
            })
          }
        },
        refresh: () => getJourney(id),
        send: (command, revision) => {
          if (untrack(currentScope) !== nextScope)
            return Promise.reject(new Error("Account or journey changed"))
          if (command.kind === "select")
            return resolveRequirement({
              journeyId: id,
              revision,
              slot: command.slot,
              connectionId: command.connectionId,
            })
          if (command.kind === "dismiss")
            return patchJourney({ id, revision, dismissed: command.dismissed })
          return activateJourney({ id, revision })
        },
      })
      let restored: OnboardingSelection[] = []
      try {
        const value: unknown = JSON.parse(sessionStorage.getItem(key) ?? "[]")
        if (Array.isArray(value))
          restored = value.filter(
            (item): item is OnboardingSelection =>
              item &&
              typeof item.slot === "string" &&
              typeof item.connectionId === "string" &&
              item.connectionId.length <= 256 &&
              journey.requirements.some((r) => r.id === item.slot)
          )
      } catch {
        /* Ignore invalid local selections. */
      }
      queue.restore(restored)
      changed((n) => n + 1)
    }
  )
  onCleanup(() => queue?.dispose())
  const activeQueue = () => {
    revision()
    return scope === currentScope() ? queue : undefined
  }
  return {
    view: () => activeQueue()?.view ?? source(),
    terminal: () => activeQueue()?.terminal,
    error: () => activeQueue()?.error,
    pending: (slot: string) =>
      activeQueue()?.selections.some((item) => item.slot === slot) ?? false,
    retry: () => activeQueue()?.retry(),
    enqueue: (command: OnboardingCommand) =>
      activeQueue()?.enqueue(command) ??
      Promise.reject(new Error("Onboarding is still loading")),
  }
}
