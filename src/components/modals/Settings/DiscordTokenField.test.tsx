import { cleanup, fireEvent, render, screen } from "@solidjs/testing-library"
import { flush } from "solid-js"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import { parseDittoErrorResponse } from "@/lib/fetchDittoAPI"
import { DiscordTokenField } from "./DiscordTokenField"

const put = vi.hoisted(() => vi.fn())
vi.mock("@/hooks/useSecrets", () => ({
  usePutSecret: () => ({ mutate: put, isPending: false }),
}))

const TOKEN =
  "MTIzNDU2Nzg5MDEyMzQ1Njc4.GabcDE.abcdefghijklmnopqrstuvwxyz0123456789AB"

beforeEach(() => vi.clearAllMocks())
afterEach(cleanup)

const fill = (token: string, pass = "pass") => {
  fireEvent.input(screen.getByLabelText(/Bot token/), {
    target: { value: token },
  })
  const p = screen.queryByLabelText("Secrets passphrase")
  if (p) fireEvent.input(p, { target: { value: pass } })
  flush()
  fireEvent.submit(screen.getByTestId("discord-token-field"))
  flush()
}

describe("DiscordTokenField", () => {
  it("is a masked field that is never autofilled", () => {
    render(() => <DiscordTokenField name="DISCORD_BOT" onSaved={vi.fn()} />)
    const input = screen.getByLabelText("Bot token")
    expect(input).toHaveAttribute("type", "password")
    expect(input).toHaveAttribute("autocomplete", "off")
  })

  it("refuses something that is not a bot token before any request", () => {
    render(() => <DiscordTokenField name="DISCORD_BOT" onSaved={vi.fn()} />)
    fill("123456789012345678")
    expect(put).not.toHaveBeenCalled()
    expect(screen.getByRole("alert")).toHaveTextContent(
      /doesn't look like a bot token/
    )
  })

  it("uses the passphrase from setting up Secrets here, without asking again", async () => {
    put.mockResolvedValue({})
    const onSaved = vi.fn()
    render(() => (
      <DiscordTokenField
        name="DISCORD_BOT"
        passphrase="fresh"
        onSaved={onSaved}
      />
    ))
    expect(screen.queryByLabelText("Secrets passphrase")).toBeNull()
    fill(TOKEN)
    await vi.waitFor(() => expect(onSaved).toHaveBeenCalled())
    expect(put).toHaveBeenCalledWith(
      expect.objectContaining({ passphrase: "fresh", provider: "discord" })
    )
  })

  it("shows the server's fix without the token when Discord refuses it", async () => {
    const body = JSON.stringify({
      message: "Discord didn't accept that bot token.",
      code: "discord_token_rejected",
    })
    put.mockRejectedValue(
      parseDittoErrorResponse(
        new Response(body, {
          status: 422,
          headers: { "content-type": "application/json" },
        }),
        body
      )
    )
    render(() => <DiscordTokenField name="DISCORD_BOT" onSaved={vi.fn()} />)
    fill(TOKEN)
    const alert = await screen.findByRole("alert")
    // Copy comes from the code, never the message text.
    expect(alert).toHaveTextContent(/rejected this bot token/)
    expect(alert.textContent).not.toContain(TOKEN)
    expect(screen.getByLabelText("Secrets passphrase")).toHaveValue("")
  })
})
