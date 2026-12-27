import { createSignal, onSettled } from "solid-js"
import type { JSX } from "@solidjs/web"

// The top bar's title is the page's level 1 heading only while the page has
// none of its own (a chat, a memory list, a surface still loading). Otherwise
// screen readers met the same title twice (DITTO-4197).
//
// Headings are counted so the next page mounting before the last one cleans up
// cannot release its claim. The write can land in a cleanup that runs inside an
// owned scope, hence ownedWrite.
const [headings, setHeadings] = createSignal(0, { ownedWrite: true })

export const pageHasHeading = (): boolean => headings() > 0

/** A page's own visible `<h1>`. While mounted, the top bar's title is not a heading. */
export function PageHeading(
  props: JSX.HTMLAttributes<HTMLHeadingElement>
): JSX.Element {
  onSettled(() => {
    setHeadings((count) => count + 1)
    return () => setHeadings((count) => Math.max(0, count - 1))
  })
  return <h1 {...props} />
}
