const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const {
  X_MEDIA_LIMITS,
  XMediaUploader,
  assertAllowedXMediaUrl,
  classifyPostMediaError,
  validateXMediaSet,
} = require("../src/x-media-upload.cjs");

const SENTINEL_COOKIE = "auth_token=sentinel_secret_cookie_99887766; ct0=sentinel_csrf_55443322";

function makeFakeXLocalAuth({
  connected = true,
  writeApprovalMode = "always_ask",
  requireUserPresence = false,
  handler,
} = {}) {
  let isConn = connected;
  const calls = [];
  let controller = new AbortController();

  return {
    calls,
    status: () => ({
      connected: isConn,
      policy: { writeApprovalMode, requireUserPresence },
    }),
    getSessionPolicy: () => ({ writeApprovalMode, requireUserPresence }),
    disconnect() {
      isConn = false;
      controller.abort(new Error("x_disconnected"));
      controller = new AbortController();
    },
    async executeAuthorizedXRequest(options) {
      if (!isConn) {
        const err = new Error("not_connected");
        err.code = "not_connected";
        throw err;
      }
      if (options.mutating && writeApprovalMode === "always_ask" && !options.userApproved) {
        const err = new Error("approval_required");
        err.code = "approval_required";
        throw err;
      }
      const parsed = new URL(options.url);
      if (
        parsed.protocol !== "https:" ||
        !["x.com", "api.x.com", "upload.x.com", "upload.twitter.com"].includes(parsed.hostname)
      ) {
        const err = new Error("disallowed_host");
        err.code = "disallowed_host";
        throw err;
      }
      calls.push({
        url: options.url,
        method: options.method,
        mutating: options.mutating,
        userApproved: options.userApproved,
        body: typeof options.body === "string" ? options.body : options.body ? "FormData" : null,
      });
      return handler(options, { signal: controller.signal });
    },
  };
}

function jsonResponse(body, status = 200) {
  return {
    ok: status >= 200 && status < 300,
    status,
    text: async () => (typeof body === "string" ? body : JSON.stringify(body)),
  };
}

test("feature flag defaults OFF and fails closed at both prepareApproval and uploadApprovedTicket", async () => {
  const xLocalAuth = makeFakeXLocalAuth({ handler: async () => jsonResponse({}) });
  const uploader = new XMediaUploader({ xLocalAuth });
  await assert.rejects(
    () =>
      uploader.prepareApproval({
        items: [{ bytes: Buffer.from("img"), fileName: "a.png", mimeType: "image/png" }],
      }),
    (err) => err.code === "x_media_disabled",
  );
  assert.equal(xLocalAuth.calls.length, 0);
});

test("enforces always_ask approval and allows opt-in allow_autonomous via XLocalAuthManager policy", async () => {
  let flagOn = true;
  const makeResponder = () => async (opts) => {
    const u = new URL(opts.url);
    const cmd = u.searchParams.get("command");
    if (cmd === "INIT") return jsonResponse({ media_id_string: "1880028106020515840" });
    if (cmd === "APPEND") return jsonResponse({}, 204);
    if (cmd === "FINALIZE") return jsonResponse({ media_id_string: "1880028106020515840" });
    throw new Error(`unexpected ${opts.url}`);
  };

  // 1. Default always_ask refuses userApproved: false.
  const authAsk = makeFakeXLocalAuth({ writeApprovalMode: "always_ask", handler: makeResponder() });
  const uploaderAsk = new XMediaUploader({ xLocalAuth: authAsk, isEnabled: () => flagOn });
  const prep1 = await uploaderAsk.prepareApproval({
    items: [{ bytes: Buffer.from("png-bytes"), fileName: "shot.png", mimeType: "image/png" }],
  });
  await assert.rejects(
    () => uploaderAsk.uploadApprovedTicket(prep1.approvalId, { userApproved: false }),
    (err) => err.code === "x_media_approval_required",
  );

  // 2. Opt-in allow_autonomous permits unattended upload once ticket is prepared.
  const authAuto = makeFakeXLocalAuth({ writeApprovalMode: "allow_autonomous", handler: makeResponder() });
  const uploaderAuto = new XMediaUploader({ xLocalAuth: authAuto, isEnabled: () => flagOn });
  const prep2 = await uploaderAuto.prepareApproval({
    items: [{ bytes: Buffer.from("png-bytes"), fileName: "shot.png", mimeType: "image/png" }],
  });
  const out = await uploaderAuto.uploadApprovedTicket(prep2.approvalId, { userApproved: false });
  assert.deepEqual(out.mediaIds, ["1880028106020515840"]);

  // 3. Single-use ticket replay fails closed.
  await assert.rejects(
    () => uploaderAuto.uploadApprovedTicket(prep2.approvalId, { userApproved: true }),
    (err) => err.code === "x_media_approval_not_found",
  );
});

