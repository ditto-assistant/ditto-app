"use strict";

const { URL } = require("node:url");
const { SiteSkillRegistry } = require("./browser-site-skills.cjs");

const SOCIAL_ISSUE_CODES = Object.freeze({
  CAPTCHA_REQUIRED: "captcha_required",
  CHALLENGE_REQUIRED: "challenge_required",
  LOGIN_REQUIRED: "login_required",
  RATE_LIMITED: "rate_limited",
  FORBIDDEN_PATH: "forbidden_path",
  STATE_MISMATCH: "state_mismatch",
  ACCOUNT_MISMATCH: "account_mismatch",
  PUBLISH_UNCERTAIN: "publish_uncertain",
  READBACK_UNVERIFIED: "readback_unverified",
});

const DEFAULT_POLL_INTERVAL_MS = 250;
const DEFAULT_STEP_TIMEOUT_MS = 20_000;
const DEFAULT_PUBLISH_TIMEOUT_MS = 45_000;

function sanitizeUrlForIssue(rawUrl) {
  if (typeof rawUrl !== "string" || !rawUrl.trim()) return "";
  try {
    const parsed = new URL(rawUrl.trim());
    return `${parsed.origin}${parsed.pathname}`;
  } catch {
    return "";
  }
}

class SocialAdapterError extends Error {
  constructor(code, message, browsingIssue = null) {
    super(message);
    this.name = "SocialAdapterError";
    this.code = code;
    if (browsingIssue) {
      this.browsingIssue = browsingIssue;
    }
  }
}

function throwIfAborted(signal) {
  if (signal && signal.aborted) {
    throw new SocialAdapterError("cancelled", "Social browser action aborted.");
  }
}

async function sleepAbortable(ms, signal) {
  throwIfAborted(signal);
  if (ms <= 0) return;
  await new Promise((resolve, reject) => {
    const onAbort = () => {
      clearTimeout(timer);
      reject(new SocialAdapterError("cancelled", "Social browser action aborted."));
    };
    const timer = setTimeout(() => {
      if (signal) signal.removeEventListener("abort", onAbort);
      resolve();
    }, ms);
    if (signal) signal.addEventListener("abort", onAbort, { once: true });
  });
}

function createStateMachine(validTransitions, initialState = "idle") {
  let current = initialState;
  const history = [initialState];
  return {
    get state() {
      return current;
    },
    get history() {
      return [...history];
    },
    transition(nextState, { platform, url = "" } = {}) {
      if (nextState === current) return current;
      const allowed = validTransitions[current];
      if (!allowed || !allowed.includes(nextState)) {
        throw new SocialAdapterError(
          SOCIAL_ISSUE_CODES.STATE_MISMATCH,
          `Invalid ${platform || "social"} composer state transition: ${current} -> ${nextState}.`,
          {
            platform: platform || "unknown",
            code: SOCIAL_ISSUE_CODES.STATE_MISMATCH,
            message: `Invalid state transition ${current} -> ${nextState}.`,
            url: sanitizeUrlForIssue(url),
            state: current,
            requiresHumanTakeover: false,
            retryable: false,
            detectedSignal: `${current}->${nextState}`,
          },
        );
      }
      current = nextState;
      history.push(nextState);
      return current;
    },
  };
}

function assertAllowedPlatformUrl(registry, skillId, rawUrl, state = "idle") {
  if (typeof rawUrl !== "string" || !rawUrl.trim()) {
    throw new SocialAdapterError("disallowed_host", `Invalid ${skillId} URL.`);
  }
  let parsed;
  try {
    parsed = new URL(rawUrl.trim());
  } catch {
    throw new SocialAdapterError("disallowed_host", `Invalid ${skillId} URL.`);
  }
  if (parsed.protocol !== "https:") {
    throw new SocialAdapterError(
      "disallowed_host",
      `Refused non-HTTPS URL for ${skillId}: ${parsed.protocol}`,
    );
  }
  const matched = registry.matchUrl(parsed.toString());
  if (!matched || matched.skill.id !== skillId) {
    throw new SocialAdapterError(
      "disallowed_host",
      `Refused host outside ${skillId} allowlist: ${parsed.hostname}`,
    );
  }
  if (matched.isForbiddenPath) {
    throw new SocialAdapterError(
      SOCIAL_ISSUE_CODES.FORBIDDEN_PATH,
      `Automated access to forbidden path ${matched.pathname} is blocked for ${skillId}.`,
      {
        platform: skillId,
        code: SOCIAL_ISSUE_CODES.FORBIDDEN_PATH,
        message: `Automated signup/forbidden path ${matched.pathname} is blocked.`,
        url: sanitizeUrlForIssue(parsed.toString()),
        state,
        requiresHumanTakeover: true,
        retryable: false,
        detectedSignal: matched.pathname,
      },
    );
  }
  if (matched.isLoginPath) {
    throw new SocialAdapterError(
      SOCIAL_ISSUE_CODES.LOGIN_REQUIRED,
      `Your ${skillId} session is signed out. Sign in manually before retrying.`,
      {
        platform: skillId,
        code: SOCIAL_ISSUE_CODES.LOGIN_REQUIRED,
        message: `${skillId} login page detected; manual sign-in required.`,
        url: sanitizeUrlForIssue(parsed.toString()),
        state,
        requiresHumanTakeover: true,
        retryable: false,
        detectedSignal: "login_path",
      },
    );
  }
  return parsed;
}

