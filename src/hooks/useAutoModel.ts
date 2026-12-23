import { type Accessor, createMemo } from "solid-js"
import { DEFAULT_MANUAL_MODEL, DEFAULT_MANUAL_REASONING } from "@/constants"
import { useSavedKeys } from "@/hooks/useKeyStorage"
import { useModelPreferences } from "@/hooks/useModelPreferences"
import {
  type AutoLevel,
  autoLevelOf,
  autoModelId,
  DEFAULT_AUTO_LEVEL,
} from "@/lib/autoModel"
import { defaultTEEManualModel } from "@/lib/tee"

/**
 * The Auto model choice as the model-selection surfaces need it: the level it
 * is set to, and a setter. New accounts start on Auto · Balanced.
 *
 * Auto is a model preference like any other, so turning it on stores an Auto
 * id as the user's model and turning it off stores the default manual model. Picking
 * a model from the list turns it off the same way, with no extra bookkeeping.
 */
export function useAutoModel(
  kgId?: Accessor<string | undefined>,
  autoOnly?: Accessor<boolean>
) {
  const preferences = useModelPreferences(kgId)
  const savedKeys = useSavedKeys()
  const level = createMemo(
    () =>
      // Project known Auto-only access without rewriting the saved manual preference.
      autoLevelOf(preferences.preferences?.mainModel) ??
      (autoOnly?.() ? DEFAULT_AUTO_LEVEL : undefined)
  )
  return {
    level,
    get isLoading() {
      return preferences.isLoading
    },
    get isError() {
      return preferences.isError
    },
    refetch: preferences.refetch,
    // The reasoning effort is set with the model, as picking from the list
    // does, so none is left over from the model being replaced. Auto chooses
    // how long to think for each message and takes no effort; turning it off
    // returns to the default manual model and its usual reasoning effort.
    setLevel: (next: AutoLevel | undefined) => {
      if (!next && autoOnly?.()) return
      if (!next && preferences.preferences?.teeOnly) {
        const teeFallback = defaultTEEManualModel(savedKeys())
        if (!teeFallback) return
        return preferences.updatePreferences({
          mainModel: teeFallback,
          reasoningEffort: "",
        })
      }
      return preferences.updatePreferences(
        next
          ? { mainModel: autoModelId(next), reasoningEffort: "" }
          : {
              mainModel: DEFAULT_MANUAL_MODEL,
              reasoningEffort: DEFAULT_MANUAL_REASONING,
            }
      )
    },
  }
}