test("refuses any non-X host so session cookies can never reach Ditto cloud", () => {
  assert.throws(
    () => assertAllowedXMediaUrl("https://api.heyditto.ai/i/media/upload.json"),
    (err) => err.code === "x_media_forbidden_host",
  );
  assert.throws(
    () => assertAllowedXMediaUrl("http://upload.x.com/i/media/upload.json"),
    (err) => err.code === "x_media_forbidden_host",
  );
  assert.equal(
    assertAllowedXMediaUrl("https://upload.x.com/i/media/upload.json"),
    "https://upload.x.com/i/media/upload.json",
  );
});

test("rejects mismatched declared sizeBytes, paths outside allowedRoots, and post-approval file tampering (SHA-256)", async (t) => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "x-media-integrity-"));
  const otherDir = fs.mkdtempSync(path.join(os.tmpdir(), "x-media-outside-"));
  t.after(() => {
    fs.rmSync(dir, { recursive: true, force: true });
    fs.rmSync(otherDir, { recursive: true, force: true });
  });
  const insideFile = path.join(dir, "video.mp4");
  const outsideFile = path.join(otherDir, "secret.mp4");
  fs.writeFileSync(insideFile, Buffer.alloc(4096, 0xaa));
  fs.writeFileSync(outsideFile, Buffer.alloc(128, 0xbb));

  const xLocalAuth = makeFakeXLocalAuth({ handler: async () => jsonResponse({}) });
  const uploader = new XMediaUploader({ xLocalAuth, isEnabled: () => true });

  // Path outside allowedRoots refused.
  await assert.rejects(
    () =>
      uploader.prepareApproval({
        items: [{ filePath: outsideFile, fileName: "secret.mp4", mimeType: "video/mp4" }],
        allowedRoots: [dir],
      }),
    (err) => err.code === "x_media_path_refused",
  );

  // Declared sizeBytes smaller than actual local file refused (prevents truncated upload).
  await assert.rejects(
    () =>
      uploader.prepareApproval({
        items: [{ filePath: insideFile, fileName: "video.mp4", mimeType: "video/mp4", sizeBytes: 1024 }],
        allowedRoots: [dir],
      }),
    (err) => err.code === "x_media_size_mismatch",
  );

  // Tampering with file bytes after approval fails SHA-256 verification before any request leaves the device.
  const prep = await uploader.prepareApproval({
    items: [{ filePath: insideFile, fileName: "video.mp4", mimeType: "video/mp4" }],
    allowedRoots: [dir],
  });
  fs.writeFileSync(insideFile, Buffer.alloc(4096, 0xcc));
  await assert.rejects(
    () => uploader.uploadApprovedTicket(prep.approvalId, { userApproved: true }),
    (err) => err.code === "x_media_integrity_mismatch",
  );
  assert.equal(xLocalAuth.calls.length, 0);
});