function detectPageBrowsingIssue(pageState, { platform, state }) {
  if (!pageState || typeof pageState !== "object") return null;
  const cleanUrl = sanitizeUrlForIssue(pageState.currentUrl || "");
  if (pageState.hasCaptcha) {
    return {
      platform,
      code: SOCIAL_ISSUE_CODES.CAPTCHA_REQUIRED,
      message: `${platform} presented a CAPTCHA; human takeover is required.`,
      url: cleanUrl,
      state,
      requiresHumanTakeover: true,
      retryable: false,
      detectedSignal: pageState.signal || "captcha_element",
    };
  }
  if (pageState.hasChallenge) {
    return {
      platform,
      code: SOCIAL_ISSUE_CODES.CHALLENGE_REQUIRED,
      message: `${platform} presented an account verification challenge; human takeover is required.`,
      url: cleanUrl,
      state,
      requiresHumanTakeover: true,
      retryable: false,
      detectedSignal: pageState.signal || "challenge",
    };
  }
  if (pageState.hasPasswordInput || pageState.onLoginPage) {
    return {
      platform,
      code: SOCIAL_ISSUE_CODES.LOGIN_REQUIRED,
      message: `${platform} requires manual sign-in.`,
      url: cleanUrl,
      state,
      requiresHumanTakeover: true,
      retryable: false,
      detectedSignal: pageState.hasPasswordInput ? "password_input" : "login_page",
    };
  }
  if (pageState.isRateLimited) {
    return {
      platform,
      code: SOCIAL_ISSUE_CODES.RATE_LIMITED,
      message: `${platform} rate-limited this action (HTTP 429). Wait before retrying.`,
      url: cleanUrl,
      state,
      requiresHumanTakeover: false,
      retryable: true,
      detectedSignal: pageState.signal || "rate_limit",
    };
  }
  return null;
}

function assertNoPageIssue(pageState, { platform, state, fsm }) {
  const issue = detectPageBrowsingIssue(pageState, { platform, state });
  if (!issue) return;
  if (fsm) {
    try {
      fsm.transition("blocked_human_takeover", { platform, url: issue.url });
    } catch {
      // Keep original issue error if state machine already terminated.
    }
  }
  throw new SocialAdapterError(issue.code, issue.message, issue);
}

// --- X (Twitter) locale-independent DOM expressions ---

const X_HOME_URL = "https://x.com/home";
const X_COMPOSE_URL = "https://x.com/compose/post";

const X_PROBE_SESSION_EXPRESSION = `(() => {
  const href = String(window.location.href || "");
  const pathname = String(window.location.pathname || "").toLowerCase();
  const hasCaptcha = Boolean(
    document.querySelector(
      'iframe[src*="arkose" i], iframe[src*="funcaptcha" i], iframe[src*="recaptcha" i], iframe[src*="turnstile" i], [id*="captcha" i]'
    )
  );
  const hasChallenge =
    pathname.startsWith("/account/access") ||
    pathname.startsWith("/i/flow/challenge") ||
    Boolean(document.querySelector('[data-testid="ocfChallenge"]'));
  const hasPasswordInput = Boolean(document.querySelector('input[type="password"]'));
  const onLoginPage =
    pathname.startsWith("/i/flow/login") ||
    pathname === "/login" ||
    pathname.startsWith("/login/");
  const bodySnippet = (document.body?.textContent || "").slice(0, 600).toLowerCase();
  const isRateLimited =
    Boolean(document.querySelector('[data-testid="rate-limit-banner"]')) ||
    ((document.title || "").includes("429") && /rate limit|too many requests/i.test(bodySnippet));
  if (hasCaptcha || hasChallenge || hasPasswordInput || onLoginPage || isRateLimited) {
    return {
      signedIn: false,
      handle: "",
      currentUrl: href,
      hasCaptcha,
      hasChallenge,
      hasPasswordInput,
      onLoginPage,
      isRateLimited,
    };
  }
  const profileLink = document.querySelector('a[data-testid="AppTabBar_Profile_Link"]');
  const profileHref = (profileLink?.getAttribute("href") || "").trim();
  const handleMatch = /^\\/([A-Za-z0-9_]{1,20})\\/?$/.exec(profileHref);
  const handle = handleMatch ? handleMatch[1] : "";
  const hasComposerOrSwitch = Boolean(
    document.querySelector(
      '[data-testid="SideNav_AccountSwitcher_Button"], [data-testid="SideNav_NewTweet_Button"], [data-testid="tweetTextarea_0"]'
    )
  );
  return {
    signedIn: Boolean(handle) || hasComposerOrSwitch,
    handle,
    currentUrl: href,
    hasCaptcha: false,
    hasChallenge: false,
    hasPasswordInput: false,
    onLoginPage: false,
    isRateLimited: false,
  };
})()`;

const X_FOCUS_COMPOSER_EXPRESSION = `(() => {
  const hasCaptcha = Boolean(
    document.querySelector(
      'iframe[src*="arkose" i], iframe[src*="funcaptcha" i], iframe[src*="recaptcha" i], iframe[src*="turnstile" i], [id*="captcha" i]'
    )
  );
  if (hasCaptcha) return { status: "captcha", hasCaptcha: true, currentUrl: String(window.location.href || "") };
  const box =
    document.querySelector('[data-testid="tweetTextarea_0"][contenteditable="true"]') ||
    document.querySelector('[data-testid="tweetTextarea_0"] [contenteditable="true"]') ||
    document.querySelector('[data-testid="tweetTextarea_0"]') ||
    document.querySelector('div[role="textbox"][data-contents="true"]');
  if (!box) return { status: "not_found", currentUrl: String(window.location.href || "") };
  box.focus();
  return { status: "focused", currentUrl: String(window.location.href || "") };
})()`;

