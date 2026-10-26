import { type JSX, Show } from "solid-js"
import PaperCharacter, { type PaperLook } from "./PaperCharacter"
import PaperWorkScene, { type SceneID } from "./PaperWorkScene"
import type { WorkState } from "./paperScenario"

export function sceneAngle(scene: SceneID) {
  return scene === "computer"
    ? 58
    : scene === "teacher"
      ? 36
      : scene === "notebook"
        ? -16
        : 0
}

/** Shared choreography: the studio and size study use exactly the same rig. */
export default function PaperScene(props: {
  scene: SceneID
  activity: WorkState
  look: PaperLook
  moving: boolean
  angle?: number
  class?: string
  fallback?: JSX.Element
}) {
  return (
    <div
      class={`ps-stage ${props.class ?? ""}`}
      data-scene={props.scene}
      data-activity={props.activity}
      data-motion={props.moving ? "running" : "paused"}
    >
      <Show when={props.scene !== "mail"}>
        <div
          class="ps-actor"
          data-scene={props.scene}
          style={{
            "--ps-view-y": `${props.angle ?? sceneAngle(props.scene)}deg`,
          }}
        >
          <div class="ps-body-pose">
            <PaperCharacter
              look={props.look}
              size={180}
              activity={props.activity}
              animate={props.moving}
            />
          </div>
        </div>
      </Show>
      <Show when={props.scene !== "simple"} fallback={props.fallback}>
        <PaperWorkScene
          scene={props.scene}
          activity={props.activity}
          tone={props.look.tone}
          look={props.look}
          moving={props.moving}
        />
      </Show>
    </div>
  )
}