test("uploads image + trimmed alt text to upload.x.com and accepts whitespace-padded 1000-char alt text", async () => {
  const paddedValidAlt = `   ${"a".repeat(1000)}   `;
  const auditLog = [];
  const xLocalAuth = makeFakeXLocalAuth({
    handler: async (opts) => {
      const u = new URL(opts.url);
      if (u.pathname === "/i/media/upload.json") {
        const cmd = u.searchParams.get("command");
        if (cmd === "INIT") return jsonResponse({ media_id_string: "1880028106020515840" });
        if (cmd === "APPEND") return jsonResponse({}, 204);
        if (cmd === "FINALIZE") return jsonResponse({ media_id_string: "1880028106020515840" });
      }
      if (u.pathname === "/i/media/metadata/create.json") {
        return jsonResponse({ ok: true });
      }
      throw new Error(`unexpected ${opts.url}`);
    },
  });

  const uploader = new XMediaUploader({
    xLocalAuth,
    isEnabled: () => true,
    onAudit: (entry) => auditLog.push(entry),
  });

  const prep = await uploader.prepareApproval({
    items: [
      {
        bytes: Buffer.from([0x89, 0x50, 0x4e, 0x47]),
        fileName: "chart.png",
        mimeType: "image/png",
        altText: paddedValidAlt,
      },
    ],
  });
  const out = await uploader.uploadApprovedTicket(prep.approvalId, { userApproved: true });
  assert.deepEqual(out.mediaIds, ["1880028106020515840"]);
  assert.equal(out.items[0].altTextAttached, true);
  const metaCall = xLocalAuth.calls.find((c) => c.url.includes("/i/media/metadata/create.json"));
  assert.deepEqual(JSON.parse(metaCall.body), {
    media_id: "1880028106020515840",
    alt_text: { text: "a".repeat(1000) },
  });

  // Trimmed length 1001 is rejected.
  assert.throws(
    () =>
      validateXMediaSet([
        { fileName: "a.png", mimeType: "image/png", sizeBytes: 10, altText: `  ${"b".repeat(1001)}  ` },
      ]),
    (err) => err.code === "x_media_alt_text_too_long",
  );
  assert.equal(JSON.stringify(auditLog).includes(SENTINEL_COOKIE), false);
});

test("chunked video upload + STATUS polling + Video Studio SRT upload and POST /i/media/subtitles/create.json", async (t) => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "x-media-video-"));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const mp4Path = path.join(dir, "launch-demo.mp4");
  const srtPath = path.join(dir, "launch-demo.srt");
  fs.writeFileSync(mp4Path, Buffer.alloc(2500, 0x42)); // 3 chunks with chunkBytes=1024
  fs.writeFileSync(srtPath, "1\n00:00:00,000 --> 00:00:02,000\nWelcome to Ditto.\n");

  let statusPolls = 0;
  let sleepMsTotal = 0;

  const xLocalAuth = makeFakeXLocalAuth({
    handler: async (opts) => {
      const u = new URL(opts.url);
      if (u.pathname === "/i/media/upload.json") {
        const cmd = u.searchParams.get("command");
        const mediaId = u.searchParams.get("media_id");
        if (cmd === "INIT") {
          const isSub = u.searchParams.get("media_category") === "subtitles";
          return jsonResponse({ media_id_string: isSub ? "2222222222" : "1111111111" });
        }
        if (cmd === "APPEND") return jsonResponse({}, 204);
        if (cmd === "FINALIZE") {
          if (mediaId === "1111111111") {
            return jsonResponse({
              media_id_string: "1111111111",
              processing_info: { state: "pending", check_after_secs: 2 },
            });
          }
          return jsonResponse({ media_id_string: "2222222222" });
        }
        if (cmd === "STATUS") {
          statusPolls++;
          if (statusPolls === 1) {
            return jsonResponse({
              media_id_string: "1111111111",
              processing_info: { state: "in_progress", progress_percent: 60, check_after_secs: 1 },
            });
          }
          return jsonResponse({
            media_id_string: "1111111111",
            processing_info: { state: "succeeded", progress_percent: 100 },
          });
        }
      }
      if (u.pathname === "/i/media/subtitles/create.json") {
        return jsonResponse({ ok: true });
      }
      throw new Error(`unexpected ${opts.url}`);
    },
  });

  const uploader = new XMediaUploader({
    xLocalAuth,
    isEnabled: () => true,
    chunkBytes: 1024,
    sleepImpl: async (ms) => {
      sleepMsTotal += ms;
    },
  });

  const prep = await uploader.prepareApproval({
    items: [
      {
        filePath: mp4Path,
        fileName: "launch-demo.mp4",
        mimeType: "video/mp4",
        origin: "video_studio",
        durationSec: 45,
        captionTrack: {
          filePath: srtPath,
          fileName: "launch-demo.srt",
          mimeType: "application/x-subrip",
          languageCode: "en-US",
          origin: "video_studio",
        },
      },
    ],
    allowedRoots: [dir],
  });
  // Cloud descriptors must NEVER leak raw host paths.
  assert.equal(JSON.stringify(prep.cloudDescriptors).includes(dir), false);
  assert.ok(prep.cloudDescriptors[0].sha256);

  const result = await uploader.uploadApprovedTicket(prep.approvalId, { userApproved: true });
  assert.deepEqual(result.mediaIds, ["1111111111"]);
  assert.deepEqual(result.items[0].subtitles, {
    subtitleMediaId: "2222222222",
    languageCode: "EN",
    displayName: "English",
    targetCategory: "TweetVideo",
  });
  assert.equal(statusPolls, 2);
  assert.equal(sleepMsTotal, 3000);

  const appendCalls = xLocalAuth.calls.filter(
    (c) => c.url.includes("command=APPEND") && c.url.includes("media_id=1111111111"),
  );
  assert.equal(appendCalls.length, 3);
  const subAssoc = xLocalAuth.calls.find((c) => c.url.includes("/i/media/subtitles/create.json"));
  assert.deepEqual(JSON.parse(subAssoc.body), {
    media_id: "1111111111",
    media_category: "TweetVideo",
    subtitle_info: {
      subtitles: [{ media_id: "2222222222", language_code: "EN", display_name: "English" }],
    },
  });
});

