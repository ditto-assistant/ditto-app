"use strict";

const { describe, it } = require("node:test");
const assert = require("node:assert/strict");

const {
  SOCIAL_ISSUE_CODES,
  SocialAdapterError,
  SocialBrowserAdapterRegistry,
  XBrowserAdapter,
  YouTubeStudioBrowserAdapter,
  buildXReadBackExpression,
  buildYtFillDetailsExpression,
  YT_READBACK_EXPRESSION,
  createStateMachine,
  extractXStatusId,
  extractYouTubeVideoId,
  sanitizeUrlForIssue,
} = require("../src/social-browser-adapters.cjs");

describe("SocialBrowserAdapterRegistry and helpers", () => {
  it("lists and returns built-in X and YouTube Studio adapters", () => {
    const registry = new SocialBrowserAdapterRegistry({
      pollIntervalMs: 1,
      stepTimeoutMs: 200,
      publishTimeoutMs: 200,
    });
    assert.deepEqual(registry.listPlatforms().sort(), ["x", "youtube"]);
    assert.ok(registry.get("x") instanceof XBrowserAdapter);
    assert.ok(registry.get("YOUTUBE") instanceof YouTubeStudioBrowserAdapter);
    assert.equal(registry.get("unknown"), null);
  });

  it("strips query tokens from browsingIssue URLs and rejects invalid state transitions", () => {
    assert.equal(
      sanitizeUrlForIssue("https://x.com/i/flow/challenge?token=secret123#frag"),
      "https://x.com/i/flow/challenge",
    );
    assert.equal(extractXStatusId("https://x.com/heydittoai/status/1899999999999"), "1899999999999");
    assert.equal(extractYouTubeVideoId("https://youtu.be/dQw4w9WgXcQ?si=abc"), "dQw4w9WgXcQ");
    assert.equal(extractYouTubeVideoId("https://www.youtube.com/watch?v=dQw4w9WgXcQ&t=5"), "dQw4w9WgXcQ");

    const fsm = createStateMachine({ idle: ["ready"], ready: [] }, "idle");
    assert.throws(
      () => fsm.transition("done", { platform: "x", url: "https://x.com/home" }),
      (err) => err instanceof SocialAdapterError && err.code === SOCIAL_ISSUE_CODES.STATE_MISMATCH,
    );
  });
});

