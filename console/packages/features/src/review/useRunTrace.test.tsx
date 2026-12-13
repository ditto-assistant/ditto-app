import { cleanup, render, waitFor } from "@solidjs/testing-library";
import { createSignal } from "solid-js";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { APIError } from "@heyditto/console-core";
import { useRunTrace } from "./useRunTrace";

type Options = {
  onOpen?: () => void;
  onEvent: (event: string, data: string, id: string) => void;
  onError?: (error: unknown) => number | undefined;
};

const mocks = vi.hoisted(() => ({
  stream: vi.fn((_path: string, _options: unknown) => Promise.resolve()),
}));
vi.mock("@heyditto/console-core", async (original) => ({
  ...(await original<typeof import("@heyditto/console-core")>()),
  streamDitto: mocks.stream,
}));

beforeEach(() => vi.clearAllMocks());
afterEach(cleanup);

const events = (list: object[]) => JSON.stringify({ events: list });

function mount(live: () => boolean, onStatus = vi.fn()) {
  let api!: ReturnType<typeof useRunTrace>;
  render(() => {
    api = useRunTrace({
      companyId: () => "org",
      runId: () => "run-1",
      live,
      result: () => undefined,
      onStatus,
    });
    return null;
  });
  return { api: () => api, onStatus };
}

it("reconnects after the recorded trace when the run goes live again", async () => {
  // A finished run: its backlog, then done.
  mocks.stream.mockImplementationOnce(async (_path, options) => {
    const o = options as Options;
    o.onOpen?.();
    o.onEvent(
      "events",
      events([
        { seq: 1, type: "attempt", attempt: 1 },
        { seq: 2, t: 1, type: "agent.start", agent: "L0:a", lens: 0, paths: ["a.go"] },
      ]),
      "2",
    );
    o.onEvent("done", JSON.stringify({ status: "completed" }), "");
  });
  const [live, setLive] = createSignal(false);
  const { api } = mount(live);
  await waitFor(() => expect(api().connection()).toBe("ended"));
  expect(api().trace().agentOrder).toEqual(["L0:a"]);
  expect(api().events()).toHaveLength(2);
  expect(mocks.stream).toHaveBeenCalledTimes(1);

  // A retry from the page: the run is queued again, and the stream resumes
  // after the last drawn event; the new attempt starts the picture over.
  mocks.stream.mockImplementationOnce(async (_path, options) => {
    (options as Options).onEvent("events", events([{ seq: 3, type: "attempt", attempt: 2 }]), "3");
    return new Promise<void>(() => {});
  });
  setLive(true);
  await waitFor(() => expect(mocks.stream).toHaveBeenCalledTimes(2));
  expect(mocks.stream.mock.calls[1]![0]).toContain("after=2");
  await waitFor(() => expect(api().trace().attempt).toBe(2));
  expect(api().trace().agentOrder).toEqual([]);
});

it("stops for good on a backend without the endpoint", async () => {
  mocks.stream.mockImplementation(async (_path, options) => {
    (options as Options).onError?.(new APIError(404, "Not Found"));
  });
  const [live, setLive] = createSignal(true);
  const { api } = mount(live);
  await waitFor(() => expect(api().connection()).toBe("unsupported"));
  setLive(false);
  setLive(true);
  expect(mocks.stream).toHaveBeenCalledTimes(1);
});

it("hands status frames to the page", async () => {
  mocks.stream.mockImplementationOnce(async (_path, options) => {
    (options as Options).onEvent("status", JSON.stringify({ status: "publishing" }), "");
    return new Promise<void>(() => {});
  });
  const { onStatus } = mount(() => true);
  await waitFor(() => expect(onStatus).toHaveBeenCalledWith("publishing"));
});

it("does not draw the last attempt's swarm while a retry starts, and opens one stream per run", async () => {
  mocks.stream.mockImplementationOnce(async (_path, options) => {
    const o = options as Options;
    o.onEvent(
      "events",
      events([
        { seq: 1, type: "attempt", attempt: 1 },
        { seq: 2, t: 1, type: "agent.start", agent: "L0:a", lens: 0, paths: ["a.go"] },
        { seq: 3, t: 2, type: "agent.end", agent: "L0:a", outcome: "completed" },
      ]),
      "3",
    );
    o.onEvent("done", JSON.stringify({ status: "completed" }), "");
  });
  const [live, setLive] = createSignal(false);
  let resolveSecond!: (o: Options) => void;
  const second = new Promise<Options>((r) => (resolveSecond = r));
  mocks.stream.mockImplementationOnce(async (_path, options) => {
    resolveSecond(options as Options);
    return new Promise<void>(() => {});
  });
  const { api } = mount(live);
  await waitFor(() => expect(api().trace().agentOrder).toEqual(["L0:a"]));
  setLive(true);
  const options = await second;
  // Queued again: the finished attempt is not shown as the running one.
  expect(api().trace().agentOrder).toEqual([]);
  options.onEvent(
    "events",
    events([
      { seq: 4, type: "attempt", attempt: 2 },
      { seq: 5, t: 1, type: "agent.start", agent: "L0:b", lens: 0, paths: ["b.go"] },
    ]),
    "5",
  );
  await waitFor(() => expect(api().trace().agentOrder).toEqual(["L0:b"]));
  expect(mocks.stream).toHaveBeenCalledTimes(2);
});

