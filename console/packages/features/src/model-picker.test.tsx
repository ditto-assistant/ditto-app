/// <reference lib="dom" />
import { cleanup, fireEvent, render, screen, waitFor } from "@solidjs/testing-library";
import { QueryClient, QueryClientProvider } from "@tanstack/solid-query";
import { createSignal } from "solid-js";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { type CatalogModel, normalizeCatalogModel } from "@heyditto/api-client";
import { Field } from "@heyditto/console-ui";
import { ModelPicker } from "./models/ModelPicker";
import { contextLabel, modelPriceLabel } from "./models/format";

const mocks = vi.hoisted(() => ({ list: vi.fn() }));

vi.mock("@heyditto/api-client", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@heyditto/api-client")>();
  return { ...actual, modelCatalogAPI: { list: mocks.list } };
});

const model = (id: string, name: string, created: number, extra: object = {}) =>
  normalizeCatalogModel({
    id,
    name,
    created,
    contextLength: 1_000_000,
    pricing: { prompt: "0.000003", completion: "0.000015" },
    ...extra,
  }) as CatalogModel;

const catalog: CatalogModel[] = [
  model("anthropic/claude-sonnet-5", "Anthropic: Claude Sonnet 5", 300, { recommended: true }),
  model("anthropic/claude-opus-5.5", "Anthropic: Claude Opus 5.5", 400),
  model("openai/gpt-6-luna", "OpenAI: GPT-6 Luna", 350, {
    pricing: { prompt: "0.0000001", completion: "0.0000005" },
  }),
  model("gm/fable-5.1", "Fable 5.1", 500),
];

function renderPicker(initial = "anthropic/claude-sonnet-5", inLabel = false) {
  const onChange = vi.fn();
  const [value, setValue] = createSignal(initial);
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  const picker = () => (
    <ModelPicker
      label="Default model"
      value={value()}
      onChange={(id) => {
        onChange(id);
        setValue(id);
      }}
    />
  );
  render(() => (
    <QueryClientProvider client={client}>
      {inLabel ? (
        <Field label="Default model" hint="Search by name">
          {picker()}
        </Field>
      ) : (
        picker()
      )}
    </QueryClientProvider>
  ));
  return { onChange, value };
}

const trigger = () => screen.getByRole("combobox", { name: "Default model" });
const optionIds = () =>
  screen.getAllByRole("option").map((o) => o.getAttribute("data-model-id") ?? "");

/** The popup is a [popover]; it is only exposed once shown, a microtask after the click. */
async function openPicker() {
  // One retry with backoff before a failed catalog settles.
  await waitFor(() => expect(trigger().getAttribute("aria-busy")).toBe("false"), {
    timeout: 4000,
  });
  fireEvent.click(trigger());
  return screen.findByRole("combobox", { name: "Search models for Default model" });
}