describe("XBrowserAdapter", () => {
  it("publishes a post with media, tracks state transitions, and verifies read-back permalink", async () => {
    const events = [];
    const uploaded = [];
    const inserted = [];
    const session = {
      async navigate(url) {
        events.push(`nav:${url}`);
      },
      async setFileInputFiles(selector, files) {
        uploaded.push({ selector, files });
      },
      async insertText(text) {
        inserted.push(text);
      },
      async evaluate(expr) {
        if (expr.includes("AppTabBar_Profile_Link")) {
          return {
            signedIn: true,
            handle: "heydittoai",
            currentUrl: "https://x.com/compose/post",
            hasCaptcha: false,
            hasChallenge: false,
            hasPasswordInput: false,
            onLoginPage: false,
            isRateLimited: false,
          };
        }
        if (expr.includes("box.focus()")) {
          return { status: "focused", currentUrl: "https://x.com/compose/post" };
        }
        if (expr.includes("tweetButtonInline")) {
          events.push("click_post");
          return { status: "clicked", currentUrl: "https://x.com/compose/post" };
        }
        if (expr.includes('article[data-testid="tweet"]')) {
          return {
            status: "published",
            postUrl: "https://x.com/heydittoai/status/1900123456789",
            currentUrl: "https://x.com/home",
          };
        }
        return {};
      },
    };

    const adapter = new XBrowserAdapter({
      pollIntervalMs: 1,
      stepTimeoutMs: 200,
      publishTimeoutMs: 200,
      now: () => 1_760_000_000_000,
    });

    const result = await adapter.publishPost(session, {
      text: "Hello from Ditto Browser",
      mediaPaths: ["/tmp/demo.png"],
      expectedHandle: "@heydittoai",
      onBeforeSubmit: () => events.push("before_submit"),
    });

    assert.equal(result.platform, "x");
    assert.equal(result.postId, "1900123456789");
    assert.equal(result.postUrl, "https://x.com/heydittoai/status/1900123456789");
    assert.equal(result.readBackVerified, true);
    assert.deepEqual(uploaded[0].files, ["/tmp/demo.png"]);
    assert.deepEqual(inserted, ["Hello from Ditto Browser"]);
    assert.deepEqual(events, [
      "nav:https://x.com/compose/post",
      "before_submit",
      "click_post",
    ]);
    assert.deepEqual(result.stateTransitions, [
      "idle",
      "session_verified",
      "composer_ready",
      "media_attached",
      "text_filled",
      "submitting",
      "verified_published",
    ]);
  });

  it("blocks signup paths, external hosts, CAPTCHA challenges, and 429 rate limits with structured browsingIssue", async () => {
    const adapter = new XBrowserAdapter({
      pollIntervalMs: 1,
      stepTimeoutMs: 50,
      publishTimeoutMs: 50,
    });
    const noopSession = {
      async navigate() {},
      async insertText() {},
      async setFileInputFiles() {},
      async evaluate() {
        return {};
      },
    };

    await assert.rejects(
      () =>
        adapter.publishPost(noopSession, {
          text: "blocked",
          replyToUrl: "https://x.com/i/flow/signup",
        }),
      (err) =>
        err instanceof SocialAdapterError &&
        err.code === SOCIAL_ISSUE_CODES.FORBIDDEN_PATH &&
        err.browsingIssue.requiresHumanTakeover === true,
    );

    await assert.rejects(
      () =>
        adapter.publishPost(noopSession, {
          text: "blocked",
          replyToUrl: "https://evil.example/compose",
        }),
      (err) => err instanceof SocialAdapterError && err.code === "disallowed_host",
    );

    // CAPTCHA pauses for human takeover with query-stripped URL
    const captchaSession = {
      ...noopSession,
      async evaluate() {
        return {
          signedIn: false,
          handle: "",
          currentUrl: "https://x.com/account/access?secret=tok",
          hasCaptcha: true,
          hasChallenge: false,
          hasPasswordInput: false,
          onLoginPage: false,
          isRateLimited: false,
        };
      },
    };
    await assert.rejects(
      () => adapter.publishPost(captchaSession, { text: "hello" }),
      (err) =>
        err instanceof SocialAdapterError &&
        err.code === SOCIAL_ISSUE_CODES.CAPTCHA_REQUIRED &&
        err.browsingIssue.requiresHumanTakeover === true &&
        err.browsingIssue.retryable === false &&
        err.browsingIssue.url === "https://x.com/account/access",
    );

    // Rate limit emits retryable browsingIssue
    const rlSession = {
      ...noopSession,
      async evaluate() {
        return {
          signedIn: false,
          handle: "",
          currentUrl: "https://x.com/compose/post",
          hasCaptcha: false,
          hasChallenge: false,
          hasPasswordInput: false,
          onLoginPage: false,
          isRateLimited: true,
        };
      },
    };
    await assert.rejects(
      () => adapter.publishPost(rlSession, { text: "hello" }),
      (err) =>
        err instanceof SocialAdapterError &&
        err.code === SOCIAL_ISSUE_CODES.RATE_LIMITED &&
        err.browsingIssue.retryable === true,
    );
  });

  it("releases dispatch mark when Post button is never clicked and retains it on transport error", async () => {
    let clock = 1_000;
    const makeSession = (postMode) => ({
      async navigate() {},
      async insertText() {},
      async evaluate(expr) {
        if (expr.includes("AppTabBar_Profile_Link")) {
          return { signedIn: true, handle: "heydittoai", currentUrl: "https://x.com/compose/post" };
        }
        if (expr.includes("box.focus()")) {
          return { status: "focused", currentUrl: "https://x.com/compose/post" };
        }
        if (expr.includes("tweetButtonInline")) {
          if (postMode === "missing") {
            clock += 30;
            return { status: "not_found", currentUrl: "https://x.com/compose/post" };
          }
          throw new Error("CDP pipe closed after click");
        }
        return {};
      },
    });

    const adapter = new XBrowserAdapter({
      pollIntervalMs: 1,
      stepTimeoutMs: 50,
      publishTimeoutMs: 50,
      now: () => clock,
    });

    let releasedMissing = false;
    await assert.rejects(
      () =>
        adapter.publishPost(makeSession("missing"), {
          text: "missing button",
          onSubmitNotClicked: () => {
            releasedMissing = true;
          },
        }),
      (err) => err instanceof SocialAdapterError && err.code === "composer_unavailable",
    );
    assert.equal(releasedMissing, true);

    clock = 1_000;
    let releasedLost = false;
    await assert.rejects(
      () =>
        adapter.publishPost(makeSession("throw"), {
          text: "lost reply",
          onSubmitNotClicked: () => {
            releasedLost = true;
          },
        }),
      /CDP pipe closed/,
    );
    assert.equal(releasedLost, false);
  });
});

