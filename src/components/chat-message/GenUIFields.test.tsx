import { flush } from "solid-js"
import { fireEvent, render, waitFor } from "@solidjs/testing-library"
import { afterEach, describe, expect, it, vi } from "vitest"
import { clearAllGenUIDrafts } from "@/lib/genUIDrafts"
import { onGenUIResponse } from "@/lib/genUIEvents"
import { GenUICard } from "./GenUICard"
import {
  GenUICardSchema,
  type GenUICardValue,
  type GenUIInput,
  resolveGenUIControl,
} from "./genUIProtocol"

vi.mock("./useActionHost", () => ({
  useActionHost: () => ({
    openSettingsTab: vi.fn(),
    connectGitHub: vi.fn(),
    approveTask: vi.fn(),
    cancelTask: vi.fn(),
    openFile: vi.fn(),
  }),
}))

const stops: Array<() => void> = []
afterEach(() => {
  while (stops.length) stops.pop()?.()
  clearAllGenUIDrafts()
})

/** Collects what a submitted card actually sends back. */
const listen = (): string[] => {
  const seen: string[] = []
  stops.push(
    onGenUIResponse(async (request) => {
      seen.push(request.response)
      return { status: "started" }
    })
  )
  return seen
}

const input = (
  overrides: Partial<GenUIInput> & { id: string }
): GenUIInput => ({
  label: overrides.id,
  kind: "text",
  placeholder: "",
  help: "",
  required: false,
  value: "",
  options: [],
  group: "",
  allowOther: false,
  ...overrides,
})

const options = (...labels: string[]) =>
  labels.map((label) => ({
    value: label.toLowerCase().replace(/[^a-z]+/g, "-"),
    label,
    description: "",
  }))

const cardWith = (
  inputs: GenUIInput[],
  uiId = "ui_fields"
): GenUICardValue => ({
  kind: "gen_ui",
  version: "1",
  uiId,
  placement: "inline",
  presentation: "choice",
  state: "approval",
  eyebrow: "",
  title: "Tell me about it",
  summary: "",
  sections: [{ type: "text", title: "", body: "Context", items: [] }],
  actions: [
    {
      id: "send",
      label: "Send",
      kind: "respond",
      response: "Here you go.",
      style: "primary",
    },
  ],
  inputs,
})

describe("resolveGenUIControl", () => {
  // The model has one spelling for "pick one of these"; how many there are
  // decides which control can actually show them.
  it("shows a short answer set open and filters a long one", () => {
    const short = { kind: "select" as const, options: options("A", "B", "C") }
    expect(resolveGenUIControl(short)).toBe("radio")

    const medium = {
      kind: "select" as const,
      options: options("A", "B", "C", "D", "E", "F", "G"),
    }
    expect(resolveGenUIControl(medium)).toBe("select")

    const long = {
      kind: "select" as const,
      options: options("A", "B", "C", "D", "E", "F", "G", "H", "I", "J"),
    }
    expect(resolveGenUIControl(long)).toBe("combobox")
  })

  // A control with nothing to choose from is a dead end, so it degrades to
  // something the user can still answer in.
  it("falls back to text when an option control arrived with no options", () => {
    for (const kind of [
      "select",
      "radio",
      "combobox",
      "multiselect",
    ] as const) {
      expect(resolveGenUIControl({ kind, options: [] })).toBe("text")
    }
  })

  it("leaves the typed kinds alone", () => {
    for (const kind of [
      "text",
      "textarea",
      "number",
      "date",
      "boolean",
    ] as const) {
      expect(resolveGenUIControl({ kind, options: [] })).toBe(kind)
    }
  })
})

