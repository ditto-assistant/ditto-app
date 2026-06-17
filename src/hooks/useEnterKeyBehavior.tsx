import { createEffect, createMemo, createSignal } from "solid-js"
import { EnterKeyBehavior } from "@/api/getUser"
import { useStableUserData, useUserPreferences } from "@/hooks/useUser"

const defaultEnterKeyBehavior: EnterKeyBehavior = "send"
const storageKey = "ditto-enter-key-behavior"

function isEnterKeyBehavior(value: string | null): value is EnterKeyBehavior {
  return value === "send" || value === "newline"
}

function readStoredEnterKeyBehavior(): EnterKeyBehavior {
  if (typeof window === "undefined") {
    return defaultEnterKeyBehavior
  }

  const storedValue = localStorage.getItem(storageKey)
  return isEnterKeyBehavior(storedValue) ? storedValue : defaultEnterKeyBehavior
}

function persistEnterKeyBehavior(value: EnterKeyBehavior) {
  if (typeof window !== "undefined") {
    localStorage.setItem(storageKey, value)
  }
}

export function useEnterKeyBehavior() {
  const { user: stableUser } = useStableUserData()
  const updatePreferences = useUserPreferences()
  const [localEnterKeyBehavior, setLocalEnterKeyBehavior] =
    createSignal<EnterKeyBehavior>(readStoredEnterKeyBehavior())

  createEffect(() => {
    const serverPreference = stableUser()?.preferences?.enterKeyBehavior
    if (!serverPreference) return

    setLocalEnterKeyBehavior(serverPreference)
    persistEnterKeyBehavior(serverPreference)
  })

  const enterKeyBehavior = createMemo((): EnterKeyBehavior => {
    return (
      stableUser()?.preferences?.enterKeyBehavior || localEnterKeyBehavior()
    )
  })

  const setEnterKeyBehavior = (value: EnterKeyBehavior) => {
    setLocalEnterKeyBehavior(value)
    persistEnterKeyBehavior(value)
    updatePreferences.mutate({ enterKeyBehavior: value })
  }

  return {
    enterKeyBehavior,
    setEnterKeyBehavior,
    get isPending() {
      return updatePreferences.isPending
    },
  }
}
