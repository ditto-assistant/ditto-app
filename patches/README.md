# Kobalte menu fixes

## Solid `<Show>` narrowed accessor during held `<Loading>` transitions

`solid-js@2.0.0-rc.19`'s `Show` stores its active flag in a plain mutable
closure variable (`let shown = false; ... shown = c;`). When an update inside a
`<Loading>` boundary flips `props.when` to falsy while another read in the same
flush suspends (`NotReadyError`), `<Loading>` keeps the committed `<Show>`
children mounted while the uncommitted transition has already overwritten
`shown` to `false`. Any unrelated reactive update inside those still-mounted
children then reads the narrowed accessor and throws `Stale read from <Show>.`,
crashing the surrounding error boundary (such as `ChatFeedErrorBoundary` during
a space switch) even though the branch is still committed and mounted.

`Switch`/`Match` in the same file already avoids this by reading its
transactional memo (`untrack(switchFunc)()`). The patch drops `let shown` and
checks `!untrack(condition)` in `dist/solid.js`, `dist/solid.dev.js`, and
`dist/solid.observe.js`, so committed reads stay valid while a transition is
held and genuinely post-unmount stale reads still throw.
`src/lib/solidShowTransition.test.tsx` fails without the patch. Remove this
patch when an upstream `solid-js` release fixes `Show`.

## Solid pending-marker sharing (DITTO-2529)

`@solidjs/signals@2.0.0-rc.19`'s `settlePendingSource` walks every dependent
of a source that just settled and, for a dependent still waiting on another
source, stores a pending marker for that source. It built a fresh
`NotReadyError` per dependent per settle wave, while `notifyStatus` already
shares one propagated instance with all dependents. In a space full of Ditto
Router data (`?scenario=large-space-subnet`) drilling into an endpoint spent
about 1.6 s (4x CPU) inside that constructor alone; in the development
runtime, which keeps stack traces, each one also captured a stack.

The patch hands out one marker per source from a `WeakMap`
(`notReadyFor`), in the development, observe and production runtimes. The
marker carries only `source`, and Solid compares markers by `source`, so
sharing it changes no behaviour. `src/lib/solidPendingErrorSharing.test.ts`
counts constructions in one settle wave over 300 rows: 600 on the original
runtime, 1 with the patch. Remove this hunk when upstream allocates the
marker once per source.

## Solid projection settlement (DITTO-2087)

`@solidjs/signals@2.0.0-rc.19` propagates a projection's pending status to
its leaf readers, but does not release them when an upstream async memo
settles to its previous value and the projection does not run again. This
left graph chat updates pending after the backend completed the reply.

The patch tells the projection family when its derive settles, including
transitive unchanged-value recovery. It also retains the family's pending
marker until the derive has actually settled, so a synchronous draft commit
cannot consume the marker before readers can recover. Development, observe,
and production runtimes receive the same change.

`src/lib/solidProjectionSettlement.test.ts` covers changed and unchanged
upstream values and overlapping async dependencies; the unchanged-value
case fails on the original runtime. Remove this patch when an upstream
release passes these regressions and graph send/completion browser QA.

## Solid Query fetching flags

`@tanstack/solid-query@6.0.0-rc.5` derives `isFetching` from
`fetchStatus === "fetching" || isPending(() => data())`. For an idle query
whose data never resolved (disabled, or not yet started), the pending probe
suspends forever, and so does every flag built on it (`isLoading`,
`isRefetching`, `isFetchingNextPage`, `isFetchingPreviousPage`). The sidebar
chat list stayed on "Loading chats…" because a disabled lane's infinite-list
sentinel read `isFetching`. The patch only probes once the query has settled
data. `src/lib/queryFetchingFlags.test.tsx` covers it. Remove the patch when
upstream ships the fix.

