const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const {
  X_MEDIA_LIMITS,
  XMediaUploader,
  assertXApiUrl,
  classifyPostMediaError,
  validateXMediaSet,
} = require("../src/x-media-upload.cjs");

const SENTINEL_TOKEN = "x-local-keychain-sentinel-NEVER-LEAK-9876543210";

function makeTokenProvider({ connected = true, token = SENTINEL_TOKEN } = {}) {
  let isConn = connected;
  let gen = 1;
  const listeners = new Set();
  return {
    isConnected: () => isConn,
    getAccessToken: async () => (isConn ? token : null),
    getRevocationGeneration: () => gen,
    onRevoke: (cb) => {
      listeners.add(cb);
      return () => listeners.delete(cb);
    },
    revoke() {
      isConn = false;
      gen++;
      for (const cb of listeners) cb();
    },
  };
}

function jsonResponse(body, status = 200) {
  return {
    ok: status >= 200 && status < 300,
    status,
    text: async () => JSON.stringify(body),
  };
}

test("feature flag defaults OFF and fails closed", async () => {
  const uploader = new XMediaUploader({ tokenProvider: makeTokenProvider() });
  await assert.rejects(
    () =>
      uploader.uploadApprovedMedia(
        [{ source: Buffer.from("img"), fileName: "a.png", mimeType: "image/png", sizeBytes: 3 }],
        { approved: true },
      ),
    (err) => err.code === "x_media_disabled",
  );
});

test("requires explicit user approval on the approval card (never auto-uploads)", async () => {
  const uploader = new XMediaUploader({ tokenProvider: makeTokenProvider(), enabled: true });
  await assert.rejects(
    () =>
      uploader.uploadApprovedMedia(
        [{ source: Buffer.from("img"), fileName: "a.png", mimeType: "image/png", sizeBytes: 3 }],
        { approved: false },
      ),
    (err) => err.code === "x_media_approval_required",
  );
});

test("refuses any non-api.x.com host so local tokens can never reach Ditto cloud", () => {
  assert.throws(() => assertXApiUrl("https://api.heyditto.ai/2/media/upload"), (err) => err.code === "x_media_forbidden_host");
  assert.throws(() => assertXApiUrl("http://api.x.com/2/media/upload"), (err) => err.code === "x_media_forbidden_host");
  assert.equal(assertXApiUrl("https://api.x.com/2/media/upload/initialize"), "https://api.x.com/2/media/upload/initialize");
});

test("uploads image via simple POST /2/media/upload and attaches alt text via POST /2/media/metadata", async () => {
  const calls = [];
  const auditLog = [];
  const uploader = new XMediaUploader({
    tokenProvider: makeTokenProvider(),
    enabled: true,
    onAudit: (entry) => auditLog.push(entry),
    fetchImpl: async (url, init) => {
      calls.push({ url, method: init.method, headers: init.headers, body: init.body });
      if (url.endsWith("/2/media/upload")) {
        return jsonResponse({ data: { id: "1880028106020515840", media_key: "3_1880028106020515840" } });
      }
      if (url.endsWith("/2/media/metadata")) {
        return jsonResponse({ data: { id: "1880028106020515840" } });
      }
      throw new Error(`unexpected url ${url}`);
    },
  });

  const out = await uploader.uploadApprovedMedia(
    [
      {
        source: Buffer.from([0x89, 0x50, 0x4e, 0x47]),
        fileName: "chart.png",
        mimeType: "image/png",
        sizeBytes: 4,
        altText: "Quarterly growth bar chart",
      },
    ],
    { approved: true, action: "post" },
  );

  assert.deepEqual(out.mediaIds, ["1880028106020515840"]);
  assert.equal(out.items[0].altTextAttached, true);
  assert.equal(out.items[0].uploadMode, "simple");
  assert.equal(calls.length, 2);
  assert.equal(calls[0].url, "https://api.x.com/2/media/upload");
  assert.equal(calls[0].headers.Authorization, `Bearer ${SENTINEL_TOKEN}`);
  assert.equal(calls[1].url, "https://api.x.com/2/media/metadata");
  assert.deepEqual(JSON.parse(calls[1].body), {
    id: "1880028106020515840",
    metadata: { alt_text: { text: "Quarterly growth bar chart" } },
  });
  // Security proof: token never appears in audit log or result payload.
  assert.equal(JSON.stringify(auditLog).includes(SENTINEL_TOKEN), false);
  assert.equal(JSON.stringify(out).includes(SENTINEL_TOKEN), false);
});