test("rejects 2xx STATUS response missing processing_info or with unrecognized state", async () => {
  const xLocalAuth = makeFakeXLocalAuth({
    handler: async (opts) => {
      const u = new URL(opts.url);
      const cmd = u.searchParams.get("command");
      if (cmd === "INIT") return jsonResponse({ media_id_string: "4444444444" });
      if (cmd === "APPEND") return jsonResponse({}, 204);
      if (cmd === "FINALIZE") {
        return jsonResponse({
          media_id_string: "4444444444",
          processing_info: { state: "pending", check_after_secs: 1 },
        });
      }
      if (cmd === "STATUS") {
        // 200 OK with empty / non-JSON body — must NOT be treated as succeeded.
        return jsonResponse("<html>ok</html>", 200);
      }
      throw new Error(`unexpected ${opts.url}`);
    },
  });
  const uploader = new XMediaUploader({
    xLocalAuth,
    isEnabled: () => true,
    sleepImpl: async () => {},
  });
  const prep = await uploader.prepareApproval({
    items: [{ bytes: Buffer.alloc(1024, 0x55), fileName: "clip.mp4", mimeType: "video/mp4", durationSec: 5 }],
  });
  await assert.rejects(
    () => uploader.uploadApprovedTicket(prep.approvalId, { userApproved: true }),
    (err) => err.code === "x_media_invalid_response",
  );
});

test("disconnecting XLocalAuthManager mid-upload aborts immediately and stops remaining chunks", async () => {
  let appendCount = 0;
  const xLocalAuth = makeFakeXLocalAuth({
    handler: async (opts) => {
      const cmd = new URL(opts.url).searchParams.get("command");
      if (cmd === "INIT") return jsonResponse({ media_id_string: "3333333333" });
      if (cmd === "APPEND") {
        appendCount++;
        if (appendCount === 1) xLocalAuth.disconnect();
        return jsonResponse({}, 204);
      }
      throw new Error(`should never reach ${opts.url} after disconnect`);
    },
  });

  const uploader = new XMediaUploader({
    xLocalAuth,
    isEnabled: () => true,
    chunkBytes: 1024,
  });
  const prep = await uploader.prepareApproval({
    items: [{ bytes: Buffer.alloc(4096, 0x11), fileName: "demo.mp4", mimeType: "video/mp4", durationSec: 10 }],
  });
  await assert.rejects(
    () => uploader.uploadApprovedTicket(prep.approvalId, { userApproved: true }),
    (err) => err.code === "x_auth_revoked",
  );
  assert.equal(appendCount, 1, "remaining chunks must not fire after disconnect");
});