const X_CLICK_POST_BUTTON_EXPRESSION = `(() => {
  const hasCaptcha = Boolean(
    document.querySelector(
      'iframe[src*="arkose" i], iframe[src*="funcaptcha" i], iframe[src*="recaptcha" i], iframe[src*="turnstile" i], [id*="captcha" i]'
    )
  );
  if (hasCaptcha) return { status: "captcha", hasCaptcha: true, currentUrl: String(window.location.href || "") };
  const isRateLimited = Boolean(document.querySelector('[data-testid="rate-limit-banner"]'));
  if (isRateLimited) return { status: "rate_limited", isRateLimited: true, currentUrl: String(window.location.href || "") };
  const box =
    document.querySelector('[data-testid="tweetTextarea_0"]') ||
    document.querySelector('div[role="textbox"][data-contents="true"]');
  if (!box) {
    return { status: "state_mismatch", currentUrl: String(window.location.href || "") };
  }
  const btn =
    document.querySelector('[data-testid="tweetButton"]') ||
    document.querySelector('[data-testid="tweetButtonInline"]');
  if (!btn) return { status: "not_found", currentUrl: String(window.location.href || "") };
  if (btn.getAttribute("aria-disabled") === "true" || btn.disabled) {
    return { status: "disabled", currentUrl: String(window.location.href || "") };
  }
  btn.click();
  return { status: "clicked", currentUrl: String(window.location.href || "") };
})()`;

function buildXReadBackExpression(textSnippet) {
  const cleanSnippet = String(textSnippet || "").trim().slice(0, 60).toLowerCase();
  return `(() => {
    const snippet = ${JSON.stringify(cleanSnippet)};
    const hasCaptcha = Boolean(
      document.querySelector(
        'iframe[src*="arkose" i], iframe[src*="funcaptcha" i], iframe[src*="recaptcha" i], iframe[src*="turnstile" i]'
      )
    );
    if (hasCaptcha) return { status: "captcha", hasCaptcha: true, currentUrl: String(window.location.href || "") };
    const toast = document.querySelector('[data-testid="toast"]');
    const toastLink = toast?.querySelector('a[href*="/status/"]');
    if (toastLink) {
      const href = new URL(toastLink.getAttribute("href") || "", window.location.origin).toString();
      return { status: "published", postUrl: href, currentUrl: String(window.location.href || "") };
    }
    const toastText = (toast?.textContent || "").toLowerCase();
    if (toast && (toastText.includes("429") || toastText.includes("rate limit"))) {
      return { status: "rate_limited", isRateLimited: true, currentUrl: String(window.location.href || "") };
    }
    if (snippet) {
      const articles = Array.from(document.querySelectorAll('article[data-testid="tweet"]')).slice(0, 8);
      for (const art of articles) {
        const statusLink = art.querySelector('a[href*="/status/"]');
        if (!statusLink) continue;
        const tweetText = (art.querySelector('[data-testid="tweetText"]')?.textContent || art.textContent || "").toLowerCase();
        if (tweetText.includes(snippet)) {
          const href = new URL(statusLink.getAttribute("href") || "", window.location.origin).toString();
          return { status: "published", postUrl: href, currentUrl: String(window.location.href || "") };
        }
      }
    }
    const stillOpen = Boolean(document.querySelector('[data-testid="tweetTextarea_0"]'));
    return { status: stillOpen ? "pending" : "closed_unverified", postUrl: "", currentUrl: String(window.location.href || "") };
  })()`;
}

function extractXStatusId(rawUrl) {
  if (typeof rawUrl !== "string") return "";
  try {
    const parsed = new URL(rawUrl);
    const match = /\/status\/([0-9]{4,32})(?:\/|$)/.exec(parsed.pathname);
    return match ? match[1] : "";
  } catch {
    return "";
  }
}

const X_TRANSITIONS = Object.freeze({
  idle: Object.freeze(["session_verified", "blocked_human_takeover", "failed"]),
  session_verified: Object.freeze(["composer_ready", "blocked_human_takeover", "failed"]),
  composer_ready: Object.freeze(["media_attached", "text_filled", "blocked_human_takeover", "failed"]),
  media_attached: Object.freeze(["text_filled", "submitting", "blocked_human_takeover", "failed"]),
  text_filled: Object.freeze(["submitting", "blocked_human_takeover", "failed"]),
  submitting: Object.freeze(["verified_published", "blocked_human_takeover", "failed"]),
  verified_published: Object.freeze([]),
  blocked_human_takeover: Object.freeze([]),
  failed: Object.freeze([]),
});

const X_PUBLISH_QUEUES = new WeakMap();

class XBrowserAdapter {
  constructor({
    registry = new SiteSkillRegistry(),
    pollIntervalMs = DEFAULT_POLL_INTERVAL_MS,
    stepTimeoutMs = DEFAULT_STEP_TIMEOUT_MS,
    publishTimeoutMs = DEFAULT_PUBLISH_TIMEOUT_MS,
    now = () => Date.now(),
  } = {}) {
    this.platform = "x";
    this.registry = registry;
    this.pollIntervalMs = pollIntervalMs;
    this.stepTimeoutMs = stepTimeoutMs;
    this.publishTimeoutMs = publishTimeoutMs;
    this.now = now;
  }

  publishPost(session, input) {
    const previous = X_PUBLISH_QUEUES.get(session) || Promise.resolve();
    const run = previous.then(() => this.publishPostInner(session, input));
    X_PUBLISH_QUEUES.set(
      session,
      run.then(
        () => undefined,
        () => undefined,
      ),
    );
    return run;
  }