describe("ModelPicker", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mocks.list.mockResolvedValue(catalog);
  });
  afterEach(() => cleanup());

  it("shows the selected model by name, id and price rather than a bare id", async () => {
    renderPicker();
    await waitFor(() => expect(trigger().textContent).toContain("Claude Sonnet 5"));
    expect(trigger().textContent).toContain("anthropic/claude-sonnet-5");
    expect(trigger().textContent).toContain("$3 · $15");
    expect(trigger().textContent).not.toContain("Anthropic:");
  });

  it("marks an id the catalog does not list as custom, once the catalog has loaded", async () => {
    renderPicker("acme/private-model");
    await waitFor(() => expect(trigger().textContent).toContain("Custom id"));
    expect(trigger().textContent).toContain("acme/private-model");
  });

  it("groups by maker after the recommended picks, newest first", async () => {
    renderPicker();
    await openPicker();
    const groups = [...document.querySelectorAll(".model-picker-group")].map((g) => g.textContent);
    expect(groups).toEqual(["Recommended", "Anthropic", "OpenAI", "GM"]);
    expect(optionIds()).toEqual([
      "anthropic/claude-sonnet-5",
      "anthropic/claude-opus-5.5",
      "anthropic/claude-sonnet-5",
      "openai/gpt-6-luna",
      "gm/fable-5.1",
    ]);
  });

  it("chooses by typing and Enter, with the current value highlighted first", async () => {
    const { onChange } = renderPicker();
    const search = await openPicker();
    expect(document.activeElement).toBe(search);
    fireEvent.input(search, { target: { value: "opus 5.5" } });
    expect(optionIds()).toEqual(["anthropic/claude-opus-5.5"]);
    fireEvent.keyDown(search, { key: "Enter" });
    expect(onChange).toHaveBeenCalledWith("anthropic/claude-opus-5.5");
    expect(screen.queryByRole("listbox")).toBeNull();
    expect(document.activeElement).toBe(trigger());
  });

  it("moves with the arrow keys and matches on maker names", async () => {
    const { onChange } = renderPicker("openai/gpt-6-luna");
    const search = await openPicker();
    fireEvent.input(search, { target: { value: "anthropic" } });
    fireEvent.keyDown(search, { key: "ArrowDown" });
    fireEvent.keyDown(search, { key: "Enter" });
    expect(onChange).toHaveBeenCalledWith("anthropic/claude-sonnet-5");
  });

  it("offers a pasted id that is not in the catalog", async () => {
    const { onChange } = renderPicker();
    const search = await openPicker();
    fireEvent.input(search, { target: { value: "acme/brand-new-model" } });
    expect(optionIds()).toEqual(["acme/brand-new-model"]);
    expect(screen.getByText("Use this model id")).toBeTruthy();
    fireEvent.keyDown(search, { key: "Enter" });
    expect(onChange).toHaveBeenCalledWith("acme/brand-new-model");
  });

  it("does not offer text with spaces as an id", async () => {
    renderPicker();
    const search = await openPicker();
    fireEvent.input(search, { target: { value: "no such model" } });
    expect(screen.queryAllByRole("option")).toHaveLength(0);
    expect(screen.getByText(/No models match/)).toBeTruthy();
  });

  it("filters by maker chip", async () => {
    renderPicker();
    await openPicker();
    fireEvent.click(screen.getByRole("button", { name: "GM" }));
    expect(optionIds()).toEqual(["gm/fable-5.1"]);
    fireEvent.click(screen.getByRole("button", { name: "All" }));
    expect(optionIds()).toContain("openai/gpt-6-luna");
  });

  it("closes on Escape without choosing, and keeps the Escape from a surrounding dialog", async () => {
    const { onChange } = renderPicker();
    const search = await openPicker();
    const outer = vi.fn();
    document.addEventListener("keydown", outer);
    fireEvent.keyDown(search, { key: "Escape" });
    document.removeEventListener("keydown", outer);
    expect(outer).not.toHaveBeenCalled();
    expect(onChange).not.toHaveBeenCalled();
    expect(screen.queryByRole("listbox")).toBeNull();
  });

  /**
   * Field renders a <label>, and a label forwards clicks on its content to its
   * first labelable descendant — the trigger. Without handling that, clicking
   * an option inside a Field toggled the picker instead of choosing.
   */
  it("chooses by click when wrapped in a Field label", async () => {
    const { onChange } = renderPicker("anthropic/claude-sonnet-5", true);
    await openPicker();
    const option = screen
      .getAllByRole("option")
      .find((o) => o.getAttribute("data-model-id") === "openai/gpt-6-luna")!;
    fireEvent.click(option);
    expect(onChange).toHaveBeenCalledTimes(1);
    expect(onChange).toHaveBeenCalledWith("openai/gpt-6-luna");
    expect(screen.queryByRole("listbox")).toBeNull();
  });

  it("does not turn an early search into an id while the catalog is loading", async () => {
    mocks.list.mockReturnValue(new Promise(() => {}));
    const { onChange } = renderPicker("");
    fireEvent.click(trigger());
    const search = await screen.findByRole("combobox", {
      name: "Search models for Default model",
    });
    fireEvent.input(search, { target: { value: "claude" } });
    expect(screen.queryAllByRole("option")).toHaveLength(0);
    fireEvent.keyDown(search, { key: "Enter" });
    expect(onChange).not.toHaveBeenCalled();
    fireEvent.input(search, { target: { value: "anthropic/claude-sonnet-5" } });
    expect(optionIds()).toEqual(["anthropic/claude-sonnet-5"]);
  });

  it("stays usable as a free-text field when the catalog cannot load", async () => {
    mocks.list.mockRejectedValue(new Error("offline"));
    const { onChange } = renderPicker("");
    const search = await openPicker();
    await waitFor(() => expect(screen.getByText(/could not be loaded/)).toBeTruthy());
    fireEvent.input(search, { target: { value: "openai/gpt-6-luna" } });
    fireEvent.keyDown(search, { key: "Enter" });
    expect(onChange).toHaveBeenCalledWith("openai/gpt-6-luna");
  });
});

describe("model catalog formatting", () => {
  it("prices per million tokens and leaves unpriced rows blank", () => {
    expect(modelPriceLabel(catalog[0]!)).toBe("$3 · $15");
    expect(modelPriceLabel(catalog[2]!)).toBe("$0.1 · $0.5");
    // Three significant digits, as the review estimate prints rates: never "$0.04" for $0.045.
    expect(
      modelPriceLabel({ ...catalog[2]!, inputPerMillion: 0.045, outputPerMillion: 0.14 }),
    ).toBe("$0.045 · $0.14");
    expect(modelPriceLabel(normalizeCatalogModel({ id: "x/y" })!)).toBe("");
    expect(modelPriceLabel(normalizeCatalogModel({ id: "x/y", free: true })!)).toBe("Free");
  });

  it("abbreviates context windows", () => {
    expect(contextLabel(200_000)).toBe("200K");
    expect(contextLabel(1_048_576)).toBe("1M");
    expect(contextLabel(0)).toBe("");
  });

  it("files OpenRouter's ~ aliases under their maker", () => {
    expect(normalizeCatalogModel({ id: "~openai/gpt-luna-latest" })!.maker).toBe("openai");
  });
});
