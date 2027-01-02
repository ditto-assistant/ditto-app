import { createStore, flush } from "solid-js"
/// <reference lib="dom" />
import { fireEvent, render, screen, waitFor } from "@solidjs/testing-library"
import { beforeEach, describe, expect, it, vi } from "vitest"
import VoiceSettingsContent from "./VoiceSettingsContent"

const mocks = vi.hoisted(() => ({
  setVoice: vi.fn(),
  requestVoicePreview: vi.fn(),
  audio: vi.fn(),
  supported: true,
  refetch: vi.fn(),
}))

let reconciledVoices:
  | (() => {
      voices: Array<{
        name: string
        ssmlGender: string
        languageCodes: string[]
        naturalSampleRateHertz: number
      }>
    })
  | undefined

vi.mock("@/hooks/useVoices", () => ({
  useVoices: () => ({
    isSuccess: true,
    isLoading: false,
    isPending: false,
    isError: false,
    get data() {
      return (
        reconciledVoices?.() ?? {
          voices: mocks.supported
            ? [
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
              ]
            : [],
        }
      )
    },
    refetch: mocks.refetch,
  }),
}))

vi.mock("@/hooks/useAuth", () => ({
  useAuth: () => ({ user: () => ({ uid: "user-1" }) }),
}))

vi.mock("@/hooks/useVoicePreference", () => ({
  useVoicePreference: () => ({
    voice: () => "en-US-Chirp3-HD-Charon",
    setVoice: mocks.setVoice,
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

beforeEach(() => {
  vi.unstubAllGlobals()
  mocks.supported = true
  mocks.requestVoicePreview.mockReset()
  mocks.audio.mockReset()
  reconciledVoices = undefined
})

describe("VoiceSettingsContent", () => {
  it("keeps the current voice visible and filters the grouped voice list", () => {
    render(() => <VoiceSettingsContent />)

    expect(screen.getByText(/Current voice: Charon/)).toBeInTheDocument()
    expect(screen.getByRole("button", { name: /^Leda/ })).toBeInTheDocument()

    fireEvent.input(screen.getByRole("searchbox", { name: "Search voices" }), {
      target: { value: "Leda" },
    })
    flush()

    expect(screen.getByRole("button", { name: /^Leda/ })).toBeInTheDocument()
    expect(screen.queryByRole("button", { name: /^Charon/ })).toBeNull()
    expect(screen.getByText(/Current voice: Charon/)).toBeInTheDocument()
  })

  it("reconciles a refreshed voice list without replacing the query proxy", () => {
    const [data, setData] = createStore({
      voices: [
        {
          name: "en-US-Chirp3-HD-Charon",
          ssmlGender: "MALE",
          languageCodes: ["en-US"],
          naturalSampleRateHertz: 24000,
        },
      ],
    })
    reconciledVoices = () => data
    render(() => <VoiceSettingsContent />)
    expect(screen.getByRole("button", { name: /^Charon/ })).toBeInTheDocument()

    setData((draft) => {
      draft.voices[0]!.name = "en-US-Chirp3-HD-Leda"
      draft.voices[0]!.ssmlGender = "FEMALE"
    })
    flush()
    expect(screen.getByRole("button", { name: /^Leda/ })).toBeInTheDocument()
    expect(screen.queryByRole("button", { name: /^Charon/ })).toBeNull()
  })

  it("finds a voice by its full provider ID", () => {
    render(() => <VoiceSettingsContent />)
    fireEvent.input(screen.getByRole("searchbox", { name: "Search voices" }), {
      target: { value: "en-US-Chirp3-HD-Leda" },
    })
    flush()
    expect(screen.getByRole("button", { name: /^Leda/ })).toBeInTheDocument()
    expect(screen.queryByRole("button", { name: /^Charon/ })).toBeNull()
  })

  it("keeps the reload action for an empty supported voice list after searching", () => {
    mocks.supported = false
    render(() => <VoiceSettingsContent />)
    fireEvent.input(screen.getByRole("searchbox", { name: "Search voices" }), {
      target: { value: "anything" },
    })
    flush()
    expect(
      screen.getByText("No supported voices are available")
    ).toBeInTheDocument()
    fireEvent.click(screen.getByRole("button", { name: "Reload voices" }))
    flush()
    expect(mocks.refetch).toHaveBeenCalledOnce()
    expect(screen.queryByText("No matching voices")).toBeNull()
  })

  it("shows a useful empty result when no voice matches", () => {
    render(() => <VoiceSettingsContent />)

    fireEvent.input(screen.getByRole("searchbox", { name: "Search voices" }), {
      target: { value: "not-a-voice" },
    })
    flush()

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
    flush()
    expect(mocks.requestVoicePreview).toHaveBeenCalledOnce()

    fireEvent.input(screen.getByRole("searchbox", { name: "Search voices" }), {
      target: { value: "Charon" },
    })
    flush()
    resolvePreview?.({ audioUrl: "blob:preview" })
    await Promise.resolve()

    expect(mocks.audio).not.toHaveBeenCalled()
    view.unmount()
    vi.unstubAllGlobals()
    mocks.requestVoicePreview.mockReset()
  })

  it.each([
    ["no search", ""],
    ["a matching search", "leda"],
  ])(
    "keeps a playing preview through an empty voice refresh with %s",
    async (_, search) => {
      const [data, setData] = createStore({
        voices: [
          {
            name: "en-US-Chirp3-HD-Leda",
            ssmlGender: "FEMALE",
            languageCodes: ["en-US"],
            naturalSampleRateHertz: 24000,
          },
        ],
      })
      reconciledVoices = () => data
      mocks.requestVoicePreview.mockResolvedValue({
        audioUrl: "https://example.test/preview",
      })
      const pause = vi.fn()
      mocks.audio.mockImplementation(function () {
        return {
          addEventListener: vi.fn(),
          pause,
          play: vi.fn().mockResolvedValue(undefined),
          src: "https://example.test/preview",
        }
      })
      vi.stubGlobal("Audio", mocks.audio)
      const view = render(() => <VoiceSettingsContent />)

      fireEvent.click(
        screen.getByRole("button", { name: "Preview Leda voice" })
      )
      await waitFor(() => expect(mocks.audio).toHaveBeenCalledOnce())
      flush()

      fireEvent.input(
        screen.getByRole("searchbox", { name: "Search voices" }),
        {
          target: { value: search },
        }
      )
      flush()
      expect(pause).not.toHaveBeenCalled()

      setData((draft) => {
        draft.voices = []
      })
      flush()
      expect(
        screen.queryByRole("button", { name: /Leda voice/ })
      ).not.toBeInTheDocument()
      expect(pause).not.toHaveBeenCalled()

      view.unmount()
      expect(pause).toHaveBeenCalledOnce()
    }
  )
})

it("matches a male gender search without including female voices", () => {
  mocks.supported = true
  render(() => <VoiceSettingsContent />)
  fireEvent.input(screen.getByRole("searchbox", { name: "Search voices" }), {
    target: { value: "male" },
  })
  flush()
  expect(screen.getByRole("button", { name: /^Charon/ })).toBeInTheDocument()
  expect(screen.queryByRole("button", { name: /^Leda/ })).toBeNull()
})

it("matches partial gender searches without matching the other gender", () => {
  mocks.supported = true
  render(() => <VoiceSettingsContent />)
  const search = screen.getByRole("searchbox", { name: "Search voices" })

  fireEvent.input(search, { target: { value: "fem" } })
  flush()
  expect(screen.getByRole("button", { name: /^Leda/ })).toBeInTheDocument()
  expect(screen.queryByRole("button", { name: /^Charon/ })).toBeNull()

  fireEvent.input(search, { target: { value: "mal" } })
  flush()
  expect(screen.getByRole("button", { name: /^Charon/ })).toBeInTheDocument()
  expect(screen.queryByRole("button", { name: /^Leda/ })).toBeNull()
})
