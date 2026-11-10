/**
 * Hides the topmost elements under (and including) `root` that do not contain
 * one of `targets` from assistive technology until the returned release
 * function runs. With no targets, `root` itself is hidden.
 *
 * Kobalte 0.13 exported this as `ariaHideOutside`. Kobalte 2 hides outside its
 * dialogs and menus with `@solid-primitives/interaction` instead, so the app
 * calls the same module: its refcounts are shared with Kobalte, overlapping
 * isolations release in any order, and an `aria-hidden` the app did not write
 * is left alone.
 */
export { ariaHideOutside } from "@solid-primitives/interaction"
