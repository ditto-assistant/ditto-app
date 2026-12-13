import { cleanup, fireEvent, render, screen, waitFor } from "@solidjs/testing-library";
import { createSignal, Suspense } from "solid-js";
import { QueryClient, QueryClientProvider } from "@tanstack/solid-query";
import { afterEach, expect, it, vi } from "vitest";
import { GraphKeyThreadEditor } from "./GraphKeyThreadEditor";
const mocks = vi.hoisted(() => ({ threads: vi.fn() }));
vi.mock("@heyditto/api-client", async (original) => {
  const actual = await original<typeof import("@heyditto/api-client")>();
  return { ...actual, graphAPI: { ...actual.graphAPI, keyThreads: mocks.threads } };
});
afterEach(cleanup);
it("retains the editor through a real pending reset and clears drafts when the key changes", async () => {
  mocks.threads.mockResolvedValue([
    { threadId: "one", label: "one", canRead: true, canWrite: false },
  ]);
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  const [key, setKey] = createSignal(1);
  render(() => (
    <QueryClientProvider client={client}>
      <Suspense fallback={<div>Suspended</div>}>
        <GraphKeyThreadEditor appId="g" keyId={key()} />
      </Suspense>
    </QueryClientProvider>
  ));
  const field = (await screen.findByLabelText(/^Readable threads/)) as HTMLTextAreaElement;
  fireEvent.input(field, { target: { value: "draft" } });
  field.focus();
  let resolve!: (value: unknown[]) => void;
  mocks.threads.mockImplementationOnce(
    () =>
      new Promise((r) => {
        resolve = r;
      }),
  );
  const resetting = client.resetQueries();
  await waitFor(() => expect(mocks.threads).toHaveBeenCalledTimes(2));
  expect(screen.getByLabelText(/^Readable threads/)).toBe(field);
  expect(document.activeElement).toBe(field);
  expect(field.value).toBe("draft");
  resolve([]);
  await resetting;
  expect(field.value).toBe("draft");
  mocks.threads.mockResolvedValue([]);
  setKey(2);
  await waitFor(() =>
    expect((screen.getByLabelText(/^Readable threads/) as HTMLTextAreaElement).value).toBe(""),
  );
});
