import { describe, expect, it, vi } from "vitest";
import { type EventSourceMessage, getBytes, getLines, getMessages } from "./parse";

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

describe("fetch-event-source/parse", () => {
  // ===========================================================================
  // getBytes
  // ===========================================================================
  describe("getBytes", () => {
    it("should call onChunk for each chunk in the stream", async () => {
      const chunks = [encode("hello"), encode(" "), encode("world")];
      const stream = createStream(chunks);
      const received: Uint8Array[] = [];

      await getBytes(stream, (chunk) => received.push(chunk));

      expect(received).toHaveLength(3);
      expect(new TextDecoder().decode(received[0])).toBe("hello");
      expect(new TextDecoder().decode(received[1])).toBe(" ");
      expect(new TextDecoder().decode(received[2])).toBe("world");
    });

    it("should handle an empty stream", async () => {
      const stream = createStream([]);
      const onChunk = vi.fn();

      await getBytes(stream, onChunk);

      expect(onChunk).not.toHaveBeenCalled();
    });

    it("should handle a single chunk stream", async () => {
      const stream = createStream([encode("single")]);
      const received: string[] = [];

      await getBytes(stream, (chunk) => received.push(new TextDecoder().decode(chunk)));

      expect(received).toEqual(["single"]);
    });

    it("should resolve when the stream closes", async () => {
      const stream = createStream([encode("a"), encode("b")]);
      const result = getBytes(stream, () => {});

      await expect(result).resolves.toBeUndefined();
    });
  });

  // ===========================================================================
  // getLines
  // ===========================================================================
  describe("getLines", () => {
    it("should parse lines separated by newline (\\n)", () => {
      const onLine = vi.fn();
      const processChunk = getLines(onLine);

      processChunk(encode("data: hello\ndata: world\n"));

      expect(onLine).toHaveBeenCalledTimes(2);
    });

    it("should parse lines separated by carriage return (\\r)", () => {
      const onLine = vi.fn();
      const processChunk = getLines(onLine);

      processChunk(encode("data: hello\rdata: world\r"));

      expect(onLine).toHaveBeenCalledTimes(2);
    });

    it("should parse lines separated by \\r\\n", () => {
      const onLine = vi.fn();
      const processChunk = getLines(onLine);

      processChunk(encode("data: hello\r\ndata: world\r\n"));

      expect(onLine).toHaveBeenCalledTimes(2);
    });

    it("should handle empty lines (message boundaries)", () => {
      const onLine = vi.fn();
      const processChunk = getLines(onLine);

      processChunk(encode("data: hello\n\ndata: world\n\n"));

      // 4 calls: "data: hello", "", "data: world", ""
      expect(onLine).toHaveBeenCalledTimes(4);
      // The empty line calls should have fieldLength of -1 and length 0
      const emptyLine1 = onLine.mock.calls[1];
      expect(emptyLine1[0].length).toBe(0); // empty line
    });

    it("should calculate fieldLength correctly for colon-separated fields", () => {
      const lines: Array<{ text: string; fieldLength: number }> = [];
      const processChunk = getLines((line, fieldLength) => {
        lines.push({
          text: new TextDecoder().decode(line),
          fieldLength,
        });
      });

      processChunk(encode("data: hello\nevent: update\nid: 123\n"));

      expect(lines).toHaveLength(3);
      expect(lines[0]).toEqual({ text: "data: hello", fieldLength: 4 }); // "data".length
      expect(lines[1]).toEqual({ text: "event: update", fieldLength: 5 }); // "event".length
      expect(lines[2]).toEqual({ text: "id: 123", fieldLength: 2 }); // "id".length
    });

    it("should set fieldLength to -1 when no colon is present", () => {
      const lines: Array<{ fieldLength: number }> = [];
      const processChunk = getLines((_, fieldLength) => {
        lines.push({ fieldLength });
      });

      processChunk(encode("nofield\n"));

      expect(lines[0].fieldLength).toBe(-1);
    });

    it("should handle lines split across multiple chunks", () => {
      const lines: string[] = [];
      const processChunk = getLines((line) => {
        lines.push(new TextDecoder().decode(line));
      });

      // Split "data: hello" across two chunks
      processChunk(encode("data: "));
      processChunk(encode("hello\n"));

      expect(lines).toHaveLength(1);
      expect(lines[0]).toBe("data: hello");
    });

    it("should handle field split at colon boundary", () => {
      const lines: Array<{ text: string; fieldLength: number }> = [];
      const processChunk = getLines((line, fieldLength) => {
        lines.push({
          text: new TextDecoder().decode(line),
          fieldLength,
        });
      });

      // Split right at the colon
      processChunk(encode("data"));
      processChunk(encode(": hello\n"));

      expect(lines).toHaveLength(1);
      expect(lines[0].text).toBe("data: hello");
      expect(lines[0].fieldLength).toBe(4);
    });

    it("should handle multiple colons in a line (fieldLength is first colon)", () => {
      const lines: Array<{ text: string; fieldLength: number }> = [];
      const processChunk = getLines((line, fieldLength) => {
        lines.push({
          text: new TextDecoder().decode(line),
          fieldLength,
        });
      });

      processChunk(encode("data: http://example.com:8080\n"));

      expect(lines).toHaveLength(1);
      expect(lines[0].fieldLength).toBe(4); // Only first colon counts
      expect(lines[0].text).toBe("data: http://example.com:8080");
    });

    it("should handle \\r\\n split across chunks", () => {
      const lines: string[] = [];
      const processChunk = getLines((line) => {
        lines.push(new TextDecoder().decode(line));
      });

      // \r in first chunk, \n in second
      processChunk(encode("data: hello\r"));
      processChunk(encode("\ndata: world\n"));

      expect(lines).toHaveLength(2);
      expect(lines[0]).toBe("data: hello");
      expect(lines[1]).toBe("data: world");
    });

    it("should handle consecutive empty lines", () => {
      const onLine = vi.fn();
      const processChunk = getLines(onLine);

      processChunk(encode("\n\n\n"));

      // Three empty lines
      expect(onLine).toHaveBeenCalledTimes(3);
      for (const call of onLine.mock.calls) {
        expect(call[0].length).toBe(0);
      }
    });

    it("should handle a line without trailing newline (buffered)", () => {
      const onLine = vi.fn();
      const processChunk = getLines(onLine);

      // No trailing newline - should buffer and not emit
      processChunk(encode("data: pending"));

      expect(onLine).not.toHaveBeenCalled();

      // Now send the newline
      processChunk(encode("\n"));

      expect(onLine).toHaveBeenCalledTimes(1);
    });

    it("should handle comment lines (colon at start)", () => {
      const lines: Array<{ text: string; fieldLength: number }> = [];
      const processChunk = getLines((line, fieldLength) => {
        lines.push({
          text: new TextDecoder().decode(line),
          fieldLength,
        });
      });

      // Comment lines start with ":"
      processChunk(encode(": this is a comment\n"));

      expect(lines).toHaveLength(1);
      expect(lines[0].fieldLength).toBe(0); // colon at position 0, lineStart 0
    });

    it("should handle mixed line endings in a single chunk", () => {
      const lines: string[] = [];
      const processChunk = getLines((line) => {
        lines.push(new TextDecoder().decode(line));
      });

      processChunk(encode("line1\rline2\nline3\r\n"));

      expect(lines).toHaveLength(3);
      expect(lines[0]).toBe("line1");
      expect(lines[1]).toBe("line2");
      expect(lines[2]).toBe("line3");
    });

    it("should handle large payloads split into many chunks", () => {
      const lines: string[] = [];
      const processChunk = getLines((line) => {
        lines.push(new TextDecoder().decode(line));
      });

      // Build a large data line byte-by-byte
      const fullLine = "data: " + "x".repeat(1000);
      for (const char of fullLine) {
        processChunk(encode(char));
      }
      processChunk(encode("\n"));

      expect(lines).toHaveLength(1);
      expect(lines[0]).toBe(fullLine);
    });
  });

  // ===========================================================================
  // getMessages
  // ===========================================================================
  describe("getMessages", () => {
    // Helper: process a full SSE text through getLines + getMessages pipeline
    function parseSSE(input: string): {
      messages: EventSourceMessage[];
      ids: string[];
      retries: number[];
    } {
      const messages: EventSourceMessage[] = [];
      const ids: string[] = [];
      const retries: number[] = [];

      const processLine = getMessages(
        (id) => ids.push(id),
        (retry) => retries.push(retry),
        (msg) => messages.push({ ...msg }),
      );
      const processChunk = getLines(processLine);
      processChunk(encode(input));

      return { messages, ids, retries };
    }

    it("should parse a simple data-only message", () => {
      const { messages } = parseSSE("data: hello world\n\n");

      expect(messages).toHaveLength(1);
      expect(messages[0].data).toBe("hello world");
      expect(messages[0].event).toBe("");
      expect(messages[0].id).toBe("");
      expect(messages[0].retry).toBeUndefined();
    });

    it("should parse a message with all fields", () => {
      const { messages, ids, retries } = parseSSE(
        "id: 42\nevent: update\ndata: payload\nretry: 5000\n\n",
      );

      expect(messages).toHaveLength(1);
      expect(messages[0]).toEqual({
        id: "42",
        event: "update",
        data: "payload",
        retry: 5000,
      });
      expect(ids).toEqual(["42"]);
      expect(retries).toEqual([5000]);
    });

    it("should concatenate multi-line data with newlines", () => {
      const { messages } = parseSSE("data: line1\ndata: line2\ndata: line3\n\n");

      expect(messages).toHaveLength(1);
      expect(messages[0].data).toBe("line1\nline2\nline3");
    });

    it("should parse multiple messages", () => {
      const { messages } = parseSSE("data: first\n\ndata: second\n\ndata: third\n\n");

      expect(messages).toHaveLength(3);
      expect(messages[0].data).toBe("first");
      expect(messages[1].data).toBe("second");
      expect(messages[2].data).toBe("third");
    });

    it("should handle data field without space after colon", () => {
      const { messages } = parseSSE("data:no-space\n\n");

      expect(messages).toHaveLength(1);
      expect(messages[0].data).toBe("no-space");
    });

    it("should handle data field with space after colon", () => {
      const { messages } = parseSSE("data: with-space\n\n");

      expect(messages).toHaveLength(1);
      expect(messages[0].data).toBe("with-space");
    });

    it("should ignore comment lines (starting with colon)", () => {
      const { messages } = parseSSE(": this is a comment\ndata: real\n\n");

      expect(messages).toHaveLength(1);
      expect(messages[0].data).toBe("real");
    });

    it("should ignore lines with no field value (fieldLength <= 0 and non-empty)", () => {
      // Lines without a colon have fieldLength -1, so they are excluded
      const { messages } = parseSSE("garbage\ndata: valid\n\n");

      expect(messages).toHaveLength(1);
      expect(messages[0].data).toBe("valid");
    });

    it("should ignore non-integer retry values", () => {
      const { retries, messages } = parseSSE("retry: abc\ndata: test\n\n");

      expect(retries).toHaveLength(0); // NaN is ignored per spec
      expect(messages).toHaveLength(1);
      expect(messages[0].retry).toBeUndefined();
    });

    it("should parse integer retry values", () => {
      const { retries, messages } = parseSSE("retry: 3000\ndata: test\n\n");

      expect(retries).toEqual([3000]);
      expect(messages[0].retry).toBe(3000);
    });

    it("should call onId callback when id field is parsed", () => {
      const { ids } = parseSSE("id: abc-123\ndata: test\n\n");

      expect(ids).toEqual(["abc-123"]);
    });

    it("should handle empty data field", () => {
      const { messages } = parseSSE("data:\n\n");

      expect(messages).toHaveLength(1);
      // "data:" with no value after colon yields empty string
      expect(messages[0].data).toBe("");
    });

    it("should handle empty data field with space", () => {
      const { messages } = parseSSE("data: \n\n");

      expect(messages).toHaveLength(1);
      // "data: " with space but nothing after yields empty string
      expect(messages[0].data).toBe("");
    });

    it("should reset message fields after dispatch", () => {
      const { messages } = parseSSE("id: 1\nevent: first\ndata: one\n\ndata: two\n\n");

      expect(messages).toHaveLength(2);
      // First message has all fields
      expect(messages[0].id).toBe("1");
      expect(messages[0].event).toBe("first");
      expect(messages[0].data).toBe("one");
      // Second message should have reset fields
      expect(messages[1].id).toBe("");
      expect(messages[1].event).toBe("");
      expect(messages[1].data).toBe("two");
    });

    it("should handle event field", () => {
      const { messages } = parseSSE("event: custom-event\ndata: payload\n\n");

      expect(messages).toHaveLength(1);
      expect(messages[0].event).toBe("custom-event");
    });

    it("should handle message with only id field", () => {
      const { messages, ids } = parseSSE("id: heartbeat\n\n");

      expect(messages).toHaveLength(1);
      expect(messages[0].id).toBe("heartbeat");
      expect(messages[0].data).toBe("");
      expect(ids).toEqual(["heartbeat"]);
    });

    it("should handle JSON data payloads", () => {
      const jsonData = JSON.stringify({ key: "value", num: 42 });
      const { messages } = parseSSE(`data: ${jsonData}\n\n`);

      expect(messages).toHaveLength(1);
      const parsed = JSON.parse(messages[0].data);
      expect(parsed).toEqual({ key: "value", num: 42 });
    });

    it("should handle multi-line JSON data", () => {
      const { messages } = parseSSE('data: {"key":\ndata:  "value"}\n\n');

      expect(messages).toHaveLength(1);
      // Multi-line data is joined with newlines
      expect(messages[0].data).toBe('{"key":\n "value"}');
    });

    it("should handle data with colons in the value", () => {
      const { messages } = parseSSE("data: time is 12:30:00\n\n");

      expect(messages).toHaveLength(1);
      expect(messages[0].data).toBe("time is 12:30:00");
    });

    it("should handle unknown fields gracefully", () => {
      const { messages } = parseSSE("custom: field\ndata: valid\n\n");

      expect(messages).toHaveLength(1);
      // Unknown fields are ignored, only data is captured
      expect(messages[0].data).toBe("valid");
    });

    it("should handle retry: 0 as valid", () => {
      const { retries, messages } = parseSSE("retry: 0\ndata: test\n\n");

      expect(retries).toEqual([0]);
      expect(messages[0].retry).toBe(0);
    });

    it("should handle negative retry (parsed but unusual)", () => {
      // parseInt("-5", 10) returns -5 which is not NaN, so it's accepted
      const { retries } = parseSSE("retry: -5\ndata: test\n\n");

      expect(retries).toEqual([-5]);
    });

    it("should handle retry with decimal (parseInt truncates)", () => {
      const { retries } = parseSSE("retry: 1500.7\ndata: test\n\n");

      // parseInt("1500.7", 10) = 1500
      expect(retries).toEqual([1500]);
    });
  });

  // ===========================================================================
  // Integration: getLines + getMessages pipeline
  // ===========================================================================
  describe("integration: full SSE parsing pipeline", () => {
    it("should parse a realistic SSE stream", () => {
      const messages: EventSourceMessage[] = [];
      const processLine = getMessages(
        () => {},
        () => {},
        (msg) => messages.push({ ...msg }),
      );
      const processChunk = getLines(processLine);

      // Simulate realistic SSE stream with multiple messages
      const stream = [
        ": keep-alive comment\n",
        "\n",
        "id: 1\n",
        "event: message\n",
        "data: Hello, world!\n",
        "\n",
        "id: 2\n",
        "event: update\n",
        'data: {"user":"alice","action":"login"}\n',
        "\n",
        ": another comment\n",
        "retry: 10000\n",
        "id: 3\n",
        "data: line one\n",
        "data: line two\n",
        "\n",
      ];

      // Feed each line as a separate chunk
      for (const line of stream) {
        processChunk(encode(line));
      }

      // The first empty line after the comment dispatches an empty message
      // Then we get 3 real messages
      expect(messages.length).toBeGreaterThanOrEqual(3);

      // Find the real data messages
      const dataMessages = messages.filter((m) => m.data !== "");

      expect(dataMessages).toHaveLength(3);
      expect(dataMessages[0]).toMatchObject({
        id: "1",
        event: "message",
        data: "Hello, world!",
      });
      expect(dataMessages[1]).toMatchObject({
        id: "2",
        event: "update",
        data: '{"user":"alice","action":"login"}',
      });
      expect(dataMessages[2]).toMatchObject({
        id: "3",
        data: "line one\nline two",
      });
    });

    it("should handle chunked delivery (bytes split mid-line)", () => {
      const messages: EventSourceMessage[] = [];
      const processLine = getMessages(
        () => {},
        () => {},
        (msg) => messages.push({ ...msg }),
      );
      const processChunk = getLines(processLine);

      // Split a complete SSE message into arbitrary byte boundaries
      const fullMessage = "data: chunked message\n\n";
      const bytes = encode(fullMessage);

      // Feed byte-by-byte
      for (let i = 0; i < bytes.length; i++) {
        processChunk(bytes.subarray(i, i + 1));
      }

      expect(messages).toHaveLength(1);
      expect(messages[0].data).toBe("chunked message");
    });

    it("should handle messages split across two large chunks", () => {
      const messages: EventSourceMessage[] = [];
      const processLine = getMessages(
        () => {},
        () => {},
        (msg) => messages.push({ ...msg }),
      );
      const processChunk = getLines(processLine);

      // First chunk ends mid-message
      processChunk(encode("id: 1\ndata: first pa"));
      // Second chunk completes first message and includes second
      processChunk(encode("rt\n\ndata: second\n\n"));

      expect(messages).toHaveLength(2);
      expect(messages[0].data).toBe("first part");
      expect(messages[1].data).toBe("second");
    });

    it("should handle empty stream gracefully", () => {
      const messages: EventSourceMessage[] = [];
      const processLine = getMessages(
        () => {},
        () => {},
        (msg) => messages.push({ ...msg }),
      );
      const processChunk = getLines(processLine);

      processChunk(encode(""));

      expect(messages).toHaveLength(0);
    });

    it("should handle stream of only comments", () => {
      const messages: EventSourceMessage[] = [];
      const processLine = getMessages(
        () => {},
        () => {},
        (msg) => messages.push({ ...msg }),
      );
      const processChunk = getLines(processLine);

      processChunk(encode(": comment 1\n: comment 2\n: comment 3\n"));

      // Comments don't produce messages (no empty line to trigger dispatch)
      expect(messages).toHaveLength(0);
    });

    it("should handle stream ending without final empty line (no dispatch)", () => {
      const messages: EventSourceMessage[] = [];
      const processLine = getMessages(
        () => {},
        () => {},
        (msg) => messages.push({ ...msg }),
      );
      const processChunk = getLines(processLine);

      // No trailing \n\n means the message is buffered but not dispatched
      processChunk(encode("data: incomplete\n"));

      expect(messages).toHaveLength(0);

      // Sending the empty line triggers dispatch
      processChunk(encode("\n"));
      expect(messages).toHaveLength(1);
      expect(messages[0].data).toBe("incomplete");
    });

    it("should handle rapid successive messages", () => {
      const messages: EventSourceMessage[] = [];
      const processLine = getMessages(
        () => {},
        () => {},
        (msg) => messages.push({ ...msg }),
      );
      const processChunk = getLines(processLine);

      // 100 messages in a single chunk
      let sseData = "";
      for (let i = 0; i < 100; i++) {
        sseData += `id: ${i}\ndata: message-${i}\n\n`;
      }
      processChunk(encode(sseData));

      expect(messages).toHaveLength(100);
      expect(messages[0].data).toBe("message-0");
      expect(messages[99].data).toBe("message-99");
      expect(messages[99].id).toBe("99");
    });

    it("should handle unicode data correctly", () => {
      const messages: EventSourceMessage[] = [];
      const processLine = getMessages(
        () => {},
        () => {},
        (msg) => messages.push({ ...msg }),
      );
      const processChunk = getLines(processLine);

      processChunk(encode("data: Hello 🌍 世界 مرحبا\n\n"));

      expect(messages).toHaveLength(1);
      expect(messages[0].data).toBe("Hello 🌍 世界 مرحبا");
    });

    it("should handle data with leading/trailing whitespace", () => {
      const messages: EventSourceMessage[] = [];
      const processLine = getMessages(
        () => {},
        () => {},
        (msg) => messages.push({ ...msg }),
      );
      const processChunk = getLines(processLine);

      // SSE spec: only the single space after colon is stripped
      processChunk(encode("data:  extra leading space\n\n"));

      expect(messages).toHaveLength(1);
      expect(messages[0].data).toBe(" extra leading space");
    });

    it("should work with getBytes for full end-to-end stream processing", async () => {
      const messages: EventSourceMessage[] = [];
      const processLine = getMessages(
        () => {},
        () => {},
        (msg) => messages.push({ ...msg }),
      );
      const processChunk = getLines(processLine);

      const chunks = [encode("data: chunk1\n"), encode("\n"), encode("data: chunk2\n\n")];
      const stream = createStream(chunks);

      await getBytes(stream, processChunk);

      expect(messages).toHaveLength(2);
      expect(messages[0].data).toBe("chunk1");
      expect(messages[1].data).toBe("chunk2");
    });
  });

  // ===========================================================================
  // Edge cases and spec compliance
  // ===========================================================================
  describe("SSE spec compliance edge cases", () => {
    it("should initialize messages with empty strings (not undefined)", () => {
      const messages: EventSourceMessage[] = [];
      const processLine = getMessages(
        () => {},
        () => {},
        (msg) => messages.push({ ...msg }),
      );
      const processChunk = getLines(processLine);

      // Empty message (just an empty line)
      processChunk(encode("\n"));

      expect(messages).toHaveLength(1);
      expect(messages[0].data).toBe("");
      expect(messages[0].event).toBe("");
      expect(messages[0].id).toBe("");
      expect(messages[0].retry).toBeUndefined();
    });

    it("should handle fields with empty values", () => {
      const messages: EventSourceMessage[] = [];
      const processLine = getMessages(
        () => {},
        () => {},
        (msg) => messages.push({ ...msg }),
      );
      const processChunk = getLines(processLine);

      processChunk(encode("event:\ndata:\nid:\n\n"));

      expect(messages).toHaveLength(1);
      expect(messages[0].event).toBe("");
      expect(messages[0].data).toBe("");
      expect(messages[0].id).toBe("");
    });

    it("should not call onMessage when callback is undefined", () => {
      // getMessages with no onMessage callback
      const ids: string[] = [];
      const processLine = getMessages(
        (id) => ids.push(id),
        () => {},
        // no onMessage callback
      );
      const processChunk = getLines(processLine);

      // Should not throw
      processChunk(encode("id: test\ndata: hello\n\n"));

      expect(ids).toEqual(["test"]);
    });

    it("should handle very long field values", () => {
      const messages: EventSourceMessage[] = [];
      const processLine = getMessages(
        () => {},
        () => {},
        (msg) => messages.push({ ...msg }),
      );
      const processChunk = getLines(processLine);

      const longValue = "x".repeat(10000);
      processChunk(encode(`data: ${longValue}\n\n`));

      expect(messages).toHaveLength(1);
      expect(messages[0].data).toBe(longValue);
      expect(messages[0].data.length).toBe(10000);
    });

    it("should handle id with colon in value", () => {
      const ids: string[] = [];
      const processLine = getMessages(
        (id) => ids.push(id),
        () => {},
      );
      const processChunk = getLines(processLine);

      processChunk(encode("id: ns:uuid:123\ndata: x\n\n"));

      expect(ids).toEqual(["ns:uuid:123"]);
    });

    it("should handle multiple data lines creating multiline content", () => {
      const messages: EventSourceMessage[] = [];
      const processLine = getMessages(
        () => {},
        () => {},
        (msg) => messages.push({ ...msg }),
      );
      const processChunk = getLines(processLine);

      processChunk(encode('data: {\ndata:   "name": "test",\ndata:   "value": 42\ndata: }\n\n'));

      expect(messages).toHaveLength(1);
      expect(messages[0].data).toBe('{\n  "name": "test",\n  "value": 42\n}');
    });
  });
});
