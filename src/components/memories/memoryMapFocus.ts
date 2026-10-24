/** Restore focus after the selected subject panel has left the DOM. */
export function restoreMemoryMapFocus(
  mode: "list" | "map",
  row: HTMLButtonElement | undefined,
  listControl: HTMLButtonElement | undefined,
  mapControl: HTMLButtonElement | undefined
): void {
  const target =
    mode === "list" && row?.isConnected
      ? row
      : mode === "map"
        ? mapControl
        : listControl
  if (target?.isConnected) target.focus({ preventScroll: true })
}