it("waits and tries again when the backend says too many streams are open", async () => {
  vi.useFakeTimers();
  try {
    let retry: number | undefined;
    mocks.stream.mockImplementationOnce(async (_path, options) => {
      retry = (options as Options).onError?.(new APIError(429, "Too many streams"));
      return new Promise<void>(() => {});
    });
    const { api } = mount(() => true);
    await vi.advanceTimersByTimeAsync(0);
    expect(retry).toBeGreaterThanOrEqual(5000);
    expect(api().connection()).not.toBe("offline");
  } finally {
    vi.useRealTimers();
  }
});

it("reads once more when a finished run's stream closed without done", async () => {
  mocks.stream.mockImplementationOnce(async (_path, options) => {
    (options as Options).onEvent("events", events([{ seq: 1, type: "attempt", attempt: 1 }]), "1");
  });
  mocks.stream.mockImplementationOnce(async (_path, options) => {
    const o = options as Options;
    o.onEvent(
      "events",
      events([{ seq: 2, t: 1, type: "agent.start", agent: "L0:a", lens: 0, paths: ["a.go"] }]),
      "2",
    );
    o.onEvent("done", JSON.stringify({ status: "completed" }), "");
  });
  const { api } = mount(() => false);
  await waitFor(() => expect(api().connection()).toBe("ended"));
  expect(mocks.stream).toHaveBeenCalledTimes(2);
  expect(mocks.stream.mock.calls[1]![0]).toContain("after=1");
  expect(api().trace().agentOrder).toEqual(["L0:a"]);
});

it("draws nothing from an earlier result's timings while the run is live", async () => {
  mocks.stream.mockImplementationOnce(() => new Promise<void>(() => {}));
  let api!: ReturnType<typeof useRunTrace>;
  render(() => {
    api = useRunTrace({
      companyId: () => "org",
      runId: () => "run-1",
      live: () => true,
      result: () => ({
        timings: {
          groups: [
            {
              lens: 0,
              paths: ["a.go"],
              queuedSeconds: 0,
              runSeconds: 3,
              calls: 1,
              outcome: "completed",
            },
          ],
        },
      }),
    });
    return null;
  });
  await waitFor(() => expect(mocks.stream).toHaveBeenCalled());
  expect(api.trace().agentOrder).toEqual([]);
});

it("does not draw an older attempt's events for a skipped attempt that never ran (DITTO-694)", async () => {
  // Events are stored per run: a budget-skipped retry (attempt 2) has none of
  // its own, so the stream still holds attempt 1's swarm.
  const backlog = async (_path: string, options: unknown) => {
    const o = options as Options;
    o.onEvent(
      "events",
      events([
        { seq: 1, type: "attempt", attempt: 1 },
        { seq: 2, t: 1, type: "agent.start", agent: "L0:a", lens: 0, paths: ["a.go"] },
        { seq: 3, t: 2, type: "agent.end", agent: "L0:a", outcome: "completed" },
      ]),
      "3",
    );
    o.onEvent("done", JSON.stringify({ status: "skipped" }), "");
  };
  const mountAt = (attempt: number) => {
    let api!: ReturnType<typeof useRunTrace>;
    render(() => {
      api = useRunTrace({
        companyId: () => "org",
        runId: () => "run-1",
        live: () => false,
        // A skip has no engine result: no timings either.
        result: () => ({}),
        attempt: () => attempt,
      });
      return null;
    });
    return () => api;
  };
  mocks.stream.mockImplementationOnce(backlog);
  const skipped = mountAt(2);
  await waitFor(() => expect(skipped().connection()).toBe("ended"));
  expect(skipped().trace().agentOrder).toEqual([]);
  expect(skipped().events()).toEqual([]);
  cleanup();
  // Control: the same events are drawn on the attempt they belong to.
  mocks.stream.mockImplementationOnce(backlog);
  const own = mountAt(1);
  await waitFor(() => expect(own().connection()).toBe("ended"));
  expect(own().trace().agentOrder).toEqual(["L0:a"]);
});
