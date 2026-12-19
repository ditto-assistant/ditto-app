/// <reference lib="dom" />
import { cleanup, fireEvent, render, screen, waitFor } from "@solidjs/testing-library";
import { createSignal } from "solid-js";
import { ClaudeLaunchDefaults } from "./ClaudeLaunchDefaults";
import { QueryClient, QueryClientProvider } from "@tanstack/solid-query";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { InferenceEndpoint } from "@heyditto/api-client";
import { PromptStudio, promptTokenEstimate } from "./PromptStudio";

const mocks = vi.hoisted(() => ({
  baselines: vi.fn(),
  revisions: vi.fn(),
  endpoints: vi.fn(),
  update: vi.fn(),
}));

vi.mock("@heyditto/api-client", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@heyditto/api-client")>();
  return {
    ...actual,
    harnessPromptsAPI: { ...actual.harnessPromptsAPI, list: mocks.baselines },
    promptRevisionsAPI: { ...actual.promptRevisionsAPI, list: mocks.revisions },
    inferenceAPI: {
      ...actual.inferenceAPI,
      list: mocks.endpoints,
      update: mocks.update,
    },
  };
});

const BASELINE = {
  harness: "codex" as const,
  version: "0.154.0",
  source: "openai/codex",
  prompt: "You are Codex.",
  chars: 14,
};

function endpoint(providerOptions: Record<string, unknown> = {}): InferenceEndpoint {
  return { id: "e1", companyId: "", providerOptions } as unknown as InferenceEndpoint;
}

function mount(options: Record<string, unknown> = {}) {
  const client = new QueryClient({
    defaultOptions: { queries: { retry: false, gcTime: 0 } },
  });
  const ep = endpoint(options);
  // writePolicy refetches the endpoint before writing, so the list has to
  // contain it or the save refuses rather than writing a stale bag.
  mocks.endpoints.mockResolvedValue({ endpoints: [ep] });
  mocks.update.mockResolvedValue(ep);
  return render(() => (
    <QueryClientProvider client={client}>
      <PromptStudio endpoint={ep} canManage onSaved={() => {}} />
    </QueryClientProvider>
  ));
}

/** The providerOptions bag the last PATCH would have written. */
const lastWrite = () =>
  mocks.update.mock.calls.at(-1)?.[1]?.providerOptions as Record<string, unknown>;

/** The surface option the last PATCH asked for. */
const lastSurface = () =>
  (mocks.update.mock.calls.at(-1)?.[2] as { surface?: string } | undefined)?.surface;

afterEach(() => {
  cleanup();
  vi.clearAllMocks();
});

describe("prompt token comparison", () => {
  it.each([
    [{}, 5, "0"],
    [{ codex_system_prompt: "Hi" }, 0, "-5"],
    [{ codex_system_prompt: "a".repeat(28) }, 10, "+5"],
    [{ codex_system_prompt: "a".repeat(28), codex_prompt_mode: "append" }, 15, "+10"],
  ])("shows effective tokens in Diff vs stock (%j)", async (options, yours, delta) => {
    mocks.baselines.mockResolvedValue([BASELINE]);
    mocks.revisions.mockResolvedValue({ revisions: [], verified: true });
    mount(options);
    (await screen.findByRole("tab", { name: "Diff vs stock" })).click();
    const comparison = await screen.findByTestId("prompt-token-comparison");
    expect(comparison.textContent).toContain("Stock: 5 tokens");
    expect(comparison.textContent).toContain(
      `Your prompt: ${yours} tokens · Difference: ${delta} tokens`,
    );
    expect(comparison.textContent).toContain("Estimates at 2.8 UTF-8 bytes per token");
  });

  it("counts UTF-8 bytes instead of JavaScript code units", () => {
    expect(promptTokenEstimate("😀é漢字")).toBe(4);
  });
});

describe("the prompt history view", () => {
  // An audit view must never present a failed read as an absence of changes.
  // "No recorded changes" reads as proof the prompt was never touched, which is
  // the opposite of what a 500 tells you — and it is the reading a reader is
  // most likely to act on.
  it("says it could not read the history rather than claiming there is none", async () => {
    mocks.baselines.mockResolvedValue([BASELINE]);
    mocks.revisions.mockRejectedValue(new Error("upstream exploded"));
    mount();
    const historyTab = await screen.findByRole("tab", { name: /History/ });
    historyTab.click();
    await waitFor(() => {
      expect(screen.getByText(/Could not load the history/i)).toBeTruthy();
    });
    // Exact, because the error copy deliberately contains the phrase "no
    // recorded changes" while denying it — a loose match would pass on the
    // very sentence this test exists to distinguish.
    expect(screen.queryByText("No recorded changes")).toBeNull();
    expect(screen.getByText(/could not read them/i)).toBeTruthy();
  });

  it("shows the empty state only when the history really is empty", async () => {
    mocks.baselines.mockResolvedValue([BASELINE]);
    mocks.revisions.mockResolvedValue({
      harness: "codex",
      revisions: [],
      verified: true,
      current: { prompt: null, mode: "replace", baselineVersion: "0.154.0" },
    });
    mount();
    const historyTab = await screen.findByRole("tab", { name: /History/ });
    historyTab.click();
    await waitFor(() => {
      expect(screen.getByText("No recorded changes")).toBeTruthy();
    });
    expect(screen.queryByText(/Could not load the history/i)).toBeNull();
  });
});

