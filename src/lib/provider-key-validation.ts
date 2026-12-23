const GOOGLE_AI_STUDIO_KEY_PATTERN = /^[A-Za-z0-9._-]{20,}$/

export function validateProviderAPIKeyDraft(
  providerID: string,
  key: string
): string | null {
  const trimmedKey = key.trim()
  if (!trimmedKey) return null
  if (/\s/.test(trimmedKey)) {
    return "API keys cannot contain spaces or line breaks."
  }
  if (
    providerID === "google-ai" &&
    !GOOGLE_AI_STUDIO_KEY_PATTERN.test(trimmedKey)
  ) {
    return "Paste a valid Google AI Studio API key."
  }
  return null
}
