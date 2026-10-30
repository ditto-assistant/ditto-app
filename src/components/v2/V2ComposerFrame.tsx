import { omit } from "solid-js"
import type { JSX } from "@solidjs/web"

/** One frame for the Ditto and connected-thread composers. Their controls and
 * send behavior differ, but the visible command pill must not change shape
 * when the destination changes. */
export default function V2ComposerFrame(
  props: JSX.HTMLAttributes<HTMLDivElement>
) {
  const local = props
  const rest = omit(props, "class", "children")
  return (
    <div {...rest} class={`v2-composer-frame ${local.class ?? ""}`}>
      {local.children}
    </div>
  )
}
