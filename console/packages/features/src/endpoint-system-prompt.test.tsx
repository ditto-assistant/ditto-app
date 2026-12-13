/// <reference lib="dom" />
import { cleanup, fireEvent, render, screen, waitFor } from "@solidjs/testing-library";
import { QueryClient, QueryClientProvider } from "@tanstack/solid-query";
import { createSignal } from "solid-js";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { InferenceEndpoint } from "@heyditto/api-client";
import { EndpointSystemPrompt } from "./endpoints/EndpointSystemPrompt";
import {
  clearEndpointDrafts,
  memoryPendingDraftStore,
  pendingDraftKey,
  readPendingDraft,
  setPendingDraftStoreForTests,
} from "./endpoints/pendingDrafts";

const mocks = vi.hoisted(() => ({ update: vi.fn() }));
vi.mock("@heyditto/api-client", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@heyditto/api-client")>();
  return { ...actual, inferenceAPI: { ...actual.inferenceAPI, update: mocks.update } };
});

const endpoint = {
  id: "endpoint-1",
  systemPrompt: "You review Go.",
} as unknown as InferenceEndpoint;

const key = pendingDraftKey("alice", "endpoint-1", "systemPrompt");

function renderPrompt(over: Partial<InferenceEndpoint> = {}, viewerId = "alice") {
  const client = new QueryClient({
    defaultOptions: { queries: { retry: false }, mutations: { retry: false } },
  });
  return render(() => (
    <QueryClientProvider client={client}>
      <EndpointSystemPrompt
        endpoint={{ ...endpoint, ...over }}
        canManage
        viewerId={viewerId}
        onSaved={() => {}}
      />
    </QueryClientProvider>
  ));
}

const box = () => screen.getByRole("textbox") as HTMLTextAreaElement;

/**
 * The system prompt is the one field on the endpoint too large for the URL
 * and too long to retype, so its unsaved text outlives a reload, a closed tab
 * or a trip to another section.
 */
