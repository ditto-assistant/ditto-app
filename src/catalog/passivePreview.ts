/** Read-only list previews must never steal keyboard focus from the catalog. */
export function configurePassivePreview(): void {
  if (new URL(location.href).searchParams.get("passive") !== "1") return
  HTMLElement.prototype.focus = () => {}
}
