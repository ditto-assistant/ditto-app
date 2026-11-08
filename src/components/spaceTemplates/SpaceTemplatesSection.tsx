import { type Accessor, Show } from "solid-js"
import { FLAG_SPACE_TEMPLATES } from "@/api/features"
import { SettingsGroup } from "@/components/shell/SettingsPrimitives"
import { useFeature } from "@/hooks/useFeatures"
import { T } from "@/i18n"
import { SpaceTemplateGallery } from "./SpaceTemplateGallery"
import {
  type ManagedSpace,
  SpaceTemplatePublishCard,
} from "./SpaceTemplatePublishCard"

export const SPACE_TEMPLATES_SECTION_ID = "space-templates"

/**
 * Settings → Spaces & sharing → Templates: the active Space's template
 * status (when the caller manages it) and the gallery. Nothing renders while
 * `space_templates` is off.
 */
export function SpaceTemplatesSection(props: {
  managedSpace: Accessor<ManagedSpace | null>
}) {
  const enabled = useFeature(FLAG_SPACE_TEMPLATES)
  return (
    <Show when={enabled()}>
      <div id={SPACE_TEMPLATES_SECTION_ID}>
        <SettingsGroup
          title={<T>Templates</T>}
          description={
            <T>
              Start a new Space from a copy of another, or offer one of yours.
            </T>
          }
          bodyClass="space-y-5"
        >
          <Show when={props.managedSpace()}>
            {(space) => <SpaceTemplatePublishCard space={space()} />}
          </Show>
          <SpaceTemplateGallery />
        </SettingsGroup>
      </div>
    </Show>
  )
}