describe("the prompt editor", () => {
  // The editor seeds from the vendored baseline, so rendering it before the
  // baselines arrive shows an empty box under copy promising the stock prompt —
  // and anything typed there wins over the baseline that lands later, so saving
  // would write the fragment as the endpoint's whole prompt.
  it("does not offer an editor before the stock prompt has loaded", async () => {
    let release: (value: unknown) => void = () => {};
    mocks.baselines.mockReturnValue(new Promise((resolve) => (release = resolve)));
    mocks.revisions.mockResolvedValue({
      harness: "codex",
      revisions: [],
      verified: true,
      current: { prompt: null, mode: "replace", baselineVersion: "0.154.0" },
    });
    mount();
    expect(screen.queryByRole("textbox")).toBeNull();
    release([BASELINE]);
    await waitFor(() => expect(screen.getByRole("textbox")).toBeTruthy());
  });

  it("refuses to edit, with a reason, when the stock prompts cannot load", async () => {
    mocks.baselines.mockRejectedValue(new Error("baselines unavailable"));
    mocks.revisions.mockResolvedValue({
      harness: "codex",
      revisions: [],
      verified: true,
      current: { prompt: null, mode: "replace", baselineVersion: "0.154.0" },
    });
    mount();
    await waitFor(() => {
      expect(screen.getByText(/Could not load the stock prompts/i)).toBeTruthy();
    });
    expect(screen.queryByRole("textbox")).toBeNull();
  });
});

describe("saving", () => {
  const ready = () => {
    mocks.baselines.mockResolvedValue([BASELINE]);
    mocks.revisions.mockResolvedValue({
      harness: "codex",
      revisions: [],
      verified: true,
      current: { prompt: null, mode: "replace", baselineVersion: "0.154.0" },
    });
  };

  // The clear this panel exists to offer: a baseline-tracking endpoint whose
  // box is emptied must be savable, and must store "" rather than a reset.
  it("can clear a baseline-tracking endpoint to an empty prompt", async () => {
    ready();
    mount();
    const box = (await screen.findByRole("textbox")) as HTMLTextAreaElement;
    expect(box.value).toBe(BASELINE.prompt);
    fireEvent.input(box, { target: { value: "" } });
    const save = screen.getByRole("button", { name: /Save prompt/i });
    expect(save.hasAttribute("disabled")).toBe(false);
    fireEvent.click(save);
    await waitFor(() => expect(mocks.update).toHaveBeenCalled());
    expect(lastWrite().codex_system_prompt).toBe("");
  });

  // Seeding the box with the stock prompt in append mode made saving append the
  // stock prompt to itself.
  it("starts append mode empty rather than with the stock prompt", async () => {
    ready();
    mount();
    await screen.findByRole("textbox");
    fireEvent.change(screen.getByRole("combobox", { name: "Mode" }), {
      target: { value: "append" },
    });
    await waitFor(() =>
      expect((screen.getByRole("textbox") as HTMLTextAreaElement).value).toBe(""),
    );
  });

  // ...including when the operator edits first and switches mode second, which
  // the first attempt at this fix missed.
  it("does not leave the stock prompt behind when mode changes after an edit", async () => {
    ready();
    mount();
    const box = (await screen.findByRole("textbox")) as HTMLTextAreaElement;
    fireEvent.input(box, { target: { value: BASELINE.prompt } });
    fireEvent.change(screen.getByRole("combobox", { name: "Mode" }), {
      target: { value: "append" },
    });
    await waitFor(() =>
      expect((screen.getByRole("textbox") as HTMLTextAreaElement).value).toBe(""),
    );
  });

  // The seeding itself, with no mode change to mask it: an endpoint whose
  // STORED mode is already append renders straight into the append editor, so
  // this fails if text() goes back to seeding the baseline unconditionally.
  it("seeds an already-append endpoint with nothing to append to", async () => {
    ready();
    mount({ codex_prompt_mode: "append" });
    const box = (await screen.findByRole("textbox")) as HTMLTextAreaElement;
    expect(box.value).toBe("");
  });

  // A person editing in the console must not be logged the way a script is.
  it("declares the console as the surface on the write that records the revision", async () => {
    ready();
    mount();
    const box = await screen.findByRole("textbox");
    fireEvent.input(box, { target: { value: "house rules" } });
    fireEvent.click(screen.getByRole("button", { name: /Save prompt/i }));
    await waitFor(() => expect(mocks.update).toHaveBeenCalled());
    expect(lastSurface()).toBe("console");
  });

  // The save reads its target harness at click time. Reading it again after the
  // refetch wrote the newly selected harness's key with the old harness's text.
  it("writes the harness that was selected when Save was clicked", async () => {
    ready();
    mount();
    const box = await screen.findByRole("textbox");
    fireEvent.input(box, { target: { value: "codex only" } });
    fireEvent.click(screen.getByRole("button", { name: /Save prompt/i }));
    // Switch tabs while the write is in flight.
    fireEvent.click(screen.getByRole("tab", { name: /Claude Code/i }));
    await waitFor(() => expect(mocks.update).toHaveBeenCalled());
    const written = lastWrite();
    expect(written.codex_system_prompt).toBe("codex only");
    expect(written.claude_system_prompt).toBeUndefined();
  });
});