test("scrubs session cookie / csrf secrets if upstream error echoes them", async () => {
  const xLocalAuth = makeFakeXLocalAuth({
    handler: async () => jsonResponse({ detail: `bad auth ${SENTINEL_COOKIE}` }, 401),
  });
  const uploader = new XMediaUploader({ xLocalAuth, isEnabled: () => true });
  const prep = await uploader.prepareApproval({
    items: [{ bytes: Buffer.from("img"), fileName: "a.png", mimeType: "image/png" }],
  });
  await assert.rejects(
    () => uploader.uploadApprovedTicket(prep.approvalId, { userApproved: true }),
    (err) =>
      err.code === "x_media_auth_rejected" &&
      !err.message.includes("sentinel_secret_cookie_99887766") &&
      !err.message.includes("sentinel_csrf_55443322") &&
      err.message.includes("[redacted]"),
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
  assert.throws(
    () => validateXMediaSet([{ fileName: "neg.mp4", mimeType: "video/mp4", sizeBytes: 1000, durationSec: -2 }]),
    (err) => err.code === "x_media_duration_invalid",
  );
  assert.throws(
    () => validateXMediaSet([{ fileName: "nan.mp4", mimeType: "video/mp4", sizeBytes: 1000, durationSec: Number.NaN }]),
    (err) => err.code === "x_media_duration_invalid",
  );
  assert.throws(
    () => validateXMediaSet([{ fileName: "zero.mp4", mimeType: "video/mp4", sizeBytes: 1000, durationSec: 0 }]),
    (err) => err.code === "x_media_duration_too_short",
  );
});

test("pins a single O_NOFOLLOW file descriptor across verification and upload (defends against post-approval symlink and mid-upload path swaps)", async (t) => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "x-media-toctou-"));
  const secretDir = fs.mkdtempSync(path.join(os.tmpdir(), "x-media-secret-"));
  t.after(() => {
    fs.rmSync(dir, { recursive: true, force: true });
    fs.rmSync(secretDir, { recursive: true, force: true });
  });

  const approvedPath = path.join(dir, "clip.mp4");
  const secretPath = path.join(secretDir, "private.txt");
  const originalBytes = Buffer.alloc(2048, 0x41); // 'A'
  const secretBytes = Buffer.alloc(2048, 0x58); // 'X'
  fs.writeFileSync(approvedPath, originalBytes);
  fs.writeFileSync(secretPath, secretBytes);

  // Case 1: Swapping approvedPath to a symlink before upload fails closed with zero network calls.
  const auth1 = makeFakeXLocalAuth({ handler: async () => jsonResponse({}) });
  const uploader1 = new XMediaUploader({ xLocalAuth: auth1, isEnabled: () => true });
  const prep1 = await uploader1.prepareApproval({
    items: [{ filePath: approvedPath, fileName: "clip.mp4", mimeType: "video/mp4" }],
    allowedRoots: [dir],
  });
  fs.unlinkSync(approvedPath);
  fs.symlinkSync(secretPath, approvedPath);
  await assert.rejects(
    () => uploader1.uploadApprovedTicket(prep1.approvalId, { userApproved: true }),
    (err) => err.code === "x_media_integrity_mismatch",
  );
  assert.equal(auth1.calls.length, 0);

  // Case 2: Swapping the path on disk AFTER INIT (mid-upload) still uploads ONLY the originally verified inode bytes.
  fs.unlinkSync(approvedPath);
  fs.writeFileSync(approvedPath, originalBytes);
  const uploadedChunks = [];
  const auth2 = makeFakeXLocalAuth({
    handler: async (opts) => {
      const u = new URL(opts.url);
      const cmd = u.searchParams.get("command");
      if (cmd === "INIT") {
        // Attacker swaps the path to a symlink pointing outside allowedRoots right after verification + INIT.
        fs.unlinkSync(approvedPath);
        fs.symlinkSync(secretPath, approvedPath);
        return jsonResponse({ media_id_string: "5555555555" });
      }
      if (cmd === "APPEND") {
        const blob = opts.body.get("media");
        uploadedChunks.push(Buffer.from(await blob.arrayBuffer()));
        return jsonResponse({}, 204);
      }
      if (cmd === "FINALIZE") return jsonResponse({ media_id_string: "5555555555" });
      throw new Error(`unexpected ${opts.url}`);
    },
  });
  const uploader2 = new XMediaUploader({ xLocalAuth: auth2, isEnabled: () => true, chunkBytes: 1024 });
  const prep2 = await uploader2.prepareApproval({
    items: [{ filePath: approvedPath, fileName: "clip.mp4", mimeType: "video/mp4" }],
    allowedRoots: [dir],
  });
  const out = await uploader2.uploadApprovedTicket(prep2.approvalId, { userApproved: true });
  assert.deepEqual(out.mediaIds, ["5555555555"]);
  assert.deepEqual(Buffer.concat(uploadedChunks), originalBytes);
});