The same patch hardens the hook's query-cache listener. It compared each
event against `untrack(defaultedOptions).queryHash`; when the options memo is
pending (a key or `enabled` derived from an async value that is refetching),
that read throws `NotReadyError` inside query-core's synchronous `notify`, and
query-core records it as the failure of the fetch that emitted the event. In
the app, scrolling the sidebar's paged lanes left the agent directory and the
Ditto chats lane in error ("Couldn't load all agents", Retry). The listener now
checks the latest computed hash first and treats an unreadable committed hash
as no match. Verified in the simulator (repeated scroll-to-end and reload
cycles); a unit repro was not found, so this half has no dedicated test.

## Disabled queries with an empty cache (DITTO-1789)

Unpatched rc.5 gives a disabled query whose cache is empty a data node parked
on a promise that never settles. On the server it already commits the idle
value instead. On a cold load, while `PersistQueryClientProvider` restored the
cache from IndexedDB, such a node held the nearest `<Loading>` on its fallback
even though nothing read it. Reloading Connections > Connectors, Workflows or
Usage stayed on the Settings skeleton forever, because each panel creates the
active-graph alias lookup, which is disabled for the main graph. In-app
navigation and the simulator were unaffected.

The client now commits the idle value too. Status reads still report
`isPending`, so guarded reads (which the `require-guarded-query-data` lint
enforces) are unchanged, and enabling the query re-runs the compute and loads
it. On a preview reproduction, disabling the persister alone made the hang
disappear, and so did this change alone. `src/lib/queryRestoreDisabled.test.tsx`
fails without the patch. Remove it when upstream stops parking disabled queries
on the client.

## TanStack hotkeys on Solid 2

`@tanstack/hotkeys@0.18.0` verifies document/window listeners using
`event.currentTarget`. Solid 2 delegated handlers leave that property pointing
at their render container, so a shortcut can silently stop working after a
component handles the same key. The patch accepts the native propagation path
for document/window targets instead. It does not move listeners to capture or
bypass `stopPropagation`, so a picker can still own Escape before Settings.
`MobileSettingsSections.test.tsx` covers both targets and nested Escape ownership.
Remove this patch when upstream supports framework-overridden `currentTarget`.

## Locked-document scroll traversal (removed)

`@kobalte/utils@0.9.1` looped forever in `scrollIntoViewport` while document
scrolling was locked. Kobalte 2 (`@kobalte/utils@2.0.0-alpha.1`) no longer
ships `scrollIntoViewport` (menus use native `scrollIntoView`), so the patch
was dropped with the Solid 2 upgrade along with its unit test; the filter
component and responsive browser tests still cover keyboard opening inside a
locked, scrollable drawer.

## Delayed focus restoration

`@kobalte/core`'s dropdown callback (0.13.11, still present in 2.0.0-alpha.4) ignores a prevented close-autofocus
event. Its existing focus scope prevents that event when another focusable
control already owns focus, but the dropdown still focuses the old trigger.
Quickly closing Sort and opening the chat filter therefore dismisses the new
filter when the previous menu's exit animation completes.

The patch respects `event.defaultPrevented` before restoring focus, in both
published runtime variants (`dist/dropdown-menu/*.jsx` and `*.js`). It keeps normal Escape restoration and
the existing cleanup behavior. Real-primitive and shared-dropdown tests cover
consumer cancellation, normal restoration, and focus already owned by a new
menu or its trigger. The desktop scroll harness covers the immediate animated
handoff without inserting an artificial delay. Remove this patch when an
upstream upgrade includes the same behavior.

## Non-modal menu focus restoration and open autofocus

Kobalte 2 only activates its focus trap for modal menus, leaving non-modal
menus without close-autofocus callbacks or trigger restoration. In addition,
`MenuContentBase` runs `createSelectableList`'s deferred `tryAutoFocus`
unconditionally — ignoring `onOpenAutoFocus` preventDefault for both modal and
non-modal root menus, which steals focus from an active composer textarea and
collapses the mobile soft keyboard when tapping the composer attach menu.