describe("dirty state on a baseline-tracking endpoint", () => {
  const ready = () => {
    mocks.baselines.mockResolvedValue([BASELINE]);
    mocks.revisions.mockResolvedValue({
      harness: "codex",
      revisions: [],
      verified: true,
      current: { prompt: null, mode: "replace", baselineVersion: "0.154.0" },
    });
  };
  const saveButton = () => screen.getByRole("button", { name: /Save prompt/i });

  // Changing only the mode must not become a save. The endpoint has no prompt
  // of its own, so the gateway never applies the mode — and saving would write
  // an empty prompt and stop the endpoint tracking baseline updates.
  it("stays clean when only the mode changes", async () => {
    ready();
    mount();
    await screen.findByRole("textbox");
    expect(saveButton().hasAttribute("disabled")).toBe(true);
    fireEvent.change(screen.getByRole("combobox", { name: "Mode" }), {
      target: { value: "append" },
    });
    await waitFor(() =>
      expect((screen.getByRole("textbox") as HTMLTextAreaElement).value).toBe(""),
    );
    expect(saveButton().hasAttribute("disabled")).toBe(true);
  });

  // Round-tripping the mode must leave it exactly as it started, not holding an
  // empty replace prompt that would give the agent no system prompt at all.
  it("returns to the stock prompt when the mode round-trips", async () => {
    ready();
    mount();
    await screen.findByRole("textbox");
    fireEvent.change(screen.getByRole("combobox", { name: "Mode" }), {
      target: { value: "append" },
    });
    await waitFor(() =>
      expect((screen.getByRole("textbox") as HTMLTextAreaElement).value).toBe(""),
    );
    fireEvent.change(screen.getByRole("combobox", { name: "Mode" }), {
      target: { value: "replace" },
    });
    await waitFor(() =>
      expect((screen.getByRole("textbox") as HTMLTextAreaElement).value).toBe(BASELINE.prompt),
    );
    expect(saveButton().hasAttribute("disabled")).toBe(true);
  });

  // Typing a character and deleting it must not arm a save that would pin the
  // endpoint to a frozen copy of today's baseline.
  it("stays clean when an edit is typed and undone", async () => {
    ready();
    mount();
    const box = (await screen.findByRole("textbox")) as HTMLTextAreaElement;
    fireEvent.input(box, { target: { value: BASELINE.prompt + "x" } });
    expect(saveButton().hasAttribute("disabled")).toBe(false);
    fireEvent.input(box, { target: { value: BASELINE.prompt } });
    await waitFor(() => expect(saveButton().hasAttribute("disabled")).toBe(true));
  });
});

describe("speculative compaction override", () => {
  it("disables the override on the Codex tab (Codex idle-compaction is not wired yet)", async () => {
    mocks.baselines.mockResolvedValue([BASELINE]);
    mocks.revisions.mockResolvedValue({ revisions: [], verified: true });
    mount();
    const sel = (await screen.findByRole("combobox", {
      name: "Speculative compaction override",
    })) as HTMLSelectElement;
    expect(sel.disabled).toBe(true);
  });

  it("reverts the override select to the stored value when the save fails", async () => {
    mocks.baselines.mockResolvedValue([BASELINE]);
    mocks.revisions.mockResolvedValue({ revisions: [], verified: true });
    mount(); // no override stored → "inherit"
    fireEvent.click(screen.getByRole("tab", { name: "Claude Code" }));
    const sel = (await screen.findByRole("combobox", {
      name: "Speculative compaction override",
    })) as HTMLSelectElement;
    expect(sel.disabled).toBe(false);
    mocks.update.mockRejectedValueOnce(new Error("save failed"));
    fireEvent.change(sel, { target: { value: "off" } });
    // The failed PATCH must not leave the select showing an unsaved value.
    await waitFor(() => expect(sel.value).toBe("inherit"));
  });
});

