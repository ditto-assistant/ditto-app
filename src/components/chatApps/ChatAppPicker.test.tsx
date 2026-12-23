import { fireEvent, render, screen } from "@solidjs/testing-library"
import { createSignal } from "solid-js"
import { describe, expect, it } from "vitest"
import type { ChatAppChoice } from "@/api/mcpChatApps"
import { ChatAppPicker } from "./ChatAppPicker"

const choices: ChatAppChoice[] = [
  {
    connection_id: "tg",
    account_binding:
      "aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa",
    platform: "telegram",
    platform_name: "Telegram",
    label: "@alice",
    available: true,
  },
  {
    connection_id: "slack",
    account_binding:
      "aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa",
    platform: "slack",
    platform_name: "Slack",
    label: "Acme",
    available: true,
  },
  {
    connection_id: "gone",
    platform: "telegram",
    platform_name: "Telegram",
    label: "@old",
    available: false,
    unavailable_reason: "disconnected",
  },
]

function setup() {
  const [selected, setSelected] = createSignal<string[]>([])
  render(() => (
    <ChatAppPicker
      idPrefix="t"
      choices={choices}
      selected={selected()}
      onChange={setSelected}
    />
  ))
  return selected
}

describe("ChatAppPicker", () => {
  it("starts with nothing ticked and disables an unavailable app", () => {
    setup()
    for (const box of screen.getAllByRole("checkbox"))
      expect(box).not.toBeChecked()
    expect(screen.getByRole("checkbox", { name: /@old/ })).toBeDisabled()
    expect(screen.getByText(/Disconnected/)).toBeInTheDocument()
  })

  it("Select all ticks exactly the apps available now", async () => {
    const selected = setup()
    await fireEvent.click(screen.getByRole("checkbox", { name: "Select all" }))
    expect(selected()).toEqual(["tg", "slack"])
    await fireEvent.click(
      screen.getByRole("checkbox", { name: /Slack · Acme/ })
    )
    expect(selected()).toEqual(["tg"])
    expect(
      screen.getByRole("checkbox", { name: "Select all" })
    ).not.toBeChecked()
  })
})