The menu-base patch adds `createFocusRestore` for non-modal open menus and
gates `createSelectableList`'s `autoFocus` (and modal `createFocusTrap`
`onInitialFocus`) on `onOpenAutoFocus` in both published runtime variants,
without trapping Tab navigation or affecting submenus. The direct-primitive
tests (`src/lib/kobalte-dropdown-focus.test.tsx`) cover open-autofocus
cancellation for modal and non-modal menus, close-autofocus cancellation, and
ordinary Escape restoration.

## Modal menu focus stays on the highlighted item (DITTO-4327)

Two deferred steps race when a modal menu opens from the keyboard:
`tryAutoFocus` (a `setTimeout`) focuses the first item, and the focus trap's
initial focus (two animation frames) focuses the menu itself, because every
item still had `tabindex="-1"` when the trap looked for targets. When frames
are slow the trap runs last. The item still looks highlighted, but Enter and
Space reach the menu container and do nothing; in a one-item menu the arrow
keys can't recover either.

The menu-base patch cancels the trap's initial focus when an item inside the
menu already has focus. `Select` and `Combobox` always cancel it upstream.
`src/lib/kobalte-dropdown-focus.test.tsx` runs both orders. Remove this hunk
when upstream does the same for menus.

## A closing menu takes no more presses (DITTO-5413)

A menu item closes its menu from a 1 ms timer, and the menu stays on the page
until its exit animation ends. Until then the item still ran its action, so
double-clicking "Add to favorites" added the file and removed it again.

The menu-base patch ignores presses on an item that has already asked to close
the menu, and on any item of a menu that is no longer open. Items with
`closeOnSelect={false}` still take every press.
`src/components/ui/dropdown-menu.double-press.test.tsx` fails without it.
Remove this hunk when upstream ignores presses on a closing menu.

## lucide-solid on Solid 2

`lucide-solid@0.564.0` still targets Solid 1: its `Icon` imports `splitProps`
and `solid-js/web`, which Solid 2 removed. Apps resolve the `solid` export
condition, so only the JSX source (`dist/source/Icon.jsx`) is compiled into the
bundle; the patch swaps it to `omit` and `@solidjs/web`. Remove it when lucide
publishes a Solid 2 build.

## @solid-primitives/drag-drop on Solid 2

Kobalte 2 depends on `@solid-primitives/upload`, which pulls in
`@solid-primitives/drag-drop@0.1.0-next.0`. Its Solid 2 build still imports
`createComponent` from the removed `solid-js/web` entry (`dist/context.js`;
unchanged in `0.1.0-next.3`), which fails module loading. The patch points it
at `@solidjs/web`. Remove it once a drag-drop release imports from
`@solidjs/web`.

## Dismissable layers on Solid 2

In `@kobalte/core@2.0.0-alpha.4`, `onSettled` can run before the deferred
ref signal is visible, leaving an open dialog/menu out of the layer stack.
The patch registers the layer in a ref-tracking effect and captures that node
for cleanup in both runtime variants. Escape uses an owned document listener
rather than the keyboard primitive's window listener: consumer handlers can
stop propagation before a surrounding route's window listener sees the event.
Remove these hunks once upstream handles deferred refs and Escape ownership.

## Windows installer folder lookup

electron-builder 26.18.0 includes the NSIS per-user program folder fix from
[electron-builder #9769](https://github.com/electron-userland/electron-builder/commit/a356198ec7c54c7795659342bff36d9a5162cd93).
The previous app-builder-lib patch is no longer registered.

## Windows Artifact Signing

electron-builder 26.18.0 delegates TrustedSigning authentication to the
TrustedSigning module and no longer requires environment credentials during
initialize. The previous Azure CLI skip patch is no longer registered.
Verify a signed Windows build, including the publisher and timestamp on both
binaries, before the next production desktop release.
