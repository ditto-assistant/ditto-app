import type { JSX } from "@solidjs/web"
import { FeatureSessionContext, useFeatureSession } from "./useFeatures"

export function FeatureSessionProvider(props: { children: JSX.Element }) {
  const session = useFeatureSession()
  return (
    <FeatureSessionContext value={session}>
      {props.children}
    </FeatureSessionContext>
  )
}