  async publishPostInner(session, input) {
    throwIfAborted(input?.signal);
    const text = typeof input?.text === "string" ? input.text.trim() : "";
    const mediaPaths = Array.isArray(input?.mediaPaths) ? input.mediaPaths.filter(Boolean) : [];
    if (!text && mediaPaths.length === 0) {
      throw new SocialAdapterError("invalid_input", "X post requires text or at least one media file.");
    }
    if (mediaPaths.length > 4) {
      throw new SocialAdapterError("invalid_input", "X posts support at most 4 media attachments.");
    }

    const targetUrl = input?.replyToUrl ? String(input.replyToUrl) : X_COMPOSE_URL;
    assertAllowedPlatformUrl(this.registry, "x", targetUrl, "idle");

    const fsm = createStateMachine(X_TRANSITIONS, "idle");
    let currentUrl = targetUrl;

    // 1. Navigate & verify session
    await session.navigate(targetUrl);
    let probe = null;
    const probeDeadline = this.now() + this.stepTimeoutMs;
    while (this.now() < probeDeadline) {
      throwIfAborted(input?.signal);
      probe = await session.evaluate(X_PROBE_SESSION_EXPRESSION);
      if (probe?.currentUrl) {
        currentUrl = probe.currentUrl;
        assertAllowedPlatformUrl(this.registry, "x", currentUrl, fsm.state);
      }
      assertNoPageIssue(probe, { platform: "x", state: fsm.state, fsm });
      if (probe?.signedIn) break;
      await sleepAbortable(this.pollIntervalMs, input?.signal);
    }
    if (!probe?.signedIn) {
      fsm.transition("blocked_human_takeover", { platform: "x", url: currentUrl });
      throw new SocialAdapterError(
        SOCIAL_ISSUE_CODES.LOGIN_REQUIRED,
        "Your X session is signed out. Sign in manually before publishing.",
        {
          platform: "x",
          code: SOCIAL_ISSUE_CODES.LOGIN_REQUIRED,
          message: "X session is signed out; manual sign-in required.",
          url: sanitizeUrlForIssue(currentUrl),
          state: "blocked_human_takeover",
          requiresHumanTakeover: true,
          retryable: false,
          detectedSignal: "not_signed_in",
        },
      );
    }
    if (input?.expectedHandle) {
      const expected = String(input.expectedHandle).trim().replace(/^@/, "").toLowerCase();
      const live = String(probe.handle || "").trim().replace(/^@/, "").toLowerCase();
      if (!expected || !live || live !== expected) {
        fsm.transition("failed", { platform: "x", url: currentUrl });
        throw new SocialAdapterError(
          SOCIAL_ISSUE_CODES.ACCOUNT_MISMATCH,
          live
            ? `X is signed in as @${live}, not @${expected}.`
            : `Could not confirm X is signed in as @${expected}.`,
        );
      }
    }
    fsm.transition("session_verified", { platform: "x", url: currentUrl });

    // 2. Wait for composer textbox
    const composerDeadline = this.now() + this.stepTimeoutMs;
    let focused = false;
    while (this.now() < composerDeadline) {
      throwIfAborted(input?.signal);
      const res = await session.evaluate(X_FOCUS_COMPOSER_EXPRESSION);
      assertNoPageIssue(res, { platform: "x", state: fsm.state, fsm });
      if (res?.status === "focused") {
        focused = true;
        break;
      }
      await sleepAbortable(this.pollIntervalMs, input?.signal);
    }
    if (!focused) {
      fsm.transition("failed", { platform: "x", url: currentUrl });
      throw new SocialAdapterError("composer_unavailable", "Could not locate the X composer textbox.");
    }
    fsm.transition("composer_ready", { platform: "x", url: currentUrl });

    // 3. Optional media upload via structural file input
    if (mediaPaths.length > 0) {
      if (typeof session.setFileInputFiles !== "function") {
        fsm.transition("failed", { platform: "x", url: currentUrl });
        throw new SocialAdapterError("upload_failed", "Browser session does not support file uploads.");
      }
      await session.setFileInputFiles('input[data-testid="fileInput"], input[type="file"]', mediaPaths);
      fsm.transition("media_attached", { platform: "x", url: currentUrl });
    }

    // 4. Insert text
    if (text) {
      await session.insertText(text);
      fsm.transition("text_filled", { platform: "x", url: currentUrl });
    }

    // 5. Submit with dispatch-mark safety
    fsm.transition("submitting", { platform: "x", url: currentUrl });
    if (typeof input?.onBeforeSubmit === "function") {
      input.onBeforeSubmit();
    }
    let mayHaveClicked = false;
    try {
      const clickDeadline = this.now() + this.stepTimeoutMs;
      let clicked = false;
      while (this.now() < clickDeadline) {
        throwIfAborted(input?.signal);
        let outcome;
        try {
          outcome = await session.evaluate(X_CLICK_POST_BUTTON_EXPRESSION);
        } catch (err) {
          mayHaveClicked = true;
          throw err;
        }
        if (outcome?.status === "clicked") {
          clicked = true;
          break;
        }
        if (outcome?.status === "captcha" || outcome?.status === "rate_limited") {
          assertNoPageIssue(outcome, { platform: "x", state: "submitting", fsm });
        }
        if (outcome?.status === "state_mismatch") {
          throw new SocialAdapterError(
            SOCIAL_ISSUE_CODES.STATE_MISMATCH,
            "X composer disappeared before Post button could be clicked.",
          );
        }
        if (outcome?.status !== "not_found" && outcome?.status !== "disabled") {
          mayHaveClicked = true;
        }
        await sleepAbortable(this.pollIntervalMs, input?.signal);
      }
      if (!clicked) {
        throw new SocialAdapterError("composer_unavailable", "Could not click the X Post button.");
      }
    } catch (err) {
      if (!mayHaveClicked && typeof input?.onSubmitNotClicked === "function") {
        input.onSubmitNotClicked();
      }
      throw err;
    }

    // 6. Read-back verification
    const verifyDeadline = this.now() + this.publishTimeoutMs;
    const readBackExpr = buildXReadBackExpression(text);
    while (this.now() < verifyDeadline) {
      throwIfAborted(input?.signal);
      const res = await session.evaluate(readBackExpr);
      assertNoPageIssue(res, { platform: "x", state: "submitting", fsm });
      if (res?.status === "published" && res.postUrl) {
        assertAllowedPlatformUrl(this.registry, "x", res.postUrl, "submitting");
        fsm.transition("verified_published", { platform: "x", url: res.postUrl });
        return {
          platform: "x",
          postUrl: res.postUrl,
          postId: extractXStatusId(res.postUrl),
          readBackVerified: true,
          publishedAt: new Date(this.now()).toISOString(),
          stateTransitions: fsm.history,
        };
      }
      await sleepAbortable(this.pollIntervalMs, input?.signal);
    }

    fsm.transition("failed", { platform: "x", url: currentUrl });
    throw new SocialAdapterError(
      SOCIAL_ISSUE_CODES.PUBLISH_UNCERTAIN,
      "X post submission could not be verified before timing out. Check X before retrying.",
      {
        platform: "x",
        code: SOCIAL_ISSUE_CODES.PUBLISH_UNCERTAIN,
        message: "Post button was clicked but no status permalink appeared before timeout.",
        url: sanitizeUrlForIssue(currentUrl),
        state: "submitting",
        requiresHumanTakeover: false,
        retryable: false,
        detectedSignal: "readback_timeout",
      },
    );
  }
}

