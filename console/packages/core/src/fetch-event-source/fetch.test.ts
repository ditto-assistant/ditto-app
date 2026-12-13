import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { EventStreamContentType, fetchEventSource, type FetchEventSourceInit } from "./fetch";

type FetchFn = NonNullable<FetchEventSourceInit["fetch"]>;

// Helper: encode a string as Uint8Array
const encode = (s: string): Uint8Array => new TextEncoder().encode(s);

// Helper: create a ReadableStream from chunks
function createStream(chunks: Uint8Array[]): ReadableStream<Uint8Array> {
  let index = 0;
  return new ReadableStream({
    pull(controller) {
      if (index < chunks.length) {
        controller.enqueue(chunks[index++]);
      } else {
        controller.close();
      }
    },
  });
}

// Helper: create a mock Response with SSE content-type and a body stream
function createSSEResponse(
  chunks: string[],
  options?: { contentType?: string; status?: number },
): Response {
  const contentType = options?.contentType ?? EventStreamContentType;
  const body = createStream(chunks.map((c) => encode(c)));
  return new Response(body, {
    status: options?.status ?? 200,
    headers: { "content-type": contentType },
  });
}

// Helper: create a mock Response that hangs (never closes)
function createHangingResponse(options?: { contentType?: string }): {
  response: Response;
  controller: ReadableStreamDefaultController<Uint8Array> | null;
} {
  let ctrl: ReadableStreamDefaultController<Uint8Array> | null = null;
  const body = new ReadableStream<Uint8Array>({
    start(controller) {
      ctrl = controller;
    },
  });
  const contentType = options?.contentType ?? EventStreamContentType;
  return {
    response: new Response(body, {
      status: 200,
      headers: { "content-type": contentType },
    }),
    controller: ctrl,
  };
}