test("chunked video upload + STATUS polling + Video Studio SRT upload and POST /2/media/subtitles", async (t) => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "x-media-test-"));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const mp4Path = path.join(dir, "launch-demo.mp4");
  const srtPath = path.join(dir, "launch-demo.srt");
  fs.writeFileSync(mp4Path, Buffer.alloc(2500, 0x42)); // 3 chunks with chunkBytes=1024
  fs.writeFileSync(srtPath, "1\n00:00:00,000 --> 00:00:02,000\nWelcome to Ditto.\n");

  const calls = [];
  let statusPolls = 0;
  let sleepMsTotal = 0;

  const uploader = new XMediaUploader({
    tokenProvider: makeTokenProvider(),
    enabled: true,
    chunkBytes: 1024,
    sleepImpl: async (ms) => {
      sleepMsTotal += ms;
    },
    fetchImpl: async (url, init) => {
      const entry = { url, method: init.method, body: typeof init.body === "string" ? JSON.parse(init.body) : "FormData" };
      calls.push(entry);
      if (url.endsWith("/2/media/upload/initialize")) {
        const isSub = entry.body.media_category === "subtitles";
        return jsonResponse({ data: { id: isSub ? "2222222222" : "1111111111", media_key: isSub ? "sub_2" : "7_1" } });
      }
      if (url.endsWith("/append")) {
        return jsonResponse({ data: { expires_at: 9999999999 } });
      }
      if (url.endsWith("/1111111111/finalize")) {
        return jsonResponse({
          data: { id: "1111111111", processing_info: { state: "pending", check_after_secs: 2 } },
        });
      }
      if (url.includes("command=STATUS")) {
        statusPolls++;
        if (statusPolls === 1) {
          return jsonResponse({
            data: { id: "1111111111", processing_info: { state: "in_progress", progress_percent: 60, check_after_secs: 1 } },
          });
        }
        return jsonResponse({
          data: { id: "1111111111", processing_info: { state: "succeeded", progress_percent: 100 } },
        });
      }
      if (url.endsWith("/2222222222/finalize")) {
        return jsonResponse({ data: { id: "2222222222" } });
      }
      if (url.endsWith("/2/media/subtitles")) {
        return jsonResponse({ data: { id: "1111111111", media_category: "TweetVideo" } });
      }
      throw new Error(`unexpected url ${url}`);
    },
  });

  const result = await uploader.uploadApprovedMedia(
    [
      {
        source: mp4Path,
        fileName: "launch-demo.mp4",
        mimeType: "video/mp4",
        durationSec: 45,
        captionTrack: {
          source: srtPath,
          fileName: "launch-demo.srt",
          mimeType: "application/x-subrip",
          languageCode: "en-US",
        },
      },
    ],
    { approved: true, action: "post" },
  );

  assert.deepEqual(result.mediaIds, ["1111111111"]);
  assert.equal(result.items[0].uploadMode, "chunked");
  assert.deepEqual(result.items[0].subtitles, {
    subtitleMediaId: "2222222222",
    languageCode: "EN",
    displayName: "English",
    targetCategory: "TweetVideo",
  });
  assert.equal(statusPolls, 2);
  assert.equal(sleepMsTotal, 3000);

  // Verify exact sequence: INIT -> 3 APPENDs -> FINALIZE -> 2 STATUS -> sub INIT -> 1 sub APPEND -> sub FINALIZE -> POST /2/media/subtitles
  const appendCalls = calls.filter((c) => c.url.endsWith("/1111111111/append"));
  assert.equal(appendCalls.length, 3);
  const subInit = calls.find((c) => c.url.endsWith("/initialize") && c.body.media_category === "subtitles");
  assert.equal(subInit.body.media_type, "text/srt");
  const subAssoc = calls.find((c) => c.url.endsWith("/2/media/subtitles"));
  assert.deepEqual(subAssoc.body, {
    id: "1111111111",
    media_category: "TweetVideo",
    subtitles: { id: "2222222222", language_code: "EN", display_name: "English" },
  });
});

test("revoking local X connection mid-upload aborts immediately and stops remaining chunks", async () => {
  const provider = makeTokenProvider();
  let appendCount = 0;

  const uploader = new XMediaUploader({
    tokenProvider: provider,
    enabled: true,
    chunkBytes: 1024,
    fetchImpl: async (url) => {
      if (url.endsWith("/initialize")) {
        return jsonResponse({ data: { id: "3333333333" } });
      }
      if (url.endsWith("/append")) {
        appendCount++;
        if (appendCount === 1) {
          // User disconnects / revokes X while chunk 0 finishes.
          provider.revoke();
        }
        return jsonResponse({ data: { expires_at: 9999999999 } });
      }
      throw new Error(`should never reach ${url} after revocation`);
    },
  });

  await assert.rejects(
    () =>
      uploader.uploadApprovedMedia(
        [{ source: Buffer.alloc(4096, 0x11), fileName: "demo.mp4", mimeType: "video/mp4", durationSec: 10 }],
        { approved: true },
      ),
    (err) => err.code === "x_auth_revoked",
  );
  assert.equal(appendCount, 1, "remaining chunks must not fire after revocation");
});

test("scrubs sentinel token if upstream error echoes it", async () => {
  const uploader = new XMediaUploader({
    tokenProvider: makeTokenProvider(),
    enabled: true,
    fetchImpl: async () => jsonResponse({ detail: `bad auth ${SENTINEL_TOKEN}` }, 401),
  });

  await assert.rejects(
    () =>
      uploader.uploadApprovedMedia(
        [{ source: Buffer.from("img"), fileName: "a.png", mimeType: "image/png" }],
        { approved: true },
      ),
    (err) => err.code === "x_media_auth_rejected" && !err.message.includes(SENTINEL_TOKEN) && err.message.includes("[redacted]"),
  );
});

test("validates verified limits and classifies separate post-time 403 video duration error", () => {
  assert.throws(
    () =>
      validateXMediaSet([{ fileName: "big.png", mimeType: "image/png", sizeBytes: X_MEDIA_LIMITS.maxImageBytes + 1 }], {
        action: "post",
      }),
    (err) => err.code === "x_media_too_large",
  );
  assert.throws(
    () =>
      validateXMediaSet(
        [
          { fileName: "a.png", mimeType: "image/png", sizeBytes: 100 },
          { fileName: "v.mp4", mimeType: "video/mp4", sizeBytes: 1000, durationSec: 5 },
        ],
        { action: "post" },
      ),
    (err) => err.code === "x_media_mixed_types",
  );
  const classified = classifyPostMediaError(403, "This user is not allowed to post a video longer than 20 minutes.");
  assert.equal(classified.code, "x_media_post_duration_exceeded");
});