// --- YouTube Studio locale-independent DOM expressions ---

const YOUTUBE_STUDIO_URL = "https://studio.youtube.com/";
const VALID_YT_VISIBILITY = new Set(["PUBLIC", "UNLISTED", "PRIVATE"]);

const YT_PROBE_SESSION_EXPRESSION = `(() => {
  const href = String(window.location.href || "");
  const pathname = String(window.location.pathname || "").toLowerCase();
  const hasCaptcha = Boolean(
    document.querySelector(
      'iframe[src*="recaptcha" i], iframe[src*="hcaptcha" i], [id*="captcha" i]'
    )
  );
  const hasPasswordInput = Boolean(document.querySelector('input[type="password"]'));
  const onLoginPage = pathname.startsWith("/signin") || pathname.startsWith("/v3/signin");
  const hasChallenge = pathname.includes("/challenge");
  const isRateLimited = Boolean(document.querySelector('[data-testid="rate-limit-banner"]'));
  if (hasCaptcha || hasPasswordInput || onLoginPage || hasChallenge || isRateLimited) {
    return {
      signedIn: false,
      channelId: "",
      currentUrl: href,
      hasCaptcha,
      hasChallenge,
      hasPasswordInput,
      onLoginPage,
      isRateLimited,
    };
  }
  const channelMatch = /\\/channel\\/(UC[A-Za-z0-9_-]{8,40})/.exec(window.location.pathname || "");
  const channelId = channelMatch ? channelMatch[1] : "";
  const hasStudioChrome = Boolean(
    document.querySelector('#create-icon, ytcp-uploads-dialog, ytcp-header, #upload-icon')
  );
  return {
    signedIn: Boolean(channelId) || hasStudioChrome,
    channelId,
    currentUrl: href,
    hasCaptcha: false,
    hasChallenge: false,
    hasPasswordInput: false,
    onLoginPage: false,
    isRateLimited: false,
  };
})()`;

const YT_OPEN_UPLOAD_DIALOG_EXPRESSION = `(() => {
  if (document.querySelector('ytcp-uploads-dialog input[type="file"], ytcp-uploads-file-picker input[type="file"]')) {
    return "input_ready";
  }
  const uploadDirect = document.querySelector('#upload-icon');
  if (uploadDirect) {
    uploadDirect.click();
    return "clicked_upload";
  }
  const createBtn = document.querySelector('#create-icon');
  if (createBtn) {
    createBtn.click();
    const uploadItem = document.querySelector('#text-item-0, tp-yt-paper-item[test-id="upload-beta"]');
    if (uploadItem) {
      uploadItem.click();
      return "clicked_upload";
    }
    return "clicked_create";
  }
  return "not_found";
})()`;

function buildYtFillDetailsExpression(title, description) {
  return `(() => {
    const dialog = document.querySelector('ytcp-uploads-dialog, [role="dialog"]');
    if (!dialog) return { status: "no_dialog" };
    const titleBox =
      dialog.querySelector('#title-textarea #textbox') ||
      dialog.querySelector('ytcp-social-suggestions-textbox#title-textarea [contenteditable="true"]') ||
      dialog.querySelectorAll('#textbox[contenteditable="true"]')[0];
    if (!titleBox) return { status: "not_found" };
    const setEditable = (el, val) => {
      el.focus();
      el.textContent = val;
      el.dispatchEvent(new Event("input", { bubbles: true }));
    };
    setEditable(titleBox, ${JSON.stringify(title)});
    const descBox =
      dialog.querySelector('#description-textarea #textbox') ||
      dialog.querySelector('ytcp-social-suggestions-textbox#description-textarea [contenteditable="true"]') ||
      dialog.querySelectorAll('#textbox[contenteditable="true"]')[1];
    if (${JSON.stringify(Boolean(description))}) {
      if (!descBox) return { status: "description_not_found" };
      setEditable(descBox, ${JSON.stringify(description)});
    }
    return { status: "filled" };
  })()`;
}