describe("GenUI field controls", () => {
  it("answers with the option's label, not its machine value", async () => {
    const seen = listen()
    const view = render(() => (
      <GenUICard
        value={cardWith([
          input({
            id: "property_type",
            label: "Property type",
            kind: "radio",
            options: options("Single family", "Townhouse", "Condo"),
          }),
        ])}
      />
    ))

    fireEvent.click(view.getByRole("radio", { name: /Townhouse/ }))
    flush()
    fireEvent.click(view.getByRole("button", { name: /^Send$/ }))
    flush()

    await waitFor(() => expect(seen).toHaveLength(1))
    expect(seen[0]).toContain("Property type: Townhouse")
  })

  it("sends every checked answer from a multi-select", async () => {
    const seen = listen()
    const view = render(() => (
      <GenUICard
        value={cardWith([
          input({
            id: "must_have",
            label: "Must have",
            kind: "multiselect",
            options: options("Garage", "Yard", "Office"),
          }),
        ])}
      />
    ))

    fireEvent.click(view.getByRole("checkbox", { name: /Garage/ }))
    flush()
    fireEvent.click(view.getByRole("checkbox", { name: /Office/ }))
    flush()
    fireEvent.click(view.getByRole("button", { name: /^Send$/ }))
    flush()

    await waitFor(() => expect(seen).toHaveLength(1))
    expect(seen[0]).toContain("Must have: Garage, Office")
  })

  it("reads a yes/no question back as Yes or No", async () => {
    const seen = listen()
    const view = render(() => (
      <GenUICard
        value={cardWith([
          input({ id: "pets", label: "Have pets", kind: "boolean" }),
        ])}
      />
    ))

    fireEvent.click(view.getByRole("radio", { name: "Yes" }))
    flush()
    fireEvent.click(view.getByRole("button", { name: /^Send$/ }))
    flush()

    await waitFor(() => expect(seen).toHaveLength(1))
    expect(seen[0]).toContain("Have pets: Yes")
  })

  it("filters a long list and takes the highlighted match", async () => {
    const seen = listen()
    const view = render(() => (
      <GenUICard
        value={cardWith([
          input({
            id: "neighborhood",
            label: "Neighborhood",
            kind: "combobox",
            options: options(
              "Old Town",
              "Harmony",
              "Timnath",
              "Wellington",
              "Laporte",
              "Loveland",
              "Windsor",
              "Fossil Creek",
              "Rigden Farm"
            ),
          }),
        ])}
      />
    ))

    const box = view.getByRole("combobox", { name: /Neighborhood/ })
    fireEvent.input(box, { target: { value: "well" } })
    flush()
    // Only the match survives the filter, so it is what Enter takes.
    expect(view.getAllByRole("option")).toHaveLength(1)
    fireEvent.keyDown(box, { key: "Enter" })
    flush()
    fireEvent.click(view.getByRole("button", { name: /^Send$/ }))
    flush()

    await waitFor(() => expect(seen).toHaveLength(1))
    expect(seen[0]).toContain("Neighborhood: Wellington")
  })

  it("keeps an answer the list does not contain when the card allows it", async () => {
    const seen = listen()
    const view = render(() => (
      <GenUICard
        value={cardWith([
          input({
            id: "neighborhood",
            label: "Neighborhood",
            kind: "combobox",
            allowOther: true,
            options: options(
              "Old Town",
              "Harmony",
              "Timnath",
              "Wellington",
              "Laporte",
              "Loveland",
              "Windsor",
              "Fossil Creek",
              "Rigden Farm"
            ),
          }),
        ])}
      />
    ))

    const box = view.getByRole("combobox", { name: /Neighborhood/ })
    fireEvent.input(box, { target: { value: "Bellvue" } })
    flush()
    fireEvent.blur(box)
    flush()
    fireEvent.click(view.getByRole("button", { name: /^Send$/ }))
    flush()

    await waitFor(() => expect(seen).toHaveLength(1))
    expect(seen[0]).toContain("Neighborhood: Bellvue")
  })

  // "Other" is the escape hatch that lets the rest of the card stay
  // structured; an empty one would send a question mark instead of an answer.
  it("asks what Other means before it will send it", async () => {
    const seen = listen()
    const view = render(() => (
      <GenUICard
        value={cardWith([
          input({
            id: "style",
            label: "Style",
            kind: "radio",
            allowOther: true,
            options: options("Ranch", "Two story"),
          }),
        ])}
      />
    ))

    fireEvent.click(view.getByRole("radio", { name: /Other/ }))
    flush()
    fireEvent.click(view.getByRole("button", { name: /^Send$/ }))
    flush()
    expect(await view.findByText("Type your other answer.")).toBeInTheDocument()
    expect(seen).toHaveLength(0)

    fireEvent.input(view.getByLabelText(/Style — other/), {
      target: { value: "Split level" },
    })
    flush()
    fireEvent.click(view.getByRole("button", { name: /^Send$/ }))
    flush()

    await waitFor(() => expect(seen).toHaveLength(1))
    expect(seen[0]).toContain("Style: Split level")
  })

  it.each([
    ["radio", "Other"],
    ["checkbox", "Something else"],
  ])(
    "shows one %s for Other when the model lists its own, and it takes typing",
    async (role, name) => {
      const seen = listen()
      const view = render(() => (
        <GenUICard
          value={GenUICardSchema.parse(
            cardWith([
              input({
                id: "work",
                label: "Work",
                kind: role === "radio" ? "select" : "multiselect",
                allowOther: true,
                options: options("Research", "Writing", "Other"),
              }),
            ])
          )}
        />
      ))

      expect(view.getAllByRole(role)).toHaveLength(3)
      fireEvent.click(view.getByRole(role, { name }))
      flush()
      fireEvent.input(view.getByLabelText(/Work — other/), {
        target: { value: "Bookkeeping" },
      })
      flush()
      fireEvent.click(view.getByRole("button", { name: /^Send$/ }))
      flush()

      await waitFor(() => expect(seen).toHaveLength(1))
      expect(seen[0]).toContain("Work: Bookkeeping")
    }
  )

  describe("typing right after choosing Other", () => {
    const style = (kind: GenUIInput["kind"], ...labels: string[]) => (
      <GenUICard
        value={cardWith([
          input({
            id: "style",
            label: "Style",
            kind,
            allowOther: true,
            options: options(...labels),
          }),
        ])}
      />
    )
    afterEach(() => vi.unstubAllGlobals())

    it.each([
      ["radio", "radio", "Other"],
      ["multiselect", "checkbox", "Something else"],
    ] as const)("puts the cursor in the box of a %s", (kind, role, name) => {
      const view = render(() => style(kind, "Ranch", "Two story"))
      const other = view.getByRole(role, { name })
      fireEvent.click(other, { detail: 1 })
      expect(view.getByLabelText(/Style — other/)).toHaveFocus()
    })

    it("does it for a menu too, but not while arrow keys move through it", () => {
      const view = render(() =>
        style("select", "One", "Two", "Three", "Four", "Five", "Six")
      )
      const menu = view.getByRole("combobox")
      menu.focus()
      fireEvent.keyDown(menu, { key: "ArrowDown" })
      fireEvent.change(menu, { target: { value: "__other__" } })
      expect(menu).toHaveFocus()

      fireEvent.change(menu, { target: { value: "one" } })
      fireEvent.pointerDown(menu)
      fireEvent.change(menu, { target: { value: "__other__" } })
      expect(view.getByLabelText(/Style — other/)).toHaveFocus()
    })

    it("does not open the keyboard on a touch screen", () => {
      vi.stubGlobal("matchMedia", (query: string) => ({
        matches: query === "(pointer: coarse)",
        addEventListener: () => {},
        removeEventListener: () => {},
      }))
      const view = render(() => style("radio", "Ranch", "Two story"))
      fireEvent.click(view.getByRole("radio", { name: "Other" }), { detail: 1 })
      expect(view.getByLabelText(/Style — other/)).not.toHaveFocus()
    })
  })

  it("holds a number to the bounds the card gave it", async () => {
    const seen = listen()
    const view = render(() => (
      <GenUICard
        value={cardWith([
          input({
            id: "beds",
            label: "Bedrooms",
            kind: "number",
            min: 1,
            max: 6,
          }),
        ])}
      />
    ))

    fireEvent.input(view.getByLabelText(/Bedrooms/), { target: { value: "9" } })
    flush()
    fireEvent.click(view.getByRole("button", { name: /^Send$/ }))
    flush()

    expect(await view.findByText("Enter 6 or less.")).toBeInTheDocument()
    expect(seen).toHaveLength(0)
  })

  // Six questions in a flat column is the shape this whole vocabulary exists
  // to replace; a group is what makes a long card readable.
  it("nests related questions inside one labelled group", () => {
    const view = render(() => (
      <GenUICard
        value={cardWith([
          input({ id: "price", label: "Max price", group: "Budget" }),
          input({ id: "down", label: "Down payment", group: "Budget" }),
          input({ id: "notes", label: "Anything else", kind: "textarea" }),
        ])}
      />
    ))

    const group = view.getByRole("group", { name: "Budget" })
    expect(group).toContainElement(view.getByLabelText(/Max price/))
    expect(group).toContainElement(view.getByLabelText(/Down payment/))
    expect(group).not.toContainElement(view.getByLabelText(/Anything else/))
  })

  it("names a yes or no question by its label", () => {
    const view = render(() => (
      <GenUICard
        value={cardWith([
          input({ id: "pets", label: "Have pets", kind: "boolean" }),
        ])}
      />
    ))
    expect(
      view.getByRole("radiogroup", { name: "Have pets" })
    ).toBeInTheDocument()
  })

  it("keeps a structured answer through a close and reopen", () => {
    listen()
    const card = cardWith(
      [
        input({
          id: "must_have",
          label: "Must have",
          kind: "multiselect",
          options: options("Garage", "Yard", "Office"),
        }),
      ],
      "ui_fields_draft"
    )
    const first = render(() => <GenUICard value={card} />)
    fireEvent.click(first.getByRole("checkbox", { name: /Yard/ }))
    flush()
    first.unmount()

    const second = render(() => <GenUICard value={card} />)
    expect(second.getByRole("checkbox", { name: /Yard/ })).toHaveAttribute(
      "aria-checked",
      "true"
    )
  })
})
