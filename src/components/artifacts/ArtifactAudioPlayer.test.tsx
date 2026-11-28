import { createSignal } from "solid-js"
import {
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
} from "@solidjs/testing-library"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import { DittoHTTPError } from "@/types/errors"
import ArtifactAudioPlayer, {
  AUDIO_PLAYBACK_SPEEDS,
  formatAudioTime,
} from "./ArtifactAudioPlayer"

const mocks = vi.hoisted(() => ({
  mintStreamToken: vi.fn(),
  apiBaseURL: "https://api.example.test",
}))

vi.mock("@/api/agentArtifacts", () => ({
  mintAgentArtifactStreamToken: mocks.mintStreamToken,
}))

vi.mock("@/firebaseConfig", () => ({
  getAPIBaseURL: () => mocks.apiBaseURL,
}))

describe("formatAudioTime", () => {
  it("formats short clips and multi-hour lectures", () => {
    expect(formatAudioTime(0)).toBe("0:00")
    expect(formatAudioTime(65)).toBe("1:05")
    expect(formatAudioTime(3661)).toBe("1:01:01")
  })
})

describe("ArtifactAudioPlayer", () => {
  beforeEach(() => {
    mocks.mintStreamToken.mockReset()
  })

  afterEach(() => {
    cleanup()
    vi.restoreAllMocks()
  })

  it.each([
    ["lecture.mp3", "audio/mpeg"],
    ["seminar.m4a", "audio/mp4"],
    ["recording.wav", "audio/wav"],
    ["voice.ogg", "audio/ogg"],
  ])(
    "streams %s via short-lived proxied URL with seek, speed, duration, and no download for non-admin viewers",
    async (filename, contentType) => {
      mocks.mintStreamToken.mockResolvedValue({
        streamURL: "/api/v5/artifact-streams/short-lived-token-1",
        expiresAt: new Date(Date.now() + 300_000).toISOString(),
        ttlSeconds: 300,
        canDownload: false,
        contentType,
        sizeBytes: 159_383_552,
      })

      render(() => (
        <ArtifactAudioPlayer
          agentId="main"
          artifactId="art-audio-1"
          kg="app_course_owner"
          filename={filename}
          contentType={contentType}
          canDownload={false}
          onDownload={vi.fn()}
        />
      ))

      await waitFor(() => {
        const audio = document.querySelector("audio")
        expect(audio).toHaveAttribute(
          "src",
          "https://api.example.test/api/v5/artifact-streams/short-lived-token-1"
        )
      })

      expect(mocks.mintStreamToken).toHaveBeenCalledWith(
        "main",
        "art-audio-1",
        {
          kg: "app_course_owner",
          signal: expect.any(AbortSignal),
        }
      )

      const audio = document.querySelector("audio") as HTMLAudioElement
      expect(audio).toHaveAttribute("preload", "metadata")
      expect(audio).toHaveAttribute("controlslist", "nodownload noplaybackrate")
      expect(audio).not.toHaveAttribute("controls")

      // No download button and no raw "Open file" link for viewers.
      expect(screen.queryByRole("button", { name: /download/i })).toBeNull()
      expect(screen.queryByRole("button", { name: /open file/i })).toBeNull()
      expect(screen.queryByRole("link")).toBeNull()

      // Simulate loaded metadata with a 1h 32m 10s duration (152 MB lecture).
      Object.defineProperty(audio, "duration", {
        value: 5530,
        configurable: true,
      })
      fireEvent(audio, new Event("loadedmetadata"))

      await waitFor(() =>
        expect(screen.getByTestId("audio-duration")).toHaveTextContent(
          "1:32:10"
        )
      )

      // Scrub to 50% -> 2765s.
      const slider = screen.getByRole("slider", { name: /audio progress/i })
      fireEvent.input(slider, { target: { value: "50" } })
      fireEvent.change(slider, { target: { value: "50" } })
      await waitFor(() => expect(audio.currentTime).toBeCloseTo(2765, 1))

      // Playback speed selector updates audio.playbackRate.
      for (const speed of AUDIO_PLAYBACK_SPEEDS) {
        const btn = screen.getByRole("button", { name: `${speed}x` })
        await fireEvent.click(btn)
        expect(audio.playbackRate).toBe(speed)
        expect(btn).toHaveAttribute("aria-pressed", "true")
      }
    }
  )

  it("shows the Download button only when both client and server authorize owner/admin download", async () => {
    const onDownload = vi.fn()
    mocks.mintStreamToken.mockResolvedValue({
      streamURL: "https://api.example.test/api/v5/artifact-streams/owner-tok",
      expiresAt: new Date(Date.now() + 300_000).toISOString(),
      ttlSeconds: 300,
      canDownload: true,
      contentType: "audio/mpeg",
      sizeBytes: 1024,
    })

    render(() => (
      <ArtifactAudioPlayer
        agentId="main"
        artifactId="art-audio-2"
        filename="owner-recording.mp3"
        canDownload={true}
        onDownload={onDownload}
      />
    ))

    const downloadButton = await screen.findByRole("button", {
      name: /download/i,
    })
    await fireEvent.click(downloadButton)
    expect(onDownload).toHaveBeenCalledTimes(1)
  })

  it("blocks playback and shows an access-denied alert when stream-token returns 403", async () => {
    mocks.mintStreamToken.mockRejectedValue(
      new DittoHTTPError(403, "HTTP 403: forbidden")
    )

    render(() => (
      <ArtifactAudioPlayer
        agentId="main"
        artifactId="art-audio-denied"
        kg="app_course_owner"
        filename="private.mp3"
        canDownload={false}
      />
    ))

    const alert = await screen.findByRole("alert")
    expect(alert).toHaveTextContent(/no longer have access/i)
    expect(document.querySelector("audio")?.getAttribute("src")).toBeNull()
  })

  it("halts playback on mid-stream revocation when error-triggered token refresh returns 403", async () => {
    mocks.mintStreamToken
      .mockResolvedValueOnce({
        streamURL: "/api/v5/artifact-streams/initial-tok",
        expiresAt: new Date(Date.now() + 300_000).toISOString(),
        ttlSeconds: 300,
        canDownload: false,
        contentType: "audio/mpeg",
        sizeBytes: 10_000,
      })
      .mockRejectedValueOnce(new DittoHTTPError(403, "HTTP 403: revoked"))

    render(() => (
      <ArtifactAudioPlayer
        agentId="main"
        artifactId="art-audio-revoked"
        kg="app_course_owner"
        filename="lesson.mp3"
        canDownload={false}
      />
    ))

    await waitFor(() =>
      expect(document.querySelector("audio")).toHaveAttribute(
        "src",
        "https://api.example.test/api/v5/artifact-streams/initial-tok"
      )
    )

    const audio = document.querySelector("audio") as HTMLAudioElement
    fireEvent(audio, new Event("error"))

    const alert = await screen.findByRole("alert")
    expect(alert).toHaveTextContent(/no longer have access/i)
    expect(audio.getAttribute("src")).toBeNull()
  })

  it("fetches a fresh stream token when clicking Play to retry after a failed media error", async () => {
    mocks.mintStreamToken
      .mockResolvedValueOnce({
        streamURL: "/api/v5/artifact-streams/tok-1",
        expiresAt: new Date(Date.now() + 300_000).toISOString(),
        ttlSeconds: 300,
        canDownload: false,
        contentType: "audio/mpeg",
        sizeBytes: 10_000,
      })
      .mockResolvedValueOnce({
        streamURL: "/api/v5/artifact-streams/tok-2",
        expiresAt: new Date(Date.now() + 300_000).toISOString(),
        ttlSeconds: 300,
        canDownload: false,
        contentType: "audio/mpeg",
        sizeBytes: 10_000,
      })
      .mockResolvedValueOnce({
        streamURL: "/api/v5/artifact-streams/tok-3",
        expiresAt: new Date(Date.now() + 300_000).toISOString(),
        ttlSeconds: 300,
        canDownload: false,
        contentType: "audio/mpeg",
        sizeBytes: 10_000,
      })

    render(() => (
      <ArtifactAudioPlayer
        agentId="main"
        artifactId="art-audio-retry"
        kg="app_course_owner"
        filename="lesson.mp3"
      />
    ))

    await waitFor(() =>
      expect(document.querySelector("audio")).toHaveAttribute(
        "src",
        "https://api.example.test/api/v5/artifact-streams/tok-1"
      )
    )

    const audio = document.querySelector("audio") as HTMLAudioElement
    // First media error triggers silent refresh -> tok-2.
    fireEvent(audio, new Event("error"))
    await waitFor(() =>
      expect(audio).toHaveAttribute(
        "src",
        "https://api.example.test/api/v5/artifact-streams/tok-2"
      )
    )

    // Second media error surfaces the retry message and leaves audio.error set.
    Object.defineProperty(audio, "error", {
      value: { code: 2 },
      configurable: true,
    })
    fireEvent(audio, new Event("error"))
    await screen.findByText(/could not be played inline/i)

    // Clicking Play must mint a fresh stream token (tok-3) instead of calling play() on the failed resource.
    const playSpy = vi.spyOn(audio, "play").mockResolvedValue(undefined)
    await fireEvent.click(screen.getByRole("button", { name: /play audio/i }))

    await waitFor(() =>
      expect(audio).toHaveAttribute(
        "src",
        "https://api.example.test/api/v5/artifact-streams/tok-3"
      )
    )
    expect(mocks.mintStreamToken).toHaveBeenCalledTimes(3)
    expect(playSpy).not.toHaveBeenCalled()
  })

  it("defers minting a token while kgReady is false and mints once the active graph resolves", async () => {
    mocks.mintStreamToken.mockResolvedValue({
      streamURL: "/api/v5/artifact-streams/resolved-space-tok",
      expiresAt: new Date(Date.now() + 300_000).toISOString(),
      ttlSeconds: 300,
      canDownload: false,
      contentType: "audio/mpeg",
      sizeBytes: 10_000,
    })

    const [kg, setKg] = createSignal<string | undefined>(undefined)

    render(() => (
      <ArtifactAudioPlayer
        agentId="main"
        artifactId="art-audio-pending-kg"
        kg={kg()}
        kgReady={kg() !== undefined}
        filename="lesson.mp3"
      />
    ))

    expect(mocks.mintStreamToken).not.toHaveBeenCalled()
    expect(screen.getByText(/preparing audio stream/i)).toBeVisible()

    setKg("app_course_owner")

    await waitFor(() =>
      expect(mocks.mintStreamToken).toHaveBeenCalledExactlyOnceWith(
        "main",
        "art-audio-pending-kg",
        {
          kg: "app_course_owner",
          signal: expect.any(AbortSignal),
        }
      )
    )
    await waitFor(() =>
      expect(document.querySelector("audio")).toHaveAttribute(
        "src",
        "https://api.example.test/api/v5/artifact-streams/resolved-space-tok"
      )
    )
  })
})
