import { fireEvent, render, screen } from "@solidjs/testing-library"
import { flush } from "solid-js"
import { expect, it, vi } from "vitest"
import { DittoBackendError } from "@/types/errors"
import { UsernameAutocomplete } from "./UsernameAutocomplete"

const failedSearch = (code: string) => () => ({
  data: undefined,
  isSuccess: false,
  isRefetchError: false,
  isLoading: false,
  isPending: false,
  error: new DittoBackendError({ status: 429, code, message: "internal" }),
})

function open(code: string) {
  render(() => (
    <UsernameAutocomplete
      value="jordan"
      aria-label="Person"
      onInput={vi.fn()}
      onSelect={vi.fn()}
      useSuggestions={failedSearch(code)}
    />
  ))
  fireEvent.focus(screen.getByRole("textbox", { name: "Person" }))
  flush()
}

it("says when the daily search limit is reached", () => {
  open("people_search_daily_limit")
  expect(screen.getByRole("status")).toHaveTextContent(
    "You've reached today's limit for finding people."
  )
})

it("stays quiet about other errors", () => {
  open("rate_limited")
  expect(screen.queryByRole("status")).toBeNull()
})
