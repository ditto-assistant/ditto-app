import { type JSX, splitProps } from "solid-js"

/** One frame for the Ditto and connected-thread composers. Their controls and
 * send behavior differ, but the visible command pill must not change shape
 * when the destination changes. */
export default function V2ComposerFrame(
  props: JSX.HTMLAttributes<HTMLDivElement>
) {
  const [local, rest] = splitProps(props, ["class", "children"])
  return (
    <div {...rest} class={`v2-composer-frame ${local.class ?? ""}`}>
      {local.children}
    </div>
  )
}
