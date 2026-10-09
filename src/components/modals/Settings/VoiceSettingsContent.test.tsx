/// <reference lib="dom" />
import { fireEvent, render, screen } from "@solidjs/testing-library"
import { describe, expect, it, vi } from "vitest"
import VoiceSettingsContent from "./VoiceSettingsContent"

const mocks = vi.hoisted(() => ({
  setVoice: vi.fn(),
  setModel: vi.fn(),
  requestVoicePreview: vi.fn(),
  audio: vi.fn(),
}))

vi.mock("@/hooks/useVoices", () => ({
  useVoices: () => ({
    isSuccess: true,
    isLoading: false,
    isPending: false,
    isError: false,
    data: {
      voices: [
        {
          name: "en-US-Chirp3-HD-Charon",
          ssmlGender: "MALE",
          languageCodes: ["en-US"],
          naturalSampleRateHertz: 24000,
        },
        {
          name: "en-US-Chirp3-HD-Leda",
          ssmlGender: "FEMALE",
          languageCodes: ["en-US"],
          naturalSampleRateHertz: 24000,
        },
      ],
    },
    refetch: vi.fn(),
  }),
}))

vi.mock("@/hooks/useVoicePreference", () => ({
  useVoicePreference: () => ({
    voice: () => "en-US-Chirp3-HD-Charon",
    setVoice: mocks.setVoice,
  }),
}))

vi.mock("@/hooks/useRealtimeModelPreference", () => ({
  useRealtimeModelPreference: () => ({
    model: () => "smart",
    setModel: mocks.setModel,
    isPending: () => false,
  }),
}))

vi.mock("@/i18n", () => ({
  msg: (value: string) => value,
  useT: () => (value: string, values?: Record<string, string>) =>
    Object.entries(values ?? {}).reduce(
      (text, [key, replacement]) => text.replace(`{{${key}}}`, replacement),
      value
    ),
  T: (props: { children: unknown }) => props.children,
}))

vi.mock("@/api/voicePreview", () => ({
  requestVoicePreview: mocks.requestVoicePreview,
}))

describe("VoiceSettingsContent", () => {
  it("keeps the current voice visible and filters the grouped voice list", () => {
    render(() => <VoiceSettingsContent />)

    expect(screen.getByText(/Current voice: Charon/)).toBeInTheDocument()
    expect(screen.getByRole("button", { name: /^Leda/ })).toBeInTheDocument()

    fireEvent.input(screen.getByRole("searchbox", { name: "Search voices" }), {
      target: { value: "Leda" },
    })

    expect(screen.getByRole("button", { name: /^Leda/ })).toBeInTheDocument()
    expect(screen.queryByRole("button", { name: /^Charon/ })).toBeNull()
    expect(screen.getByText(/Current voice: Charon/)).toBeInTheDocument()
  })

  it("finds a voice by its full provider ID", () => {
    render(() => <VoiceSettingsContent />)
    fireEvent.input(screen.getByRole("searchbox", { name: "Search voices" }), {
      target: { value: "en-US-Chirp3-HD-Leda" },
    })
    expect(screen.getByRole("button", { name: /^Leda/ })).toBeInTheDocument()
    expect(screen.queryByRole("button", { name: /^Charon/ })).toBeNull()
  })

  it("shows a useful empty result when no voice matches", () => {
    render(() => <VoiceSettingsContent />)

    fireEvent.input(screen.getByRole("searchbox", { name: "Search voices" }), {
      target: { value: "not-a-voice" },
    })

    expect(screen.getByText("No matching voices")).toBeInTheDocument()
    expect(
      screen.getByText("Try another name or clear your search.")
    ).toBeInTheDocument()
  })

  it("aborts a pending preview when its voice is filtered out", async () => {
    let resolvePreview: ((result: { audioUrl: string }) => void) | undefined
    mocks.requestVoicePreview.mockImplementation(
      () =>
        new Promise((resolve) => {
          resolvePreview = resolve
        })
    )
    vi.stubGlobal("Audio", mocks.audio)
    const view = render(() => <VoiceSettingsContent />)

    fireEvent.click(screen.getByRole("button", { name: "Preview Leda voice" }))
    expect(mocks.requestVoicePreview).toHaveBeenCalledOnce()

    fireEvent.input(screen.getByRole("searchbox", { name: "Search voices" }), {
      target: { value: "Charon" },
    })
    resolvePreview?.({ audioUrl: "blob:preview" })
    await Promise.resolve()

    expect(mocks.audio).not.toHaveBeenCalled()
    view.unmount()
    vi.unstubAllGlobals()
    mocks.requestVoicePreview.mockReset()
  })
})
