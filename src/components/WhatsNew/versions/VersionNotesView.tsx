import { type Component, createComponent, For, lazy } from "solid-js"
import { type VersionNotes, VersionNotesSchema } from "./schema"
import { VersionSection } from "./VersionTemplate"

/**
 * Renders one version's release notes from its JSON data. This is the single
 * shared component behind every per-version entry in `versionsList.ts` —
 * `VersionTemplate.tsx` stays the only place that knows how a section looks.
 */
const VersionNotesView: Component<{ notes: VersionNotes }> = (props) => (
  <div>
    <For each={props.notes.sections}>
      {(section) => <VersionSection {...section} />}
    </For>
  </div>
)

/**
 * Wraps a `import.meta.glob` JSON loader in a lazy component so each version's
 * notes stay a separate lazy chunk, exactly like the old per-version TSX
 * components. `lazy` suspends at the consumer's nearest `<Suspense>` boundary
 * (the per-row boundary in AboutTabContent, the modal content in WhatsNew) —
 * same boundary behavior as before, never the app-wide boundary.
 *
 * JSON is validated against the Zod schema in dev/test builds; production
 * trusts the build-time data (it is authored in-repo and covered by
 * `schema.test.ts`).
 */
export const lazyVersionNotes = (
  loader: () => Promise<{ default: VersionNotes }>
): Component =>
  // Each mount owns its lazy request. Resetting a release-note error boundary
  // therefore invokes the loader again instead of reusing a rejected promise.
  (props) =>
    createComponent(
      lazy(async () => {
        const mod = await loader()
        const notes = import.meta.env.PROD
          ? mod.default
          : VersionNotesSchema.parse(mod.default)
        return { default: () => <VersionNotesView notes={notes} /> }
      }),
      props
    )
