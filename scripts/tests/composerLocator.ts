import type { Locator } from "playwright"

/**
 * Reads the current text/markdown value from either a standard `<textarea>` /
 * `<input>` (e.g. `#home-chat-input`) or the TipTap rich-text composer
 * (`div[contenteditable="true"][data-testid="chat-composer-textarea"]`), which
 * exposes a bridged `.value` property on its root element.
 */
export async function readComposerValue(locator: Locator): Promise<string> {
  return locator.evaluate((el) => {
    const withValue = el as HTMLElement & { value?: unknown }
    if (typeof withValue.value !== "string") {
      throw new Error("Composer element does not expose a string value")
    }
    return withValue.value
  })
}
