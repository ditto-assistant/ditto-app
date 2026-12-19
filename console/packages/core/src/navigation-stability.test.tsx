import { QueryClient, QueryClientProvider } from "@tanstack/solid-query";
import { cleanup, render, screen, waitFor } from "@solidjs/testing-library";
import { createSignal, For, type JSX, onMount, Show, Suspense } from "solid-js";
import { afterEach, describe, expect, it, vi } from "vitest";
import { createQuery } from "./query";
import { shareQueryData } from "./query-client";
import { createRetainedQuery } from "./retained-query";

/**
 * The navigation-stability guarantees at unit level. `bun run test:navigation`
 * proves them in the browser; these pin each mechanism to the piece of code
 * that provides it.
 */

function deferred<T>() {
  let resolve!: (value: T) => void;
  const promise = new Promise<T>((res) => (resolve = res));
  return { promise, resolve };
}

function clientWith(options: { share: boolean }) {
  return new QueryClient({
    defaultOptions: {
      queries: {
        retry: false,
        staleTime: Infinity,
        ...(options.share ? { reconcile: shareQueryData } : {}),
      },
    },
  });
}

function wrap(client: QueryClient) {
  return (props: { children: JSX.Element }) => (
    <QueryClientProvider client={client}>{props.children}</QueryClientProvider>
  );
}

type Row = { id: string; name: string };

/** Renders a keyed-by-reference list and counts how many times rows mount. */
function RowsProbe(props: { mounts: { count: number } }) {
  const query = createQuery(() => ({
    queryKey: ["rows"],
    // A fresh object graph every call, as a JSON response is.
    queryFn: async (): Promise<Row[]> => [
      { id: "a", name: "Alpha" },
      { id: "b", name: "Beta" },
    ],
  }));
  return (
    <For each={query.data ?? []}>
      {(row) => {
        onMount(() => (props.mounts.count += 1));
        return <span data-testid="row">{row.name}</span>;
      }}
    </For>
  );
}

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

describe("navigation stability primitives", () => {
  it("keeps row identity across an identical refetch (shareQueryData)", async () => {
    const client = clientWith({ share: true });
    const mounts = { count: 0 };
    render(() => <RowsProbe mounts={mounts} />, { wrapper: wrap(client) });
    await waitFor(() => expect(screen.getAllByTestId("row")).toHaveLength(2));
    expect(mounts.count).toBe(2);
    await client.refetchQueries({ queryKey: ["rows"] });
    await Promise.resolve();
    expect(mounts.count).toBe(2);
  });

  it("control: without shareQueryData the same refetch remounts every row", async () => {
    const client = clientWith({ share: false });
    const mounts = { count: 0 };
    render(() => <RowsProbe mounts={mounts} />, { wrapper: wrap(client) });
    await waitFor(() => expect(screen.getAllByTestId("row")).toHaveLength(2));
    await client.refetchQueries({ queryKey: ["rows"] });
    await waitFor(() => expect(mounts.count).toBe(4));
  });

  it("shares unchanged subtrees and replaces only what changed", () => {
    const previous = [
      { id: "a", name: "Alpha" },
      { id: "b", name: "Beta" },
    ];
    const next = shareQueryData(previous, [
      { id: "a", name: "Alpha" },
      { id: "b", name: "Bravo" },
    ]) as Row[];
    expect(next).not.toBe(previous);
    expect(next[0]).toBe(previous[0]);
    expect(next[1]).not.toBe(previous[1]);
    expect(next[1]!.name).toBe("Bravo");
  });

  it("never suspends the surrounding boundary when the key moves to uncached data", async () => {
    const client = clientWith({ share: true });
    const second = deferred<string>();
    const [key, setKey] = createSignal("one");
    let fallbacks = 0;
    function Fallback() {
      fallbacks += 1;
      return <span data-testid="fallback" />;
    }
    function Probe() {
      const query = createQuery(() => ({
        queryKey: ["suspense", key()],
        queryFn: () => (key() === "one" ? Promise.resolve("first") : second.promise),
      }));
      return <span data-testid="value">{query.data ?? "loading"}</span>;
    }
    render(
      () => (
        <Suspense fallback={<Fallback />}>
          <Probe />
        </Suspense>
      ),
      { wrapper: wrap(client) },
    );
    await screen.findByText("first");
    const value = screen.getByTestId("value");
    setKey("two");
    await waitFor(() => expect(value.textContent).toBe("loading"));
    expect(screen.queryByTestId("fallback")).toBeNull();
    // The same node: the page was not swapped for the fallback and back.
    expect(screen.getByTestId("value")).toBe(value);
    second.resolve("second");
    await waitFor(() => expect(value.textContent).toBe("second"));
    expect(fallbacks).toBe(0);
  });

  it("renders cached data on the first pass instead of the loading fallback", async () => {
    const client = clientWith({ share: true });
    client.setQueryData(["warm"], ["cached"]);
    let loadingMounts = 0;
    function Loading() {
      loadingMounts += 1;
      return <span data-testid="loading" />;
    }
    function Probe() {
      const query = createQuery(() => ({
        queryKey: ["warm"],
        queryFn: async () => ["fetched"],
      }));
      const retained = createRetainedQuery({ query, scope: () => "account-a" });
      return (
        <Show when={retained.isReady()} fallback={<Loading />}>
          <span data-testid="content">{retained.data()?.join(",")}</span>
        </Show>
      );
    }
    render(() => <Probe />, { wrapper: wrap(client) });
    expect(screen.getByTestId("content").textContent).toBe("cached");
    expect(loadingMounts).toBe(0);
  });

  it("sees a cache write that lands in the same millisecond as the fetch", async () => {
    // dataUpdatedAt is a wall-clock stamp; tracking it alone missed this write.
    vi.spyOn(Date, "now").mockReturnValue(1_000);
    const client = clientWith({ share: true });
    function Probe() {
      const query = createQuery(() => ({ queryKey: ["same-ms"], queryFn: async () => "fetched" }));
      const retained = createRetainedQuery({ query, scope: () => "account-a" });
      return (
        <>
          <span data-testid="direct">{query.data ?? "none"}</span>
          <span data-testid="retained">{retained.data() ?? "none"}</span>
        </>
      );
    }
    render(() => <Probe />, { wrapper: wrap(client) });
    await waitFor(() => expect(screen.getByTestId("direct").textContent).toBe("fetched"));
    client.setQueryData(["same-ms"], "written");
    expect(client.getQueryState(["same-ms"])?.dataUpdatedAt).toBe(1_000);
    await waitFor(() => expect(screen.getByTestId("direct").textContent).toBe("written"));
    expect(screen.getByTestId("retained").textContent).toBe("written");
  });
});