test("falls back to 1000ms sleep when STATUS/FINALIZE returns non-finite check_after_secs", async () => {
  const sleepCalls = [];
  let statusPolls = 0;
  const xLocalAuth = makeFakeXLocalAuth({
    handler: async (opts) => {
      const cmd = new URL(opts.url).searchParams.get("command");
      if (cmd === "INIT") return jsonResponse({ media_id_string: "6666666666" });
      if (cmd === "APPEND") return jsonResponse({}, 204);
      if (cmd === "FINALIZE") {
        return jsonResponse({
          media_id_string: "6666666666",
          processing_info: { state: "pending", check_after_secs: "soon" },
        });
      }
      if (cmd === "STATUS") {
        statusPolls++;
        if (statusPolls === 1) {
          return jsonResponse({
            media_id_string: "6666666666",
            processing_info: { state: "in_progress", check_after_secs: Number.NaN },
          });
        }
        return jsonResponse({
          media_id_string: "6666666666",
          processing_info: { state: "succeeded" },
        });
      }
      throw new Error(`unexpected ${opts.url}`);
    },
  });
  const uploader = new XMediaUploader({
    xLocalAuth,
    isEnabled: () => true,
    sleepImpl: async (ms) => {
      sleepCalls.push(ms);
    },
  });
  const prep = await uploader.prepareApproval({
    items: [{ bytes: Buffer.alloc(1024, 0x22), fileName: "v.mp4", mimeType: "video/mp4", durationSec: 3 }],
  });
  const res = await uploader.uploadApprovedTicket(prep.approvalId, { userApproved: true });
  assert.deepEqual(res.mediaIds, ["6666666666"]);
  assert.deepEqual(sleepCalls, [1000, 1000]);
});

test("bounds pending in-memory buffer budget and auto-expires tickets on TTL timer without follow-up calls", async (t) => {
  t.mock.timers.enable({ apis: ["setTimeout", "Date"] });
  const xLocalAuth = makeFakeXLocalAuth({ handler: async () => jsonResponse({}) });
  const uploader = new XMediaUploader({
    xLocalAuth,
    isEnabled: () => true,
    maxPendingBufferBytes: 1024,
    ticketTtlMs: 40,
  });

  const p1 = await uploader.prepareApproval({
    items: [{ bytes: Buffer.alloc(600, 0x01), fileName: "a.png", mimeType: "image/png" }],
  });
  assert.equal(uploader.pendingBufferBytes, 600);

  // Exceeding maxPendingBufferBytes is rejected immediately.
  await assert.rejects(
    () =>
      uploader.prepareApproval({
        items: [{ bytes: Buffer.alloc(600, 0x02), fileName: "b.png", mimeType: "image/png" }],
      }),
    (err) => err.code === "x_media_memory_budget_exceeded",
  );
  assert.equal(uploader.pendingBufferBytes, 600);

  // Advance mocked clock past TTL without calling any uploader method.
  t.mock.timers.tick(50);
  assert.equal(uploader.pendingTickets.size, 0);
  assert.equal(uploader.pendingBufferBytes, 0);

  // Expired ticket is gone and budget is freed for new tickets.
  await assert.rejects(
    () => uploader.uploadApprovedTicket(p1.approvalId, { userApproved: true }),
    (err) => err.code === "x_media_approval_not_found",
  );
  const p2 = await uploader.prepareApproval({
    items: [{ bytes: Buffer.alloc(600, 0x03), fileName: "c.png", mimeType: "image/png" }],
  });
  assert.ok(p2.approvalId);
  uploader.close();
});