function buildYtSelectVisibilityExpression(visibility) {
  return `(() => {
    const dialog = document.querySelector('ytcp-uploads-dialog, [role="dialog"]');
    if (!dialog) return { status: "no_dialog" };
    const radio = dialog.querySelector(${JSON.stringify(`tp-yt-paper-radio-button[name="${visibility}"], [data-visibility="${visibility}"]`)});
    if (!radio) {
      const nextBtn = dialog.querySelector('#next-button');
      if (nextBtn && nextBtn.getAttribute("aria-disabled") !== "true" && !nextBtn.disabled) {
        nextBtn.click();
        return { status: "advanced_step" };
      }
      return { status: "not_found" };
    }
    radio.click();
    return { status: "selected" };
  })()`;
}

const YT_CLICK_PUBLISH_EXPRESSION = `(() => {
  const hasCaptcha = Boolean(
    document.querySelector('iframe[src*="recaptcha" i], iframe[src*="hcaptcha" i], [id*="captcha" i]')
  );
  if (hasCaptcha) return { status: "captcha", hasCaptcha: true, currentUrl: String(window.location.href || "") };
  const dialog = document.querySelector('ytcp-uploads-dialog, [role="dialog"]');
  if (!dialog) return { status: "no_dialog", currentUrl: String(window.location.href || "") };
  const hasVisibility = Boolean(dialog.querySelector('tp-yt-paper-radio-button, [data-visibility]'));
  if (!hasVisibility) return { status: "state_mismatch", currentUrl: String(window.location.href || "") };
  const doneBtn = dialog.querySelector('#done-button');
  if (!doneBtn) return { status: "not_found", currentUrl: String(window.location.href || "") };
  if (doneBtn.getAttribute("aria-disabled") === "true" || doneBtn.disabled) {
    return { status: "disabled", currentUrl: String(window.location.href || "") };
  }
  doneBtn.click();
  return { status: "clicked", currentUrl: String(window.location.href || "") };
})()`;

const YT_READBACK_EXPRESSION = `(() => {
  const link =
    document.querySelector('ytcp-video-share-dialog a[href*="youtu.be/"], ytcp-video-share-dialog a[href*="/watch?v="]') ||
    document.querySelector('ytcp-uploads-dialog a.ytcp-video-info[href*="youtu.be/"], ytcp-uploads-dialog a.ytcp-video-info[href*="/watch?v="]');
  if (link) {
    const href = link.getAttribute("href") || "";
    return { status: "published", videoUrl: href, currentUrl: String(window.location.href || "") };
  }
  return { status: "pending", videoUrl: "", currentUrl: String(window.location.href || "") };
})()`;

function extractYouTubeVideoId(rawUrl) {
  if (typeof rawUrl !== "string") return "";
  try {
    const parsed = new URL(rawUrl);
    const host = parsed.hostname.toLowerCase();
    if (host === "youtu.be") {
      const m = /^\/([A-Za-z0-9_-]{6,20})(?:\/|$)/.exec(parsed.pathname);
      return m ? m[1] : "";
    }
    if (host === "youtube.com" || host === "www.youtube.com" || host === "studio.youtube.com") {
      const v = parsed.searchParams.get("v");
      if (v && /^[A-Za-z0-9_-]{6,20}$/.test(v)) return v;
      const m = /^\/video\/([A-Za-z0-9_-]{6,20})(?:\/|$)/.exec(parsed.pathname);
      if (m) return m[1];
    }
    return "";
  } catch {
    return "";
  }
}

const YT_TRANSITIONS = Object.freeze({
  idle: Object.freeze(["session_verified", "blocked_human_takeover", "failed"]),
  session_verified: Object.freeze(["upload_dialog_open", "blocked_human_takeover", "failed"]),
  upload_dialog_open: Object.freeze(["video_attached", "blocked_human_takeover", "failed"]),
  video_attached: Object.freeze(["details_filled", "blocked_human_takeover", "failed"]),
  details_filled: Object.freeze(["visibility_set", "blocked_human_takeover", "failed"]),
  visibility_set: Object.freeze(["submitting", "blocked_human_takeover", "failed"]),
  submitting: Object.freeze(["verified_published", "blocked_human_takeover", "failed"]),
  verified_published: Object.freeze([]),
  blocked_human_takeover: Object.freeze([]),
  failed: Object.freeze([]),
});

const YT_PUBLISH_QUEUES = new WeakMap();

class YouTubeStudioBrowserAdapter {
  constructor({
    registry = new SiteSkillRegistry(),
    pollIntervalMs = DEFAULT_POLL_INTERVAL_MS,
    stepTimeoutMs = DEFAULT_STEP_TIMEOUT_MS,
    publishTimeoutMs = DEFAULT_PUBLISH_TIMEOUT_MS,
    now = () => Date.now(),
  } = {}) {
    this.platform = "youtube";
    this.registry = registry;
    this.pollIntervalMs = pollIntervalMs;
    this.stepTimeoutMs = stepTimeoutMs;
    this.publishTimeoutMs = publishTimeoutMs;
    this.now = now;
  }

  uploadAndPublish(session, input) {
    const previous = YT_PUBLISH_QUEUES.get(session) || Promise.resolve();
    const run = previous.then(() => this.uploadAndPublishInner(session, input));
    YT_PUBLISH_QUEUES.set(
      session,
      run.then(
        () => undefined,
        () => undefined,
      ),
    );
    return run;
  }

