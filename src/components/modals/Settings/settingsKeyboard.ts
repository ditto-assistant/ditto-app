// Leave shortcuts such as Alt+Left (browser Back) to the browser or OS.
export function hasShortcutModifier(event: KeyboardEvent): boolean {
  return event.altKey || event.ctrlKey || event.metaKey
}