describe("YouTubeStudioBrowserAdapter", () => {
  it("uploads a video through locale-independent Studio selectors and verifies canonical videoUrl", async () => {
    let openCalls = 0;
    let visCalls = 0;
    const uploaded = [];
    const events = [];

    const session = {
      async navigate(url) {
        events.push(`nav:${url}`);
      },
      async setFileInputFiles(selector, files) {
        uploaded.push({ selector, files });
      },
      async evaluate(expr) {
        if (expr.includes("ytcp-header")) {
          return {
            signedIn: true,
            channelId: "UC1234567890abcd",
            currentUrl: "https://studio.youtube.com/channel/UC1234567890abcd",
          };
        }
        if (expr.includes("ytcp-uploads-file-picker")) {
          openCalls += 1;
          return openCalls === 1 ? "clicked_upload" : "input_ready";
        }
        if (expr.includes("#title-textarea")) {
          return { status: "filled" };
        }
        if (expr.includes("tp-yt-paper-radio-button[name=")) {
          visCalls += 1;
          return visCalls === 1 ? { status: "advanced_step" } : { status: "selected" };
        }
        if (expr.includes("#done-button")) {
          events.push("click_done");
          return { status: "clicked", currentUrl: "https://studio.youtube.com/channel/UC1234567890abcd" };
        }
        if (expr.includes("ytcp-video-share-dialog")) {
          return {
            status: "published",
            videoUrl: "https://youtu.be/AbCdEf12345",
            currentUrl: "https://studio.youtube.com/channel/UC1234567890abcd",
          };
        }
        return {};
      },
    };

    const adapter = new YouTubeStudioBrowserAdapter({
      pollIntervalMs: 1,
      stepTimeoutMs: 200,
      publishTimeoutMs: 200,
      now: () => 1_760_000_000_000,
    });

    const result = await adapter.uploadAndPublish(session, {
      videoPath: "/tmp/launch.mp4",
      title: "Ditto Browser Launch",
      description: "Demo video",
      visibility: "UNLISTED",
      expectedChannelId: "UC1234567890abcd",
      onBeforePublish: () => events.push("before_publish"),
    });

    assert.equal(result.platform, "youtube");
    assert.equal(result.videoId, "AbCdEf12345");
    assert.equal(result.videoUrl, "https://www.youtube.com/watch?v=AbCdEf12345");
    assert.equal(result.visibility, "UNLISTED");
    assert.equal(result.readBackVerified, true);
    assert.deepEqual(uploaded[0].files, ["/tmp/launch.mp4"]);
    assert.deepEqual(events, [
      "nav:https://studio.youtube.com/",
      "before_publish",
      "click_done",
    ]);
    assert.deepEqual(result.stateTransitions, [
      "idle",
      "session_verified",
      "upload_dialog_open",
      "video_attached",
      "details_filled",
      "visibility_set",
      "submitting",
      "verified_published",
    ]);
  });

  it("refuses channel mismatch and halts cleanly on CAPTCHA or state mismatch before publish", async () => {
    const adapter = new YouTubeStudioBrowserAdapter({
      pollIntervalMs: 1,
      stepTimeoutMs: 100,
      publishTimeoutMs: 100,
    });

    const wrongChannelSession = {
      async navigate() {},
      async setFileInputFiles() {},
      async evaluate() {
        return {
          signedIn: true,
          channelId: "UCotherchannel999",
          currentUrl: "https://studio.youtube.com/channel/UCotherchannel999",
        };
      },
    };

    await assert.rejects(
      () =>
        adapter.uploadAndPublish(wrongChannelSession, {
          videoPath: "/tmp/launch.mp4",
          title: "Launch",
          expectedChannelId: "UC1234567890abcd",
        }),
      (err) => err instanceof SocialAdapterError && err.code === SOCIAL_ISSUE_CODES.ACCOUNT_MISMATCH,
    );

    let released = false;
    const stateMismatchSession = {
      async navigate() {},
      async setFileInputFiles() {},
      async evaluate(expr) {
        if (expr.includes("ytcp-header")) {
          return { signedIn: true, channelId: "UC1234567890abcd", currentUrl: "https://studio.youtube.com/" };
        }
        if (expr.includes("ytcp-uploads-file-picker")) return "input_ready";
        if (expr.includes("#title-textarea")) return { status: "filled" };
        if (expr.includes("tp-yt-paper-radio-button[name=")) return { status: "selected" };
        if (expr.includes("#done-button")) return { status: "state_mismatch", currentUrl: "https://studio.youtube.com/" };
        return {};
      },
    };

    await assert.rejects(
      () =>
        adapter.uploadAndPublish(stateMismatchSession, {
          videoPath: "/tmp/launch.mp4",
          title: "Launch",
          onPublishNotClicked: () => {
            released = true;
          },
        }),
      (err) => err instanceof SocialAdapterError && err.code === SOCIAL_ISSUE_CODES.STATE_MISMATCH,
    );
    assert.equal(released, true);
  });

  it("guards media-only X read-back, YouTube scoped read-back, and missing description fields", () => {
    const mediaOnlyExpr = buildXReadBackExpression("");
    assert.ok(mediaOnlyExpr.includes("if (snippet)"));
    assert.ok(!mediaOnlyExpr.includes("!snippet ||"));

    const ytDetailsExpr = buildYtFillDetailsExpression("Launch Title", "Required description");
    assert.ok(ytDetailsExpr.includes('if (!descBox) return { status: "description_not_found" }'));

    assert.ok(YT_READBACK_EXPRESSION.includes("ytcp-video-share-dialog"));
    assert.ok(YT_READBACK_EXPRESSION.includes("ytcp-uploads-dialog a.ytcp-video-info"));
    assert.ok(!YT_READBACK_EXPRESSION.includes('document.querySelector(\'a[href*="youtu.be/"]'));
  });

  it("serializes concurrent X publishes sharing one session across adapter instances and recovers after error", async () => {
    const events = [];
    let releaseFirst;
    const firstGate = new Promise((resolve) => {
      releaseFirst = resolve;
    });
    let signalFirstEntered;
    const firstEntered = new Promise((resolve) => {
      signalFirstEntered = resolve;
    });
    let callIdx = 0;

    const sharedSession = {
      async navigate(url) {
        callIdx += 1;
        const id = callIdx;
        events.push(`nav:${id}:${url}`);
      },
      async insertText(text) {
        events.push(`text:${text}`);
      },
      async evaluate(expr) {
        if (expr.includes("AppTabBar_Profile_Link")) {
          return { signedIn: true, handle: "heydittoai", currentUrl: "https://x.com/compose/post" };
        }
        if (expr.includes("box.focus()")) {
          if (callIdx === 1) {
            signalFirstEntered();
            await firstGate;
            throw new Error("first publish aborted");
          }
          return { status: "focused", currentUrl: "https://x.com/compose/post" };
        }
        if (expr.includes("tweetButtonInline")) {
          return { status: "clicked", currentUrl: "https://x.com/compose/post" };
        }
        if (expr.includes('article[data-testid="tweet"]')) {
          return {
            status: "published",
            postUrl: "https://x.com/heydittoai/status/1900999999999",
            currentUrl: "https://x.com/home",
          };
        }
        return {};
      },
    };

    const adapterA = new XBrowserAdapter({ pollIntervalMs: 1, stepTimeoutMs: 200, publishTimeoutMs: 200 });
    const adapterB = new XBrowserAdapter({ pollIntervalMs: 1, stepTimeoutMs: 200, publishTimeoutMs: 200 });

    const first = adapterA.publishPost(sharedSession, { text: "First post" });
    const second = adapterB.publishPost(sharedSession, { text: "Second post" });

    await firstEntered;
    assert.deepEqual(events, ["nav:1:https://x.com/compose/post"]);

    releaseFirst();
    await assert.rejects(() => first, /first publish aborted/);
    const secondResult = await second;
    assert.equal(secondResult.postId, "1900999999999");
    assert.deepEqual(events, [
      "nav:1:https://x.com/compose/post",
      "nav:2:https://x.com/compose/post",
      "text:Second post",
    ]);
  });

  it("classifies mid-upload YouTube CAPTCHA challenges during details polling as human takeover", async () => {
    let probeCount = 0;
    const session = {
      async navigate() {},
      async setFileInputFiles() {},
      async evaluate(expr) {
        if (expr.includes("ytcp-header")) {
          probeCount += 1;
          if (probeCount >= 3) {
            return {
              signedIn: false,
              channelId: "",
              currentUrl: "https://studio.youtube.com/channel/UC1234567890abcd?tok=secret",
              hasCaptcha: true,
              hasChallenge: false,
              hasPasswordInput: false,
              onLoginPage: false,
              isRateLimited: false,
            };
          }
          return {
            signedIn: true,
            channelId: "UC1234567890abcd",
            currentUrl: "https://studio.youtube.com/channel/UC1234567890abcd",
          };
        }
        if (expr.includes("ytcp-uploads-file-picker")) return "input_ready";
        return { status: "not_found" };
      },
    };

    const adapter = new YouTubeStudioBrowserAdapter({
      pollIntervalMs: 1,
      stepTimeoutMs: 200,
      publishTimeoutMs: 200,
    });

    await assert.rejects(
      () =>
        adapter.uploadAndPublish(session, {
          videoPath: "/tmp/launch.mp4",
          title: "Mid-upload CAPTCHA",
        }),
      (err) =>
        err instanceof SocialAdapterError &&
        err.code === SOCIAL_ISSUE_CODES.CAPTCHA_REQUIRED &&
        err.browsingIssue.requiresHumanTakeover === true &&
        err.browsingIssue.url === "https://studio.youtube.com/channel/UC1234567890abcd",
    );
  });
});