  async uploadAndPublishInner(session, input) {
    throwIfAborted(input?.signal);
    const videoPath = typeof input?.videoPath === "string" ? input.videoPath.trim() : "";
    const title = typeof input?.title === "string" ? input.title.trim() : "";
    const description = typeof input?.description === "string" ? input.description : "";
    const visibility = String(input?.visibility || "PRIVATE").trim().toUpperCase();
    if (!videoPath) {
      throw new SocialAdapterError("invalid_input", "YouTube upload requires a videoPath.");
    }
    if (!title) {
      throw new SocialAdapterError("invalid_input", "YouTube upload requires a non-empty title.");
    }
    if (!VALID_YT_VISIBILITY.has(visibility)) {
      throw new SocialAdapterError(
        "invalid_input",
        `Unsupported YouTube visibility "${visibility}". Expected PUBLIC, UNLISTED, or PRIVATE.`,
      );
    }

    assertAllowedPlatformUrl(this.registry, "youtube", YOUTUBE_STUDIO_URL, "idle");
    const fsm = createStateMachine(YT_TRANSITIONS, "idle");
    let currentUrl = YOUTUBE_STUDIO_URL;

    // 1. Navigate & verify Studio session
    await session.navigate(YOUTUBE_STUDIO_URL);
    let probe = null;
    const probeDeadline = this.now() + this.stepTimeoutMs;
    while (this.now() < probeDeadline) {
      throwIfAborted(input?.signal);
      probe = await session.evaluate(YT_PROBE_SESSION_EXPRESSION);
      if (probe?.currentUrl) {
        currentUrl = probe.currentUrl;
        assertAllowedPlatformUrl(this.registry, "youtube", currentUrl, fsm.state);
      }
      assertNoPageIssue(probe, { platform: "youtube", state: fsm.state, fsm });
      if (probe?.signedIn) break;
      await sleepAbortable(this.pollIntervalMs, input?.signal);
    }
    if (!probe?.signedIn) {
      fsm.transition("blocked_human_takeover", { platform: "youtube", url: currentUrl });
      throw new SocialAdapterError(
        SOCIAL_ISSUE_CODES.LOGIN_REQUIRED,
        "Your YouTube Studio session is signed out. Sign in manually before uploading.",
        {
          platform: "youtube",
          code: SOCIAL_ISSUE_CODES.LOGIN_REQUIRED,
          message: "YouTube Studio session is signed out; manual sign-in required.",
          url: sanitizeUrlForIssue(currentUrl),
          state: "blocked_human_takeover",
          requiresHumanTakeover: true,
          retryable: false,
          detectedSignal: "not_signed_in",
        },
      );
    }
    if (input?.expectedChannelId) {
      const expected = String(input.expectedChannelId).trim();
      const live = String(probe.channelId || "").trim();
      if (!live || live !== expected) {
        fsm.transition("failed", { platform: "youtube", url: currentUrl });
        throw new SocialAdapterError(
          SOCIAL_ISSUE_CODES.ACCOUNT_MISMATCH,
          live
            ? `YouTube Studio is open on channel ${live}, not ${expected}.`
            : `Could not confirm YouTube Studio channel ${expected}.`,
        );
      }
    }
    fsm.transition("session_verified", { platform: "youtube", url: currentUrl });

    // 2. Open upload dialog
    const openDeadline = this.now() + this.stepTimeoutMs;
    let inputReady = false;
    while (this.now() < openDeadline) {
      throwIfAborted(input?.signal);
      const stepProbe = await session.evaluate(YT_PROBE_SESSION_EXPRESSION);
      assertNoPageIssue(stepProbe, { platform: "youtube", state: fsm.state, fsm });
      const res = await session.evaluate(YT_OPEN_UPLOAD_DIALOG_EXPRESSION);
      if (res === "input_ready") {
        inputReady = true;
        break;
      }
      await sleepAbortable(this.pollIntervalMs, input?.signal);
    }
    if (!inputReady) {
      fsm.transition("failed", { platform: "youtube", url: currentUrl });
      throw new SocialAdapterError("composer_unavailable", "Could not open YouTube Studio upload dialog.");
    }
    fsm.transition("upload_dialog_open", { platform: "youtube", url: currentUrl });

    // 3. Attach video file
    if (typeof session.setFileInputFiles !== "function") {
      fsm.transition("failed", { platform: "youtube", url: currentUrl });
      throw new SocialAdapterError("upload_failed", "Browser session does not support file uploads.");
    }
    await session.setFileInputFiles(
      'ytcp-uploads-dialog input[type="file"], ytcp-uploads-file-picker input[type="file"]',
      [videoPath],
    );
    fsm.transition("video_attached", { platform: "youtube", url: currentUrl });

    // 4. Fill title and description
    const detailsDeadline = this.now() + this.stepTimeoutMs;
    const detailsExpr = buildYtFillDetailsExpression(title, description);
    let detailsFilled = false;
    while (this.now() < detailsDeadline) {
      throwIfAborted(input?.signal);
      const stepProbe = await session.evaluate(YT_PROBE_SESSION_EXPRESSION);
      assertNoPageIssue(stepProbe, { platform: "youtube", state: fsm.state, fsm });
      const res = await session.evaluate(detailsExpr);
      if (res?.status === "filled") {
        detailsFilled = true;
        break;
      }
      await sleepAbortable(this.pollIntervalMs, input?.signal);
    }
    if (!detailsFilled) {
      fsm.transition("failed", { platform: "youtube", url: currentUrl });
      throw new SocialAdapterError("composer_unavailable", "Could not locate YouTube Studio title field.");
    }
    fsm.transition("details_filled", { platform: "youtube", url: currentUrl });

    // 5. Advance to Visibility step & select visibility
    const visDeadline = this.now() + this.stepTimeoutMs;
    const visExpr = buildYtSelectVisibilityExpression(visibility);
    let visSelected = false;
    while (this.now() < visDeadline) {
      throwIfAborted(input?.signal);
      const stepProbe = await session.evaluate(YT_PROBE_SESSION_EXPRESSION);
      assertNoPageIssue(stepProbe, { platform: "youtube", state: fsm.state, fsm });
      const res = await session.evaluate(visExpr);
      if (res?.status === "selected") {
        visSelected = true;
        break;
      }
      await sleepAbortable(this.pollIntervalMs, input?.signal);
    }
    if (!visSelected) {
      fsm.transition("failed", { platform: "youtube", url: currentUrl });
      throw new SocialAdapterError(
        "composer_unavailable",
        `Could not select YouTube visibility ${visibility}.`,
      );
    }
    fsm.transition("visibility_set", { platform: "youtube", url: currentUrl });

    // 6. Click Done / Publish with dispatch-mark safety
    fsm.transition("submitting", { platform: "youtube", url: currentUrl });
    if (typeof input?.onBeforePublish === "function") {
      input.onBeforePublish();
    }
    let mayHaveClicked = false;
    try {
      const pubDeadline = this.now() + this.stepTimeoutMs;
      let clicked = false;
      while (this.now() < pubDeadline) {
        throwIfAborted(input?.signal);
        let outcome;
        try {
          outcome = await session.evaluate(YT_CLICK_PUBLISH_EXPRESSION);
        } catch (err) {
          mayHaveClicked = true;
          throw err;
        }
        if (outcome?.status === "clicked") {
          clicked = true;
          break;
        }
        if (outcome?.status === "captcha") {
          assertNoPageIssue(outcome, { platform: "youtube", state: "submitting", fsm });
        }
        if (outcome?.status === "state_mismatch") {
          throw new SocialAdapterError(
            SOCIAL_ISSUE_CODES.STATE_MISMATCH,
            "YouTube Studio left the visibility step before Publish could be clicked.",
          );
        }
        if (
          outcome?.status !== "no_dialog" &&
          outcome?.status !== "not_found" &&
          outcome?.status !== "disabled"
        ) {
          mayHaveClicked = true;
        }
        await sleepAbortable(this.pollIntervalMs, input?.signal);
      }
      if (!clicked) {
        throw new SocialAdapterError("composer_unavailable", "Could not click YouTube Studio publish button.");
      }
    } catch (err) {
      if (!mayHaveClicked && typeof input?.onPublishNotClicked === "function") {
        input.onPublishNotClicked();
      }
      throw err;
    }

    // 7. Read-back verification
    const verifyDeadline = this.now() + this.publishTimeoutMs;
    while (this.now() < verifyDeadline) {
      throwIfAborted(input?.signal);
      const stepProbe = await session.evaluate(YT_PROBE_SESSION_EXPRESSION);
      assertNoPageIssue(stepProbe, { platform: "youtube", state: "submitting", fsm });
      const res = await session.evaluate(YT_READBACK_EXPRESSION);
      if (res?.status === "published" && res.videoUrl) {
        const videoId = extractYouTubeVideoId(res.videoUrl);
        if (!videoId) {
          throw new SocialAdapterError(
            SOCIAL_ISSUE_CODES.READBACK_UNVERIFIED,
            "YouTube Studio returned an unrecognized video URL.",
          );
        }
        const canonicalUrl = `https://www.youtube.com/watch?v=${videoId}`;
        fsm.transition("verified_published", { platform: "youtube", url: canonicalUrl });
        return {
          platform: "youtube",
          videoId,
          videoUrl: canonicalUrl,
          visibility,
          readBackVerified: true,
          publishedAt: new Date(this.now()).toISOString(),
          stateTransitions: fsm.history,
        };
      }
      await sleepAbortable(this.pollIntervalMs, input?.signal);
    }

    fsm.transition("failed", { platform: "youtube", url: currentUrl });
    throw new SocialAdapterError(
      SOCIAL_ISSUE_CODES.PUBLISH_UNCERTAIN,
      "YouTube Studio publish could not be verified before timing out. Check YouTube Studio before retrying.",
      {
        platform: "youtube",
        code: SOCIAL_ISSUE_CODES.PUBLISH_UNCERTAIN,
        message: "Publish button was clicked but no video URL appeared before timeout.",
        url: sanitizeUrlForIssue(currentUrl),
        state: "submitting",
        requiresHumanTakeover: false,
        retryable: false,
        detectedSignal: "readback_timeout",
      },
    );
  }
}

