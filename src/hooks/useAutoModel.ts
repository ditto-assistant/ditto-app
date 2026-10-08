import { type Accessor, createMemo } from "solid-js"
import { DEFAULT_PREFERENCES } from "@/constants"
import { useModelPreferences } from "@/hooks/useModelPreferences"
import { type AutoLevel, autoLevelOf, autoModelId } from "@/lib/autoModel"

/**
 * The Auto model choice as the model-selection surfaces need it: the level it
 * is set to, and a setter. It is offered to everyone and is off until chosen.
 *
 * Auto is a model preference like any other, so turning it on stores an Auto
 * id as the user's model and turning it off stores the default model. Picking
 * a model from the list turns it off the same way, with no extra bookkeeping.
 */
export function useAutoModel(kgId?: Accessor<string | undefined>) {
  const preferences = useModelPreferences(kgId)
  const level = createMemo(() =>
    autoLevelOf(preferences.preferences?.mainModel)
  )
  return {
    level,
    // The reasoning effort is set with the model, as picking from the list
    // does, so none is left over from the model being replaced. Auto chooses
    // how long to think for each message and takes no effort; turning it off
    // returns to the default model at its default effort.
    setLevel: (next: AutoLevel | undefined) =>
      preferences.updatePreferences(
        next
          ? { mainModel: autoModelId(next), reasoningEffort: "" }
          : {
              mainModel: DEFAULT_PREFERENCES.mainModel,
              reasoningEffort: DEFAULT_PREFERENCES.reasoningEffort,
            }
      ),
  }
}
