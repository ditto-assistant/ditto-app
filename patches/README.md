# Kobalte menu fixes

## Locked-document scroll traversal

`@kobalte/utils@0.9.1` has a self-repeating ancestor lookup in
`scrollIntoViewport` while document scrolling is locked. `getScrollParent`
includes its starting element, so looking up the same scroll parent again
never advances. Keyboard-opening a menu inside the mobile chat directory can
freeze the browser before the menu opens.

The patch starts the next lookup at `targetElement.parentElement`, without
changing the shared helper's self-inclusive contract. Source, ESM and CommonJS
entries carry the same one-line correction. Bun applies the patch during
installation; no custom trigger keyboard handler is needed.

`src/lib/kobalte-scroll.test.ts` bounds traversal to fail rather than hang if
an upgrade drops the fix. The filter component and responsive browser tests
also cover keyboard opening inside a locked, scrollable drawer. Remove the
patch when upgrading to a release with the equivalent upstream correction.

## Delayed focus restoration

`@kobalte/core@0.13.11`'s dropdown callback ignores a prevented close-autofocus
event. Its existing focus scope prevents that event when another focusable
control already owns focus, but the dropdown still focuses the old trigger.
Quickly closing Sort and opening the chat filter therefore dismisses the new
filter when the previous menu's exit animation completes.

The patch respects `event.defaultPrevented` before restoring focus, in source
and both published runtime variants. It keeps normal Escape restoration and
the existing cleanup behavior. Real-primitive and shared-dropdown tests cover
consumer cancellation, normal restoration, and focus already owned by a new
menu or its trigger. The desktop scroll harness covers the immediate animated
handoff without inserting an artificial delay. Remove this patch when an
upstream upgrade includes the same behavior.
