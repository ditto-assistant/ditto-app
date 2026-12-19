import { QueryClient, QueryClientProvider } from "@tanstack/solid-query";
import { createQuery } from "./query";
import { render, screen, waitFor } from "@solidjs/testing-library";
import { createSignal, type JSX, Suspense } from "solid-js";
import { describe, expect, it } from "vitest";
import {
  createRetainedQuery,
  isAuthoritativeQueryError,
  type RetainedQuery,
} from "./retained-query";

function deferred<T>() {
  let resolve!: (value: T) => void;
  let reject!: (reason: unknown) => void;
  const promise = new Promise<T>((res, rej) => {
    resolve = res;
    reject = rej;
  });
  return { promise, resolve, reject };
}

describe("createRetainedQuery", () => {
  it("retains settled data through a real reset, accepts authoritative empty, and masks new scope", async () => {
    const first = deferred<string[]>();
    const refetch = deferred<string[]>();
    const reset = deferred<string[]>();
    const nextAccount = deferred<string[]>();
    const requests = [first, refetch, reset, nextAccount];
    let request = 0;
    const client = new QueryClient({
      defaultOptions: { queries: { retry: false } },
    });
    const [scope, setScope] = createSignal("account-a");
    let retained!: RetainedQuery<string[]>;

    function Probe() {
      const query = createQuery(() => ({
        queryKey: ["retained-test", scope()],
        queryFn: () => requests[request++]!.promise,
      }));
      retained = createRetainedQuery({ query, scope });
      return (
        <div>
          <span data-testid="value">{retained.data()?.join(",") ?? "masked"}</span>
          <span data-testid="ready">{String(retained.isReady())}</span>
          <span data-testid="success">{String(retained.isSuccess())}</span>
        </div>
      );
    }

    const Wrapper = (props: { children: JSX.Element }) => (
      <QueryClientProvider client={client}>{props.children}</QueryClientProvider>
    );
    render(
      () => (
        <Suspense fallback={<span data-testid="suspended">suspended</span>}>
          <Probe />
        </Suspense>
      ),
      { wrapper: Wrapper },
    );

    expect(screen.getByTestId("value").textContent).toBe("masked");
    first.resolve(["one"]);
    await screen.findByText("one");
    expect(screen.getByTestId("ready").textContent).toBe("true");

    const refetching = retained.refetch() as Promise<unknown>;
    await waitFor(() => expect(request).toBe(2));
    expect(screen.getByTestId("value").textContent).toBe("one");
    expect(screen.getByTestId("ready").textContent).toBe("true");
    expect(screen.queryByTestId("suspended")).toBeNull();
    refetch.resolve(["updated"]);
    await refetching;
    await screen.findByText("updated");

    const resetting = client.resetQueries({ queryKey: ["retained-test", "account-a"] });
    await waitFor(() => expect(screen.getByTestId("success").textContent).toBe("false"));
    expect(screen.getByTestId("value").textContent).toBe("updated");
    expect(screen.getByTestId("ready").textContent).toBe("true");
    expect(screen.queryByTestId("suspended")).toBeNull();

    reset.resolve([]);
    await resetting;
    await waitFor(() => expect(screen.getByTestId("value").textContent).toBe(""));
    expect(retained.data()).toEqual([]);

    setScope("account-b");
    expect(retained.data()).toBeUndefined();
    expect(retained.isReady()).toBe(false);
    nextAccount.resolve(["two"]);
    await screen.findByText("two");
  });

  it("classifies access revocation while leaving transient failures retainable", () => {
    expect(isAuthoritativeQueryError({ status: 401 })).toBe(true);
    expect(isAuthoritativeQueryError({ status: 403 })).toBe(true);
    expect(isAuthoritativeQueryError({ status: 404 })).toBe(true);
    expect(isAuthoritativeQueryError({ status: 503 })).toBe(false);
    expect(isAuthoritativeQueryError(new Error("offline"))).toBe(false);
  });

  it("exposes an initial scoped query error without retaining another scope's data", async () => {
    const failure = deferred<string[]>();
    const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    let retained!: RetainedQuery<string[]>;

    function Probe() {
      const query = createQuery(() => ({
        queryKey: ["retained-error"],
        queryFn: () => failure.promise,
      }));
      retained = createRetainedQuery({ query, scope: () => "account-a" });
      return <span>{retained.error() instanceof Error ? "failed" : "waiting"}</span>;
    }

    render(() => (
      <QueryClientProvider client={client}>
        <Probe />
      </QueryClientProvider>
    ));
    failure.reject(new Error("boom"));
    await screen.findByText("failed");
    expect(retained.data()).toBeUndefined();
    expect(retained.isReady()).toBe(false);
  });
});
