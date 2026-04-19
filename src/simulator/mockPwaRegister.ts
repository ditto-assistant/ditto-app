/** Mock for virtual:pwa-register — no-op in simulator mode */
export function registerSW(_options?: any) {
  return (_reloadPage?: boolean) => {}
}
