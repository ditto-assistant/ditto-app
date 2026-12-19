import { afterEach, describe, expect, it, vi } from "vitest";
import { APIError } from "./client";
import { streamDitto } from "./stream";

const sse = (body: string, init: ResponseInit = {}) =>
  new Response(
    new ReadableStream({
      start(controller) {
        controller.enqueue(new TextEncoder().encode(body));
        controller.close();
      },
    }),
    { status: 200, headers: { "Content-Type": "text/event-stream" }, ...init },
  );

afterEach(() => vi.unstubAllGlobals());

describe("streamDitto", () => {
  it("reads named frames with the console's headers and credentials", async () => {
    const fetchMock = vi.fn(async () =>
      sse(
        'id: 4\nevent: events\ndata: {"events":[]}\n\nevent: done\ndata: {"status":"completed"}\n\n',
      ),
    );
    vi.stubGlobal("fetch", fetchMock);
    const frames: [string, string, string][] = [];
    const opened = vi.fn();
    await streamDitto("/api/v5/review/runs/r1/events", {
      signal: new AbortController().signal,
      onOpen: opened,
      onEvent: (event, data, id) => frames.push([event, data, id]),
    });
    expect(opened).toHaveBeenCalledOnce();
    expect(frames).toEqual([
      ["events", '{"events":[]}', "4"],
      ["done", '{"status":"completed"}', ""],
    ]);
    const [, init] = fetchMock.mock.calls[0] as unknown as [string, RequestInit];
    expect(init.credentials).toBe("include");
    const headers = new Headers(init.headers);
    expect(headers.get("accept")).toBe("text/event-stream");
    expect(headers.get("x-platform")).toBe("console-web");
  });

  it("stops on a 4xx with the API's error instead of retrying", async () => {
    const fetchMock = vi.fn(
      async () =>
        new Response(JSON.stringify({ detail: "Review not found" }), {
          status: 404,
          headers: { "Content-Type": "application/json" },
        }),
    );
    vi.stubGlobal("fetch", fetchMock);
    const error = await streamDitto("/api/v5/review/runs/r1/events", {
      signal: new AbortController().signal,
      onEvent: () => {},
    }).catch((e: unknown) => e);
    expect(error).toBeInstanceOf(APIError);
    expect((error as APIError).status).toBe(404);
    expect((error as APIError).message).toBe("Review not found");
    expect(fetchMock).toHaveBeenCalledOnce();
  });

  it("keeps reading after the page's handler throws on one frame", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => sse("event: events\ndata: 1\n\nevent: events\ndata: 2\n\n")),
    );
    const seen: string[] = [];
    const error = vi.spyOn(console, "error").mockImplementation(() => {});
    await streamDitto("/x", {
      signal: new AbortController().signal,
      onEvent: (_event, data) => {
        seen.push(data);
        if (data === "1") throw new Error("boom");
      },
    });
    expect(seen).toEqual(["1", "2"]);
    expect(error).toHaveBeenCalledOnce();
    error.mockRestore();
  });

  it("does nothing for a signal that was aborted before it started", async () => {
    const fetchMock = vi.fn();
    vi.stubGlobal("fetch", fetchMock);
    const controller = new AbortController();
    controller.abort();
    await streamDitto("/x", { signal: controller.signal, onEvent: () => {} });
    expect(fetchMock).not.toHaveBeenCalled();
  });
});
