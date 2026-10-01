import { createMemo } from "solid-js"
import { FLAG_AUTO_MODEL } from "@/api/features"
import { DEFAULT_PREFERENCES } from "@/constants"
import { useFeature } from "@/hooks/useFeatures"
import { useModelPreferences } from "@/hooks/useModelPreferences"
import { type AutoLevel, autoLevelOf, autoModelId } from "@/lib/autoModel"

/**
 * The Auto model choice as the model-selection surfaces need it: whether to
 * offer it, the level it is set to, and a setter.
 *
 * Auto is a model preference like any other, so turning it on stores an Auto
 * id as the user's model and turning it off stores the default model. Picking
 * a model from the list turns it off the same way, with no extra bookkeeping.
 */
export function useAutoModel() {
  const preferences = useModelPreferences()
  const offeredByFlag = useFeature(FLAG_AUTO_MODEL)
  const level = createMemo(() =>
    autoLevelOf(preferences.preferences?.mainModel)
  )
  return {
    level,
    // Someone already on Auto always sees the control, flag or no flag: they
    // must be able to change the level or turn it off.
    offered: () => offeredByFlag() || level() !== undefined,
    setLevel: (next: AutoLevel | undefined) =>
      preferences.updatePreferences({
        mainModel: next ? autoModelId(next) : DEFAULT_PREFERENCES.mainModel,
      }),
  }
}