describe("Claude Code launch defaults", () => {
  it("saves native Channels together and preserves freshly fetched prompt/provider settings", async () => {
    mocks.baselines.mockResolvedValue([BASELINE]);
    mocks.revisions.mockResolvedValue({ revisions: [], verified: true });
    mount({ claude_inference: "native", temperature: 0.1 });
    fireEvent.click(await screen.findByRole("tab", { name: "Claude Code" }));
    const fresh = endpoint({
      claude_inference: "native",
      temperature: 0.7,
      claude_system_prompt: "Concurrent prompt",
      ditto_failover: { enabled: true },
      private_upstream_routing: { enabled: true },
    });
    mocks.endpoints.mockResolvedValue({ endpoints: [fresh] });
    fireEvent.change(
      await screen.findByRole("combobox", { name: "Claude Code remote prompt delivery" }),
      { target: { value: "channels" } },
    );
    await waitFor(() =>
      expect(lastWrite()).toEqual({
        claude_inference: "native",
        claude_remote_transport: "channels",
        temperature: 0.7,
        claude_system_prompt: "Concurrent prompt",
      }),
    );
    expect(lastSurface()).toBe("console");
    expect(screen.getByText(/Claude still asks you to confirm/)).toBeTruthy();
  });

  it("switching back to Router saves the CLI bridge", async () => {
    mocks.baselines.mockResolvedValue([BASELINE]);
    mocks.revisions.mockResolvedValue({ revisions: [], verified: true });
    mount({ claude_inference: "native", claude_remote_transport: "channels" });
    fireEvent.click(await screen.findByRole("tab", { name: "Claude Code" }));
    fireEvent.change(await screen.findByRole("combobox", { name: "Claude Code inference" }), {
      target: { value: "router" },
    });
    await waitFor(() =>
      expect(lastWrite()).toMatchObject({
        claude_inference: "router",
        claude_remote_transport: "cli",
      }),
    );
  });
});

describe("Claude launch policy reconciliation", () => {
  it("normalizes a stored Router + Channels combination to the CLI bridge", async () => {
    mount({ claude_inference: "router", claude_remote_transport: "channels" });
    const select = await screen.findByRole("combobox", {
      name: "Claude Code remote prompt delivery",
    });
    expect((select as HTMLSelectElement).value).toBe("cli");
    expect(screen.queryByText(/Claude still asks you to confirm/)).toBeNull();
  });
  it("keeps a second selection while the first save's delayed refetch arrives", async () => {
    const [ep, setEp] = createSignal(endpoint());
    const client = new QueryClient({ defaultOptions: { queries: { retry: false, gcTime: 0 } } });
    mocks.endpoints.mockImplementation(async () => ({ endpoints: [ep()] }));
    mocks.update.mockResolvedValue(
      endpoint({ claude_inference: "native", claude_remote_transport: "cli" }),
    );
    render(() => (
      <QueryClientProvider client={client}>
        <ClaudeLaunchDefaults endpoint={ep()} canManage onSaved={() => {}} />
      </QueryClientProvider>
    ));
    const inference = screen.getByRole("combobox", { name: "Claude Code inference" });
    const transport = screen.getByRole("combobox", { name: "Claude Code remote prompt delivery" });
    fireEvent.change(inference, { target: { value: "native" } });
    await waitFor(() => expect(mocks.update).toHaveBeenCalledTimes(1));
    await waitFor(() => expect((transport as HTMLSelectElement).disabled).toBe(false));
    let finish!: (value: InferenceEndpoint) => void;
    mocks.update.mockImplementationOnce(
      () =>
        new Promise<InferenceEndpoint>((resolve) => {
          finish = resolve;
        }),
    );
    fireEvent.change(transport, { target: { value: "channels" } });
    await waitFor(() => expect(mocks.update).toHaveBeenCalledTimes(2));
    setEp(endpoint({ claude_inference: "native", claude_remote_transport: "cli" }));
    await waitFor(() => expect((transport as HTMLSelectElement).value).toBe("channels"));
    expect((transport as HTMLSelectElement).disabled).toBe(true);
    finish(endpoint({ claude_inference: "native", claude_remote_transport: "channels" }));
    await waitFor(() => expect((transport as HTMLSelectElement).disabled).toBe(false));
  });
});
