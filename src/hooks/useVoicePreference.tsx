import { Accessor, createSignal } from "solid-js"

const VOICE_STORAGE_KEY = "ditto:voice"
const DEFAULT_VOICE = "en-US-Chirp3-HD-Charon"

function getStoredVoice(): string {
  return localStorage.getItem(VOICE_STORAGE_KEY) || DEFAULT_VOICE
}

const [selectedVoice, setSelectedVoiceSignal] = createSignal(getStoredVoice())

function setVoice(voice: string) {
  localStorage.setItem(VOICE_STORAGE_KEY, voice)
  setSelectedVoiceSignal(voice)
}

export function useVoicePreference(): {
  voice: Accessor<string>
  setVoice: (voice: string) => void
} {
  return { voice: selectedVoice, setVoice }
}