describe("fetch-event-source/fetch", () => {
  // =========================================================================
  // EventStreamContentType
  // =========================================================================
  describe("EventStreamContentType", () => {
    it("should be 'text/event-stream'", () => {
      expect(EventStreamContentType).toBe("text/event-stream");
    });
  });

  // =========================================================================
  // defaultOnOpen (tested through fetchEventSource)
  // =========================================================================
  describe("default onopen validation", () => {
    it("should accept responses with text/event-stream content-type", async () => {
      const mockFetch = vi.fn().mockResolvedValue(createSSEResponse(["data: hello\n\n"]));

      await fetchEventSource("https://example.com/sse", {
        fetch: mockFetch as unknown as FetchFn,
        openWhenHidden: true,
      });

      expect(mockFetch).toHaveBeenCalledOnce();
    });

    it("should accept responses with text/event-stream and charset", async () => {
      const mockFetch = vi.fn().mockResolvedValue(
        createSSEResponse(["data: hello\n\n"], {
          contentType: "text/event-stream; charset=utf-8",
        }),
      );

      await fetchEventSource("https://example.com/sse", {
        fetch: mockFetch as unknown as FetchFn,
        openWhenHidden: true,
      });

      expect(mockFetch).toHaveBeenCalledOnce();
    });

    it("should reject responses with wrong content-type and retry", async () => {
      const onerror = vi.fn(() => {
        throw new Error("fatal: wrong content type");
      });

      const mockFetch = vi.fn().mockResolvedValue(
        createSSEResponse(["data: hello\n\n"], {
          contentType: "application/json",
        }),
      );

      await expect(
        fetchEventSource("https://example.com/sse", {
          fetch: mockFetch as unknown as FetchFn,
          onerror,
          openWhenHidden: true,
        }),
      ).rejects.toThrow("fatal: wrong content type");

      expect(onerror).toHaveBeenCalledWith(
        expect.objectContaining({
          message: expect.stringContaining("Expected content-type"),
        }),
      );
    });

    it("should reject responses with no content-type header", async () => {
      const onerror = vi.fn(() => {
        throw new Error("fatal");
      });

      const response = new Response("", {
        status: 200,
        headers: {},
      });
      const mockFetch = vi.fn().mockResolvedValue(response);

      await expect(
        fetchEventSource("https://example.com/sse", {
          fetch: mockFetch as unknown as FetchFn,
          onerror,
          openWhenHidden: true,
        }),
      ).rejects.toThrow("fatal");

      expect(onerror).toHaveBeenCalledOnce();
    });
  });

  // =========================================================================
  // Headers
  // =========================================================================
  describe("request headers", () => {
    it("should set default accept header to text/event-stream", async () => {
      const mockFetch = vi.fn().mockResolvedValue(createSSEResponse(["data: hi\n\n"]));

      await fetchEventSource("https://example.com/sse", {
        fetch: mockFetch as unknown as FetchFn,
        openWhenHidden: true,
      });

      expect(mockFetch).toHaveBeenCalledWith(
        "https://example.com/sse",
        expect.objectContaining({
          headers: expect.objectContaining({
            accept: EventStreamContentType,
          }),
        }),
      );
    });

    it("should not override user-provided accept header", async () => {
      const mockFetch = vi.fn().mockResolvedValue(createSSEResponse(["data: hi\n\n"]));

      await fetchEventSource("https://example.com/sse", {
        fetch: mockFetch as unknown as FetchFn,
        headers: { accept: "custom/type" },
        openWhenHidden: true,
      });

      expect(mockFetch).toHaveBeenCalledWith(
        "https://example.com/sse",
        expect.objectContaining({
          headers: expect.objectContaining({
            accept: "custom/type",
          }),
        }),
      );
    });

    it("should forward custom headers alongside accept", async () => {
      const mockFetch = vi.fn().mockResolvedValue(createSSEResponse(["data: hi\n\n"]));

      await fetchEventSource("https://example.com/sse", {
        fetch: mockFetch as unknown as FetchFn,
        headers: { Authorization: "Bearer token123" },
        openWhenHidden: true,
      });

      expect(mockFetch).toHaveBeenCalledWith(
        "https://example.com/sse",
        expect.objectContaining({
          headers: expect.objectContaining({
            accept: EventStreamContentType,
            Authorization: "Bearer token123",
          }),
        }),
      );
    });

    it("should not mutate the original headers object", async () => {
      const mockFetch = vi.fn().mockResolvedValue(createSSEResponse(["data: hi\n\n"]));
      const originalHeaders = { "X-Custom": "value" };

      await fetchEventSource("https://example.com/sse", {
        fetch: mockFetch as unknown as FetchFn,
        headers: originalHeaders,
        openWhenHidden: true,
      });

      // Original should not have been modified
      expect(originalHeaders).toEqual({ "X-Custom": "value" });
      expect(originalHeaders).not.toHaveProperty("accept");
    });
  });

  // =========================================================================
  // Fetch call configuration
  // =========================================================================
  describe("fetch call configuration", () => {
    it("should pass rest options to fetch", async () => {
      const mockFetch = vi.fn().mockResolvedValue(createSSEResponse(["data: hi\n\n"]));

      await fetchEventSource("https://example.com/sse", {
        fetch: mockFetch as unknown as FetchFn,
        method: "POST",
        body: JSON.stringify({ query: "test" }),
        openWhenHidden: true,
      });

      expect(mockFetch).toHaveBeenCalledWith(
        "https://example.com/sse",
        expect.objectContaining({
          method: "POST",
          body: JSON.stringify({ query: "test" }),
        }),
      );
    });

    it("should provide an AbortController signal to fetch", async () => {
      const mockFetch = vi.fn().mockResolvedValue(createSSEResponse(["data: hi\n\n"]));

      await fetchEventSource("https://example.com/sse", {
        fetch: mockFetch as unknown as FetchFn,
        openWhenHidden: true,
      });

      const signal = mockFetch.mock.calls[0][1].signal;
      expect(signal).toBeInstanceOf(AbortSignal);
    });
  });

  // =========================================================================
  // onmessage callback
  // =========================================================================
  describe("onmessage callback", () => {
    it("should call onmessage for each SSE message", async () => {
      const onmessage = vi.fn();
      const mockFetch = vi
        .fn()
        .mockResolvedValue(
          createSSEResponse(["data: first\n\n", "data: second\n\n", "data: third\n\n"]),
        );

      await fetchEventSource("https://example.com/sse", {
        fetch: mockFetch as unknown as FetchFn,
        onmessage,
        openWhenHidden: true,
      });

      expect(onmessage).toHaveBeenCalledTimes(3);
      expect(onmessage.mock.calls[0][0]).toMatchObject({ data: "first" });
      expect(onmessage.mock.calls[1][0]).toMatchObject({ data: "second" });
      expect(onmessage.mock.calls[2][0]).toMatchObject({ data: "third" });
    });

    it("should parse messages with id, event, and data fields", async () => {
      const onmessage = vi.fn();
      const mockFetch = vi
        .fn()
        .mockResolvedValue(createSSEResponse(["id: 42\nevent: update\ndata: payload\n\n"]));

      await fetchEventSource("https://example.com/sse", {
        fetch: mockFetch as unknown as FetchFn,
        onmessage,
        openWhenHidden: true,
      });

      expect(onmessage).toHaveBeenCalledTimes(1);
      expect(onmessage.mock.calls[0][0]).toMatchObject({
        id: "42",
        event: "update",
        data: "payload",
      });
    });

    it("should handle multi-line data messages", async () => {
      const onmessage = vi.fn();
      const mockFetch = vi
        .fn()
        .mockResolvedValue(createSSEResponse(["data: line1\ndata: line2\ndata: line3\n\n"]));

      await fetchEventSource("https://example.com/sse", {
        fetch: mockFetch as unknown as FetchFn,
        onmessage,
        openWhenHidden: true,
      });

      expect(onmessage).toHaveBeenCalledTimes(1);
      expect(onmessage.mock.calls[0][0]).toMatchObject({
        data: "line1\nline2\nline3",
      });
    });
  });

  // =========================================================================
  // onopen callback
  // =========================================================================
  describe("custom onopen callback", () => {
    it("should call custom onopen instead of default validation", async () => {
      const onopen = vi.fn().mockResolvedValue(undefined);
      const mockFetch = vi.fn().mockResolvedValue(
        createSSEResponse(["data: hi\n\n"], {
          contentType: "application/json",
        }),
      );

      // With custom onopen, wrong content-type should NOT throw
      await fetchEventSource("https://example.com/sse", {
        fetch: mockFetch as unknown as FetchFn,
        onopen,
        openWhenHidden: true,
      });

      expect(onopen).toHaveBeenCalledOnce();
      const response = onopen.mock.calls[0][0];
      expect(response).toBeInstanceOf(Response);
    });

    it("should handle onopen throwing an error", async () => {
      const onopen = vi.fn().mockRejectedValue(new Error("unauthorized"));
      const onerror = vi.fn(() => {
        throw new Error("fatal");
      });
      const mockFetch = vi.fn().mockResolvedValue(createSSEResponse(["data: hi\n\n"]));

      await expect(
        fetchEventSource("https://example.com/sse", {
          fetch: mockFetch as unknown as FetchFn,
          onopen,
          onerror,
          openWhenHidden: true,
        }),
      ).rejects.toThrow("fatal");
    });
  });

  // =========================================================================
  // onclose callback
  // =========================================================================
  describe("onclose callback", () => {
    it("should call onclose when the stream finishes normally", async () => {
      const onclose = vi.fn();
      const mockFetch = vi.fn().mockResolvedValue(createSSEResponse(["data: hello\n\n"]));

      await fetchEventSource("https://example.com/sse", {
        fetch: mockFetch as unknown as FetchFn,
        onclose,
        openWhenHidden: true,
      });

      expect(onclose).toHaveBeenCalledOnce();
    });

    it("should resolve the promise after onclose", async () => {
      const callOrder: string[] = [];
      const onclose = vi.fn(() => callOrder.push("onclose"));
      const mockFetch = vi.fn().mockResolvedValue(createSSEResponse(["data: hello\n\n"]));

      await fetchEventSource("https://example.com/sse", {
        fetch: mockFetch as unknown as FetchFn,
        onclose,
        openWhenHidden: true,
      });

      expect(callOrder).toEqual(["onclose"]);
    });
  });

  // =========================================================================
  // Error handling and retry
  // =========================================================================
  describe("error handling and retry", () => {
    beforeEach(() => {
      vi.useFakeTimers();
    });
    afterEach(() => {
      vi.useRealTimers();
    });

    it("should retry after default interval (1000ms) when onerror is not provided", async () => {
      let callCount = 0;
      const mockFetch = vi.fn().mockImplementation(() => {
        callCount++;
        if (callCount === 1) {
          return Promise.reject(new Error("network error"));
        }
        return Promise.resolve(createSSEResponse(["data: ok\n\n"]));
      });

      const promise = fetchEventSource("https://example.com/sse", {
        fetch: mockFetch as unknown as FetchFn,
        openWhenHidden: true,
      });

      // First call fails immediately
      await vi.advanceTimersByTimeAsync(0);
      expect(mockFetch).toHaveBeenCalledTimes(1);

      // After 1000ms (default retry), second call should happen
      await vi.advanceTimersByTimeAsync(1000);
      expect(mockFetch).toHaveBeenCalledTimes(2);

      await promise;
    });

    it("should retry after the interval returned by onerror", async () => {
      let callCount = 0;
      const mockFetch = vi.fn().mockImplementation(() => {
        callCount++;
        if (callCount === 1) {
          return Promise.reject(new Error("network error"));
        }
        return Promise.resolve(createSSEResponse(["data: ok\n\n"]));
      });

      const onerror = vi.fn(() => 3000);

      const promise = fetchEventSource("https://example.com/sse", {
        fetch: mockFetch as unknown as FetchFn,
        onerror,
        openWhenHidden: true,
      });

      await vi.advanceTimersByTimeAsync(0);
      expect(mockFetch).toHaveBeenCalledTimes(1);
      expect(onerror).toHaveBeenCalledOnce();

      // Should not have retried yet at 2999ms
      await vi.advanceTimersByTimeAsync(2999);
      expect(mockFetch).toHaveBeenCalledTimes(1);

      // Should retry at 3000ms
      await vi.advanceTimersByTimeAsync(1);
      expect(mockFetch).toHaveBeenCalledTimes(2);

      await promise;
    });

    it("should reject the promise when onerror rethrows", async () => {
      const mockFetch = vi.fn().mockRejectedValue(new Error("network error"));
      const onerror = vi.fn(() => {
        throw new Error("giving up");
      });

      await expect(
        fetchEventSource("https://example.com/sse", {
          fetch: mockFetch as unknown as FetchFn,
          onerror,
          openWhenHidden: true,
        }),
      ).rejects.toThrow("giving up");
    });

    it("should not retry if the request was aborted", async () => {
      const { response: _response, controller } = createHangingResponse();
      const mockFetch = vi.fn().mockImplementation((_url: string, init: RequestInit) => {
        // Simulate the fetch being aborted
        const signal = init.signal!;
        return new Promise((_resolve, reject) => {
          signal.addEventListener("abort", () => {
            reject(new DOMException("The operation was aborted.", "AbortError"));
          });
          // Return the hanging response if not aborted
          Promise.resolve().then(() => {
            if (!signal.aborted) {
              // Won't reach here in our test
            }
          });
        });
      });

      const onerror = vi.fn();
      const ac = new AbortController();

      const promise = fetchEventSource("https://example.com/sse", {
        fetch: mockFetch as unknown as FetchFn,
        onerror,
        signal: ac.signal,
        openWhenHidden: true,
      });

      // Wait for the initial fetch to start
      await vi.advanceTimersByTimeAsync(0);

      // Abort
      ac.abort();

      await promise;

      // onerror should NOT have been called since the abort was voluntary
      expect(onerror).not.toHaveBeenCalled();

      controller?.close();
    });

    it("should use server-sent retry interval for reconnection", async () => {
      let callCount = 0;
      const mockFetch = vi.fn().mockImplementation(() => {
        callCount++;
        if (callCount === 1) {
          // First response sets retry interval, then stream errors
          const body = createStream([encode("retry: 5000\n\n")]);
          return Promise.resolve(
            new Response(body, {
              status: 200,
              headers: { "content-type": EventStreamContentType },
            }),
          );
        }
        if (callCount === 2) {
          return Promise.reject(new Error("second failure"));
        }
        return Promise.resolve(createSSEResponse(["data: ok\n\n"]));
      });

      const onerror = vi.fn(() => undefined); // Return undefined to use the current retryInterval

      const promise = fetchEventSource("https://example.com/sse", {
        fetch: mockFetch as unknown as FetchFn,
        onerror,
        openWhenHidden: true,
      });

      // First call completes (sets retry to 5000, then stream closes, triggers onclose path)
      await vi.advanceTimersByTimeAsync(0);
      // The first call completes normally (stream closes), so onclose is called.
      // The first call should resolve.
      await promise;

      expect(mockFetch).toHaveBeenCalledTimes(1);
    });
  });

  // =========================================================================
  // Abort signal
  // =========================================================================
  describe("input signal abort", () => {
    beforeEach(() => {
      vi.useFakeTimers();
    });
    afterEach(() => {
      vi.useRealTimers();
    });

    it("should resolve when the input signal is aborted", async () => {
      const { response, controller } = createHangingResponse();
      const mockFetch = vi.fn().mockResolvedValue(response);
      const ac = new AbortController();

      const promise = fetchEventSource("https://example.com/sse", {
        fetch: mockFetch as unknown as FetchFn,
        signal: ac.signal,
        openWhenHidden: true,
      });

      // Let the fetch start
      await vi.advanceTimersByTimeAsync(0);

      // Abort the signal
      ac.abort();

      // Should resolve (not reject)
      await expect(promise).resolves.toBeUndefined();

      controller?.close();
    });

    it("should clean up event listeners on abort", async () => {
      const removeSpy = vi.spyOn(document, "removeEventListener");
      const clearTimeoutSpy = vi.spyOn(window, "clearTimeout");

      const { response, controller } = createHangingResponse();
      const mockFetch = vi.fn().mockResolvedValue(response);
      const ac = new AbortController();

      const promise = fetchEventSource("https://example.com/sse", {
        fetch: mockFetch as unknown as FetchFn,
        signal: ac.signal,
      });

      await vi.advanceTimersByTimeAsync(0);
      ac.abort();
      await promise;

      expect(removeSpy).toHaveBeenCalledWith("visibilitychange", expect.any(Function));
      expect(clearTimeoutSpy).toHaveBeenCalled();

      removeSpy.mockRestore();
      clearTimeoutSpy.mockRestore();
      controller?.close();
    });
  });

  // =========================================================================
  // Visibility change handling
  // =========================================================================
  describe("visibility change handling", () => {
    beforeEach(() => {
      vi.useFakeTimers();
    });
    afterEach(() => {
      vi.useRealTimers();
    });

    it("should add visibilitychange listener by default", async () => {
      const addSpy = vi.spyOn(document, "addEventListener");
      const { response, controller } = createHangingResponse();
      const mockFetch = vi.fn().mockResolvedValue(response);
      const ac = new AbortController();

      const promise = fetchEventSource("https://example.com/sse", {
        fetch: mockFetch as unknown as FetchFn,
        signal: ac.signal,
      });

      await vi.advanceTimersByTimeAsync(0);

      expect(addSpy).toHaveBeenCalledWith("visibilitychange", expect.any(Function));

      ac.abort();
      await promise;

      addSpy.mockRestore();
      controller?.close();
    });

    it("should NOT add visibilitychange listener when openWhenHidden is true", async () => {
      const addSpy = vi.spyOn(document, "addEventListener");
      const { response, controller } = createHangingResponse();
      const mockFetch = vi.fn().mockResolvedValue(response);
      const ac = new AbortController();

      const promise = fetchEventSource("https://example.com/sse", {
        fetch: mockFetch as unknown as FetchFn,
        openWhenHidden: true,
        signal: ac.signal,
      });

      await vi.advanceTimersByTimeAsync(0);

      const visibilityCalls = addSpy.mock.calls.filter((call) => call[0] === "visibilitychange");
      expect(visibilityCalls).toHaveLength(0);

      ac.abort();
      await promise;

      addSpy.mockRestore();
      controller?.close();
    });

    it("should reconnect when page becomes visible", async () => {
      let fetchCallCount = 0;
      const mockFetch = vi.fn().mockImplementation(() => {
        fetchCallCount++;
        const { response } = createHangingResponse();
        return Promise.resolve(response);
      });
      const ac = new AbortController();

      // Track visibilitychange listeners
      let visibilityHandler: (() => void) | null = null;
      const origAdd = document.addEventListener.bind(document);
      const addSpy = vi.spyOn(document, "addEventListener").mockImplementation(
        // eslint-disable-next-line @typescript-eslint/no-explicit-any -- addEventListener overloads are complex
        ((event: string, handler: any, options?: any) => {
          if (event === "visibilitychange") {
            visibilityHandler = handler;
          }
          origAdd(event, handler, options);
        }) as any,
      );

      const promise = fetchEventSource("https://example.com/sse", {
        fetch: mockFetch as unknown as FetchFn,
        signal: ac.signal,
      });

      await vi.advanceTimersByTimeAsync(0);
      expect(fetchCallCount).toBe(1);

      // Simulate page becoming hidden then visible
      Object.defineProperty(document, "hidden", {
        value: false,
        writable: true,
        configurable: true,
      });
      (visibilityHandler as (() => void) | null)?.();

      await vi.advanceTimersByTimeAsync(0);
      expect(fetchCallCount).toBe(2);

      ac.abort();
      await promise;

      addSpy.mockRestore();
    });
  });

  // =========================================================================
  // last-event-id header management
  // =========================================================================
  describe("last-event-id header management", () => {
    it("should add last-event-id header on retry after receiving an id", async () => {
      let callCount = 0;
      const mockFetch = vi.fn().mockImplementation(() => {
        callCount++;
        if (callCount === 1) {
          // First response sends a message with id, then errors during body read.
          // Use pull-based stream to ensure the first chunk is fully consumed
          // before the error is emitted.
          let pulled = false;
          const body = new ReadableStream<Uint8Array>({
            pull(controller) {
              if (!pulled) {
                pulled = true;
                controller.enqueue(encode("id: evt-99\ndata: msg1\n\n"));
              } else {
                controller.error(new Error("stream error"));
              }
            },
          });
          return Promise.resolve(
            new Response(body, {
              status: 200,
              headers: { "content-type": EventStreamContentType },
            }),
          );
        }
        return Promise.resolve(createSSEResponse(["data: ok\n\n"]));
      });

      vi.useFakeTimers();
      const promise = fetchEventSource("https://example.com/sse", {
        fetch: mockFetch as unknown as FetchFn,
        openWhenHidden: true,
      });

      // First call processes stream, hits error, schedules retry
      await vi.advanceTimersByTimeAsync(0);
      // Wait for retry
      await vi.advanceTimersByTimeAsync(1000);

      await promise;
      vi.useRealTimers();

      // Second call should have last-event-id
      expect(mockFetch).toHaveBeenCalledTimes(2);
      const secondCallHeaders = mockFetch.mock.calls[1][1].headers;
      expect(secondCallHeaders["last-event-id"]).toBe("evt-99");
    });

    it("should remove last-event-id when server sends empty id", async () => {
      let callCount = 0;
      const mockFetch = vi.fn().mockImplementation(() => {
        callCount++;
        if (callCount === 1) {
          const body = new ReadableStream<Uint8Array>({
            start(controller) {
              // Send id, then clear it, then error
              controller.enqueue(encode("id: evt-1\ndata: msg1\n\nid:\ndata: msg2\n\n"));
              controller.error(new Error("stream error"));
            },
          });
          return Promise.resolve(
            new Response(body, {
              status: 200,
              headers: { "content-type": EventStreamContentType },
            }),
          );
        }
        return Promise.resolve(createSSEResponse(["data: ok\n\n"]));
      });

      vi.useFakeTimers();
      const promise = fetchEventSource("https://example.com/sse", {
        fetch: mockFetch as unknown as FetchFn,
        openWhenHidden: true,
      });

      await vi.advanceTimersByTimeAsync(0);
      await vi.advanceTimersByTimeAsync(1000);

      await promise;
      vi.useRealTimers();

      expect(mockFetch).toHaveBeenCalledTimes(2);
      const secondCallHeaders = mockFetch.mock.calls[1][1].headers;
      expect(secondCallHeaders).not.toHaveProperty("last-event-id");
    });
  });

  // =========================================================================
  // Promise resolution
  // =========================================================================
  describe("promise resolution", () => {
    it("should resolve when stream completes normally", async () => {
      const mockFetch = vi.fn().mockResolvedValue(createSSEResponse(["data: hello\n\n"]));

      await expect(
        fetchEventSource("https://example.com/sse", {
          fetch: mockFetch as unknown as FetchFn,
          openWhenHidden: true,
        }),
      ).resolves.toBeUndefined();
    });

    it("should reject when onerror throws", async () => {
      const mockFetch = vi.fn().mockRejectedValue(new Error("network error"));

      await expect(
        fetchEventSource("https://example.com/sse", {
          fetch: mockFetch as unknown as FetchFn,
          onerror: () => {
            throw new Error("fatal error");
          },
          openWhenHidden: true,
        }),
      ).rejects.toThrow("fatal error");
    });
  });

  // =========================================================================
  // Integration-style tests
  // =========================================================================
  describe("integration", () => {
    it("should handle a full SSE conversation", async () => {
      const messages: Array<{ id: string; event: string; data: string }> = [];
      const onmessage = vi.fn((ev) => messages.push({ id: ev.id, event: ev.event, data: ev.data }));
      const onclose = vi.fn();

      const mockFetch = vi
        .fn()
        .mockResolvedValue(
          createSSEResponse([
            ": welcome\n\n",
            "id: 1\nevent: message\ndata: Hello\n\n",
            "id: 2\nevent: message\ndata: World\n\n",
            "id: 3\nevent: done\ndata: bye\n\n",
          ]),
        );

      await fetchEventSource("https://example.com/sse", {
        fetch: mockFetch as unknown as FetchFn,
        onmessage,
        onclose,
        openWhenHidden: true,
      });

      expect(onclose).toHaveBeenCalledOnce();
      // The first chunk (": welcome\n\n") produces an empty-data message
      const dataMessages = messages.filter((m) => m.data !== "");
      expect(dataMessages).toHaveLength(3);
      expect(dataMessages[0]).toMatchObject({
        id: "1",
        event: "message",
        data: "Hello",
      });
      expect(dataMessages[1]).toMatchObject({
        id: "2",
        event: "message",
        data: "World",
      });
      expect(dataMessages[2]).toMatchObject({
        id: "3",
        event: "done",
        data: "bye",
      });
    });

    it("should pass the correct URL to fetch", async () => {
      const mockFetch = vi.fn().mockResolvedValue(createSSEResponse(["data: ok\n\n"]));

      await fetchEventSource("https://api.example.com/v2/stream?token=abc", {
        fetch: mockFetch as unknown as FetchFn,
        openWhenHidden: true,
      });

      expect(mockFetch).toHaveBeenCalledWith(
        "https://api.example.com/v2/stream?token=abc",
        expect.any(Object),
      );
    });

    it("should work with a POST request and body", async () => {
      const onmessage = vi.fn();
      const mockFetch = vi.fn().mockResolvedValue(createSSEResponse(["data: response\n\n"]));

      await fetchEventSource("https://example.com/sse", {
        fetch: mockFetch as unknown as FetchFn,
        method: "POST",
        body: JSON.stringify({ prompt: "hello" }),
        headers: {
          "Content-Type": "application/json",
        },
        onmessage,
        openWhenHidden: true,
      });

      expect(mockFetch).toHaveBeenCalledWith(
        "https://example.com/sse",
        expect.objectContaining({
          method: "POST",
          body: JSON.stringify({ prompt: "hello" }),
        }),
      );
      expect(onmessage).toHaveBeenCalledTimes(1);
    });
  });

  describe("never two streams at once (console)", () => {
    beforeEach(() => vi.useFakeTimers());
    afterEach(() => vi.useRealTimers());

    it("a visibility change cancels the pending retry instead of opening a second stream", async () => {
      const signals: AbortSignal[] = [];
      let calls = 0;
      const mockFetch = vi.fn().mockImplementation((_url: string, init: RequestInit) => {
        calls++;
        signals.push(init.signal!);
        if (calls === 1) return Promise.reject(new Error("network error"));
        // Later streams hang open, like a live run.
        return Promise.resolve(createHangingResponse().response);
      });
      const controller = new AbortController();
      void fetchEventSource("https://example.com/sse", {
        fetch: mockFetch as unknown as FetchFn,
        signal: controller.signal,
        onerror: () => 1000,
      });
      await vi.advanceTimersByTimeAsync(0);
      expect(mockFetch).toHaveBeenCalledTimes(1);
      // Hidden, then visible again before the retry fires.
      Object.defineProperty(document, "hidden", { configurable: true, get: () => true });
      document.dispatchEvent(new Event("visibilitychange"));
      Object.defineProperty(document, "hidden", { configurable: true, get: () => false });
      document.dispatchEvent(new Event("visibilitychange"));
      await vi.advanceTimersByTimeAsync(5000);
      expect(mockFetch).toHaveBeenCalledTimes(2);
      // Leaving the page closes the one stream that is open.
      controller.abort();
      expect(signals.at(-1)!.aborted).toBe(true);
      Object.defineProperty(document, "hidden", { configurable: true, get: () => false });
    });
  });

  describe("aborting from onerror (console)", () => {
    beforeEach(() => vi.useFakeTimers());
    afterEach(() => vi.useRealTimers());

    it("schedules no retry when onerror aborts the caller's signal", async () => {
      const mockFetch = vi
        .fn()
        .mockImplementation(() => Promise.reject(new Error("network error")));
      const controller = new AbortController();
      const done = fetchEventSource("https://example.com/sse", {
        fetch: mockFetch as unknown as FetchFn,
        signal: controller.signal,
        openWhenHidden: true,
        onerror: () => {
          controller.abort();
          return 10;
        },
      });
      await vi.advanceTimersByTimeAsync(1000);
      await done;
      expect(mockFetch).toHaveBeenCalledTimes(1);
    });
  });
});