describe("EndpointSystemPrompt pending draft", () => {
  let store: ReturnType<typeof memoryPendingDraftStore>;
  beforeEach(() => {
    vi.clearAllMocks();
    store = memoryPendingDraftStore();
    setPendingDraftStoreForTests(store);
    mocks.update.mockImplementation(async (_id: string, input: object) => ({
      ...endpoint,
      ...input,
    }));
  });
  afterEach(() => {
    cleanup();
    setPendingDraftStoreForTests(null);
  });

  it("restores unsaved text after an unmount, and says so", async () => {
    const first = renderPrompt();
    fireEvent.input(box(), { target: { value: "You review Go and Rust." } });
    // Unmounting inside the typing pause still writes the last keystrokes.
    first.unmount();
    expect(store.rows.get(key)?.value).toBe("You review Go and Rust.");
    expect(store.rows.get(key)?.base).toBe("You review Go.");

    renderPrompt();
    await waitFor(() => expect(box().value).toBe("You review Go and Rust."));
    expect(screen.getByTestId("system-prompt-restored").textContent).toMatch(
      /Restored your unsaved changes/,
    );
    expect(screen.getByTestId("system-prompt-restored").textContent).not.toMatch(/changed since/);
  });

  it("warns when the saved prompt changed underneath the draft", async () => {
    store.rows.set(key, {
      key,
      value: "draft text",
      base: "an older saved prompt",
      updatedAt: "2026-10-02T10:00:00Z",
    });
    renderPrompt();
    await waitFor(() => expect(box().value).toBe("draft text"));
    expect(screen.getByTestId("system-prompt-restored").textContent).toMatch(
      /The saved prompt has changed since/,
    );
  });

  it("clears the stored draft on save and on discard", async () => {
    store.rows.set(key, { key, value: "draft text", base: endpoint.systemPrompt, updatedAt: "" });
    renderPrompt();
    await waitFor(() => expect(box().value).toBe("draft text"));
    fireEvent.click(screen.getByRole("button", { name: "Save system prompt" }));
    await waitFor(() => expect(mocks.update).toHaveBeenCalledOnce());
    await waitFor(() => expect(store.rows.has(key)).toBe(false));
    cleanup();

    store.rows.set(key, { key, value: "draft text", base: endpoint.systemPrompt, updatedAt: "" });
    renderPrompt();
    await waitFor(() => expect(box().value).toBe("draft text"));
    fireEvent.click(screen.getByRole("button", { name: "Discard changes" }));
    expect(box().value).toBe(endpoint.systemPrompt);
    await waitFor(() => expect(store.rows.has(key)).toBe(false));
  });

  it("keeps drafts apart by viewer and endpoint", async () => {
    store.rows.set(key, { key, value: "alice's draft", base: "", updatedAt: "" });
    renderPrompt({}, "bob");
    await new Promise((resolve) => setTimeout(resolve, 20));
    expect(box().value).toBe(endpoint.systemPrompt);
    cleanup();
    renderPrompt({ id: "endpoint-2" } as Partial<InferenceEndpoint>);
    await new Promise((resolve) => setTimeout(resolve, 20));
    expect(box().value).toBe(endpoint.systemPrompt);
  });

  /** Typing goes on while Save is in flight; what was typed after it is not lost. */
  it("keeps text typed while a save is in flight", async () => {
    let finish!: () => void;
    mocks.update.mockImplementation(
      (_id: string, input: object) =>
        new Promise((resolve) => (finish = () => resolve({ ...endpoint, ...input }))),
    );
    renderPrompt();
    fireEvent.input(box(), { target: { value: "first version" } });
    fireEvent.click(screen.getByRole("button", { name: "Save system prompt" }));
    await waitFor(() => expect(mocks.update).toHaveBeenCalledOnce());
    fireEvent.input(box(), { target: { value: "first version, then more" } });
    finish();
    await waitFor(() => expect(store.rows.get(key)?.value).toBe("first version, then more"));
    expect(store.rows.get(key)?.base).toBe("first version");
  });

  /** The viewer can resolve after the page; text typed before then is the newest. */
  it("does not restore over text typed before the viewer was known", async () => {
    store.rows.set(key, { key, value: "older stored draft", base: "", updatedAt: "" });
    const [viewer, setViewer] = createSignal<string | undefined>(undefined);
    const client = new QueryClient();
    render(() => (
      <QueryClientProvider client={client}>
        <EndpointSystemPrompt
          endpoint={endpoint}
          canManage
          viewerId={viewer()}
          onSaved={() => {}}
        />
      </QueryClientProvider>
    ));
    fireEvent.input(box(), { target: { value: "typed before sign-in resolved" } });
    setViewer("alice");
    await new Promise((resolve) => setTimeout(resolve, 20));
    expect(box().value).toBe("typed before sign-in resolved");
  });

  /** The editor's exact text is the draft; save trims, so saving it is a no-op that clears it. */
  it("keeps a draft that only adds outer whitespace, and clears it on a no-op save", async () => {
    store.rows.set(key, { key, value: `${endpoint.systemPrompt}\n`, base: "", updatedAt: "" });
    renderPrompt();
    await waitFor(() => expect(box().value).toBe(`${endpoint.systemPrompt}\n`));
    expect(store.rows.has(key)).toBe(true);
    fireEvent.click(screen.getByRole("button", { name: "Save system prompt" }));
    await waitFor(() => expect(store.rows.has(key)).toBe(false));
    expect(mocks.update).not.toHaveBeenCalled();
    // …and the editor shows the saved prompt, not a draft that no longer exists.
    expect(box().value).toBe(endpoint.systemPrompt);
    expect(screen.getByText("Saved")).toBeTruthy();
  });

  it("writes the pending text as soon as the page is hidden", async () => {
    renderPrompt();
    fireEvent.input(box(), { target: { value: "typed, then backgrounded" } });
    expect(store.rows.has(key)).toBe(false);
    Object.defineProperty(document, "visibilityState", { configurable: true, value: "hidden" });
    document.dispatchEvent(new Event("visibilitychange"));
    Object.defineProperty(document, "visibilityState", { configurable: true, value: "visible" });
    expect(store.rows.get(key)?.value).toBe("typed, then backgrounded");
  });

  it("clears every draft of a deleted endpoint", async () => {
    store.rows.set(key, { key, value: "draft", base: "", updatedAt: "" });
    const other = pendingDraftKey("alice", "endpoint-2", "systemPrompt");
    store.rows.set(other, { key: other, value: "keep", base: "", updatedAt: "" });
    await clearEndpointDrafts("alice", "endpoint-1");
    expect(store.rows.has(key)).toBe(false);
    expect(store.rows.has(other)).toBe(true);
  });

  it("does not replace text typed before the stored draft was read", async () => {
    let release!: () => void;
    const gate = new Promise<void>((resolve) => (release = resolve));
    store.rows.set(key, { key, value: "stale stored", base: "", updatedAt: "" });
    const get = store.get;
    store.get = async (k) => {
      await gate;
      return get(k);
    };
    renderPrompt();
    fireEvent.input(box(), { target: { value: "typed first" } });
    release();
    await new Promise((resolve) => setTimeout(resolve, 20));
    expect(box().value).toBe("typed first");
  });
});

describe("pending draft storage", () => {
  afterEach(() => {
    vi.unstubAllGlobals();
    setPendingDraftStoreForTests(null);
  });

  /** A failed open must not stick for the session: storage can come back. */
  it("retries an IndexedDB open that threw", async () => {
    setPendingDraftStoreForTests(null);
    const open = vi.fn(() => {
      throw new Error("blocked");
    });
    vi.stubGlobal("indexedDB", { open });
    expect(await readPendingDraft("k")).toBeNull();
    expect(await readPendingDraft("k")).toBeNull();
    expect(open).toHaveBeenCalledTimes(2);
  });
});
