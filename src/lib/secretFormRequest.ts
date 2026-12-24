import { createSignal } from "solid-js"
import type { SettingsAppRequest } from "@/lib/settingsAppRequest"

// UI intent only. Values and passphrases belong exclusively to SecretFormDialog.
export const [secretFormRequest, setSecretFormRequest] = createSignal<{
  userId: string
  provider?: "discord"
  /** Where to send the person when the form closes (they came from there). */
  returnTo?: SettingsAppRequest
}>()