class SocialBrowserAdapterRegistry {
  constructor(options = {}) {
    this.siteSkills = options.registry || new SiteSkillRegistry();
    this.adapters = new Map([
      ["x", new XBrowserAdapter({ ...options, registry: this.siteSkills })],
      ["youtube", new YouTubeStudioBrowserAdapter({ ...options, registry: this.siteSkills })],
    ]);
  }

  get(platform) {
    if (typeof platform !== "string") return null;
    return this.adapters.get(platform.trim().toLowerCase()) || null;
  }

  listPlatforms() {
    return Array.from(this.adapters.keys());
  }
}

module.exports = {
  SOCIAL_ISSUE_CODES,
  SocialAdapterError,
  SocialBrowserAdapterRegistry,
  XBrowserAdapter,
  YouTubeStudioBrowserAdapter,
  X_PROBE_SESSION_EXPRESSION,
  X_FOCUS_COMPOSER_EXPRESSION,
  X_CLICK_POST_BUTTON_EXPRESSION,
  buildXReadBackExpression,
  YT_PROBE_SESSION_EXPRESSION,
  YT_OPEN_UPLOAD_DIALOG_EXPRESSION,
  buildYtFillDetailsExpression,
  buildYtSelectVisibilityExpression,
  YT_CLICK_PUBLISH_EXPRESSION,
  YT_READBACK_EXPRESSION,
  assertAllowedPlatformUrl,
  createStateMachine,
  detectPageBrowsingIssue,
  extractXStatusId,
  extractYouTubeVideoId,
  sanitizeUrlForIssue,
};