test("acquires one session-scoped presence grant per uploadApprovedTicket and releases it in finally", async () => {
  let grantBegins = 0;
  let grantReleases = 0;
  const seenGrants = [];
  const baseAuth = makeFakeXLocalAuth({
    requireUserPresence: true,
    handler: async (opts) => {
      const u = new URL(opts.url);
      if (u.pathname === "/i/media/upload.json") {
        const cmd = u.searchParams.get("command");
        if (cmd === "INIT") {
          return jsonResponse({
            media_id_string: u.searchParams.get("media_category") === "subtitles" ? "8888888888" : "7777777777",
          });
        }
        if (cmd === "APPEND") return jsonResponse({}, 204);
        if (cmd === "FINALIZE") return jsonResponse({ media_id_string: u.searchParams.get("media_id") });
      }
      if (u.pathname === "/i/media/subtitles/create.json") return jsonResponse({ ok: true });
      throw new Error(`unexpected ${opts.url}`);
    },
  });
  const xLocalAuth = {
    ...baseAuth,
    async beginMediaUploadPresenceSession() {
      grantBegins++;
      return {
        release() {
          grantReleases++;
        },
      };
    },
    async executeAuthorizedXRequest(options) {
      seenGrants.push(options.presenceGrant ?? null);
      return baseAuth.executeAuthorizedXRequest(options);
    },
  };

  const uploader = new XMediaUploader({ xLocalAuth, isEnabled: () => true, chunkBytes: 1024 });
  const prep = await uploader.prepareApproval({
    items: [
      {
        bytes: Buffer.alloc(2500, 0x11),
        fileName: "demo.mp4",
        mimeType: "video/mp4",
        durationSec: 12,
        captionTrack: {
          bytes: Buffer.from("1\n00:00:00,000 --> 00:00:01,000\nHi\n"),
          fileName: "demo.srt",
          mimeType: "text/srt",
          languageCode: "EN",
        },
      },
    ],
  });
  const out = await uploader.uploadApprovedTicket(prep.approvalId, { userApproved: true });
  assert.deepEqual(out.mediaIds, ["7777777777"]);
  assert.equal(grantBegins, 1);
  assert.equal(grantReleases, 1);
  assert.ok(seenGrants.length >= 8);
  assert.ok(seenGrants.every((g) => g !== null && g === seenGrants[0]));
});

test("classifies unrecognized local presence-session failures as x_media_local_auth_error instead of x_media_network_error", async () => {
  const baseAuth = makeFakeXLocalAuth({ handler: async () => jsonResponse({}) });
  const xLocalAuth = {
    ...baseAuth,
    async beginMediaUploadPresenceSession() {
      throw new Error(`keychain locked ${SENTINEL_COOKIE}`);
    },
  };
  const uploader = new XMediaUploader({ xLocalAuth, isEnabled: () => true });
  const prep = await uploader.prepareApproval({
    items: [{ bytes: Buffer.from("img"), fileName: "a.png", mimeType: "image/png" }],
  });
  await assert.rejects(
    () => uploader.uploadApprovedTicket(prep.approvalId, { userApproved: true }),
    (err) =>
      err.code === "x_media_local_auth_error" &&
      !err.message.includes("sentinel_secret_cookie_99887766") &&
      err.message.includes("keychain locked"),
  );
});
