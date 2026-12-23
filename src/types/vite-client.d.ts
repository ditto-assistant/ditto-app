/// <reference types="vite/client" />

interface ImportMetaEnv {
  readonly VITE_DITTO_BACKEND_ALIAS?: string
  readonly VITE_PREVIEW_GENERATION?: string
  readonly VITE_DISABLE_CHAT_COMMANDS?: string
  readonly VITE_GOOGLE_REDIRECT_HOSTS?: string
  readonly VITE_STUDIO_INTERNAL_PREVIEW?: string
  readonly VITE_APP_VERSION?: string
}
