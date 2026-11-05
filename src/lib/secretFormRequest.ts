import { createSignal } from "solid-js"

// UI intent only. Values and passphrases belong exclusively to SecretFormDialog.
export const [secretFormRequest, setSecretFormRequest] = createSignal<{
  userId: string
  provider?: "discord"
}>()
