"use strict";

const { URL } = require("node:url");

const SITE_SKILL_TIERS = Object.freeze({
  TIER0_DETERMINISTIC: "tier0_deterministic",
  TIER1_DECISION_MODEL: "tier1_decision_model",
  TIER2_FRONTIER_LLM: "tier2_frontier_llm",
});

const BUILTIN_SITE_SKILLS = Object.freeze([
  Object.freeze({
    id: "x",
    name: "X (Twitter)",
    category: "social",
    hosts: Object.freeze(["x.com", "www.x.com", "mobile.x.com", "twitter.com", "www.twitter.com"]),
    preferredTransport: "api_first_then_supervised_browser",
    supportsAutonomousLocalWrite: true,
    capabilities: Object.freeze([
      "compose_post",
      "reply_post",
      "quote_post",
      "upload_media",
      "schedule_post",
      "read_profile",
    ]),
    forbiddenPathPrefixes: Object.freeze(["/i/flow/signup"]),
    sensitiveActions: Object.freeze(["publish_post", "reply_post", "delete_post", "send_dm"]),
    locators: Object.freeze({
      composer: Object.freeze({ role: "textbox", labelContains: "post", selectorFallback: '[data-testid="tweetTextarea_0"]' }),
      mediaUpload: Object.freeze({ role: "button", labelContains: "media", selectorFallback: 'input[data-testid="fileInput"]' }),
      publishButton: Object.freeze({ role: "button", labelContains: "post", selectorFallback: '[data-testid="tweetButtonInline"], [data-testid="tweetButton"]' }),
      scheduleButton: Object.freeze({ role: "button", labelContains: "schedule", selectorFallback: '[data-testid="scheduleOption"]' }),
    }),
    loginPathPrefixes: Object.freeze(["/i/flow/login", "/login"]),
  }),
  Object.freeze({
    id: "instagram",
    name: "Instagram",
    category: "social",
    hosts: Object.freeze(["instagram.com", "www.instagram.com"]),
    preferredTransport: "supervised_browser",
    supportsAutonomousLocalWrite: true,
    capabilities: Object.freeze([
      "publish_photo",
      "publish_carousel",
      "upload_media",
      "schedule_native",
      "read_profile",
    ]),
    forbiddenPathPrefixes: Object.freeze(["/accounts/emailsignup", "/accounts/signup"]),
    sensitiveActions: Object.freeze(["share_post", "publish_photo", "publish_carousel", "delete_post", "send_dm"]),
    locators: Object.freeze({
      createButton: Object.freeze({
        role: "link",
        labelContains: "new post",
        selectorFallback: '[data-testid="new-post-button"], a[href^="/create/"], svg[aria-label="New post"]',
      }),
      captionInput: Object.freeze({
        role: "textbox",
        labelContains: "caption",
        selectorFallback: 'div[role="dialog"] div[role="textbox"], div[role="dialog"] div[contenteditable="true"]',
      }),
      shareButton: Object.freeze({
        role: "button",
        labelContains: "share",
        selectorFallback: 'div[role="dialog"] [data-testid="composer-share-button"], div[role="dialog"] header [role="button"]:last-of-type',
      }),
    }),
    loginPathPrefixes: Object.freeze(["/accounts/login", "/challenge"]),
  }),
  Object.freeze({
    id: "youtube",
    name: "YouTube & Studio",
    category: "social",
    hosts: Object.freeze(["studio.youtube.com", "youtube.com", "www.youtube.com"]),
    preferredTransport: "api_first_then_supervised_browser",
    supportsAutonomousLocalWrite: false,
    capabilities: Object.freeze([
      "upload_video",
      "edit_metadata",
      "upload_thumbnail",
      "schedule_publish",
      "read_analytics",
    ]),
    forbiddenPathPrefixes: Object.freeze([]),
    sensitiveActions: Object.freeze(["publish_video", "delete_video", "post_comment"]),
    locators: Object.freeze({
      createButton: Object.freeze({ role: "button", labelContains: "create", selectorFallback: "#create-icon" }),
      titleInput: Object.freeze({ role: "textbox", labelContains: "title", selectorFallback: '#textbox[aria-label*="title" i]' }),
      descriptionInput: Object.freeze({ role: "textbox", labelContains: "description", selectorFallback: '#textbox[aria-label*="viewers" i]' }),
      publishButton: Object.freeze({ role: "button", labelContains: "publish", selectorFallback: "#done-button" }),
    }),
    loginPathPrefixes: Object.freeze(["/signin"]),
  }),
]);

function normalizePathnameForMatch(rawPathname) {
  let decoded = String(rawPathname || "/");
  try {
    decoded = decodeURIComponent(decoded);
  } catch {
    // Keep raw pathname if percent-encoding is malformed.
  }
  const collapsed = decoded.replace(/\\+/g, "/").replace(/\/{2,}/g, "/");
  const segments = [];
  for (const part of collapsed.split("/")) {
    if (!part || part === ".") continue;
    if (part === "..") {
      segments.pop();
    } else {
      segments.push(part);
    }
  }
  return `/${segments.join("/")}`.toLowerCase();
}

function normalizeHost(rawHost) {
  return typeof rawHost === "string" ? rawHost.trim().toLowerCase().replace(/\.$/, "") : "";
}

function validateSkillDefinition(skill) {
  if (!skill || typeof skill !== "object") {
    throw new Error("Site skill definition must be an object.");
  }
  const id = typeof skill.id === "string" ? skill.id.trim().toLowerCase() : "";
  if (!id || !/^[a-z0-9][a-z0-9_-]{0,47}$/.test(id)) {
    throw new Error(`Invalid site skill id "${skill.id}".`);
  }
  const hosts = Array.isArray(skill.hosts)
    ? skill.hosts.map(normalizeHost).filter(Boolean)
    : [];
  if (hosts.length === 0) {
    throw new Error(`Site skill "${id}" must declare at least one host.`);
  }
  return {
    id,
    name: typeof skill.name === "string" && skill.name.trim() ? skill.name.trim() : id,
    category: typeof skill.category === "string" && skill.category.trim() ? skill.category.trim() : "general",
    hosts,
    preferredTransport:
      typeof skill.preferredTransport === "string" && skill.preferredTransport.trim()
        ? skill.preferredTransport.trim()
        : "supervised_browser",
    supportsAutonomousLocalWrite: Boolean(skill.supportsAutonomousLocalWrite),
    capabilities: Array.isArray(skill.capabilities)
      ? skill.capabilities.map((c) => String(c).trim().toLowerCase()).filter(Boolean)
      : [],
    forbiddenPathPrefixes: Array.isArray(skill.forbiddenPathPrefixes)
      ? skill.forbiddenPathPrefixes.map((p) => normalizePathnameForMatch(p)).filter((p) => p !== "/")
      : [],
    sensitiveActions: Array.isArray(skill.sensitiveActions)
      ? skill.sensitiveActions.map((a) => String(a).toLowerCase())
      : [],
    locators: skill.locators && typeof skill.locators === "object" ? { ...skill.locators } : {},
    loginPathPrefixes: Array.isArray(skill.loginPathPrefixes)
      ? skill.loginPathPrefixes.map((p) => normalizePathnameForMatch(p)).filter((p) => p !== "/")
      : [],
  };
}

class SiteSkillRegistry {
  constructor({ includeBuiltins = true } = {}) {
    this.skillsById = new Map();
    this.hostIndex = new Map();
    if (includeBuiltins) {
      for (const skill of BUILTIN_SITE_SKILLS) {
        this.register(skill);
      }
    }
  }

  register(rawSkill) {
    const skill = validateSkillDefinition(rawSkill);
    const uniqueHosts = [];
    const seen = new Set();
    for (const h of skill.hosts) {
      const owner = this.hostIndex.get(h);
      if (owner && owner !== skill.id) {
        throw new Error(`Host "${h}" is already registered to site skill "${owner}".`);
      }
      if (!seen.has(h)) {
        seen.add(h);
        uniqueHosts.push(h);
      }
    }
    skill.hosts = uniqueHosts;
    const existing = this.skillsById.get(skill.id);
    if (existing) {
      for (const h of existing.hosts) {
        if (this.hostIndex.get(h) === skill.id) {
          this.hostIndex.delete(h);
        }
      }
    }
    this.skillsById.set(skill.id, skill);
    for (const h of skill.hosts) {
      this.hostIndex.set(h, skill.id);
    }
    return skill;
  }

  get(id) {
    if (typeof id !== "string") return null;
    return this.skillsById.get(id.trim().toLowerCase()) || null;
  }

  list() {
    return Array.from(this.skillsById.values());
  }

  matchUrl(rawUrl) {
    if (typeof rawUrl !== "string" || !rawUrl.trim()) return null;
    let parsed;
    try {
      parsed = new URL(rawUrl.trim());
    } catch {
      return null;
    }
    if (parsed.protocol !== "http:" && parsed.protocol !== "https:") {
      return null;
    }
    const host = normalizeHost(parsed.hostname);
    let skillId = this.hostIndex.get(host);
    if (!skillId) {
      // Allow subdomain fallback when apex host is registered (e.g., m.instagram.com -> instagram.com).
      const parts = host.split(".");
      for (let i = 1; i < parts.length - 1; i++) {
        const candidate = parts.slice(i).join(".");
        if (this.hostIndex.has(candidate)) {
          skillId = this.hostIndex.get(candidate);
          break;
        }
      }
    }
    if (!skillId) return null;
    const skill = this.skillsById.get(skillId);
    if (!skill) return null;
    const pathname = normalizePathnameForMatch(parsed.pathname);
    const isForbiddenPath = skill.forbiddenPathPrefixes.some(
      (prefix) => pathname === prefix || pathname.startsWith(`${prefix}/`),
    );
    const isLoginPath = skill.loginPathPrefixes.some(
      (prefix) => pathname === prefix || pathname.startsWith(`${prefix}/`),
    );
    return {
      skill,
      origin: `${parsed.protocol}//${parsed.host.toLowerCase()}`,
      host,
      pathname,
      isForbiddenPath,
      isLoginPath,
      recommendedTier:
        isLoginPath || isForbiddenPath
          ? SITE_SKILL_TIERS.TIER2_FRONTIER_LLM
          : SITE_SKILL_TIERS.TIER0_DETERMINISTIC,
    };
  }

  classifyAction(rawUrl, actionName, { allowAutonomous = false } = {}) {
    const matched = this.matchUrl(rawUrl);
    const cleanAction = typeof actionName === "string" ? actionName.trim().toLowerCase() : "";
    if (!matched) {
      return {
        matched: false,
        skillId: "",
        tier: SITE_SKILL_TIERS.TIER1_DECISION_MODEL,
        requiresConfirmation: false,
        requiresHumanTakeover: false,
        takeoverReason: "",
      };
    }
    if (matched.isForbiddenPath) {
      return {
        matched: true,
        skillId: matched.skill.id,
        tier: SITE_SKILL_TIERS.TIER2_FRONTIER_LLM,
        blocked: true,
        blockReason: `Automated path "${matched.pathname}" is forbidden for site skill "${matched.skill.id}".`,
        requiresConfirmation: true,
        requiresHumanTakeover: true,
        takeoverReason: "authentication",
      };
    }
    if (matched.isLoginPath) {
      return {
        matched: true,
        skillId: matched.skill.id,
        tier: SITE_SKILL_TIERS.TIER2_FRONTIER_LLM,
        blocked: false,
        requiresConfirmation: true,
        requiresHumanTakeover: true,
        takeoverReason: "authentication",
      };
    }
    const isSensitive = matched.skill.sensitiveActions.includes(cleanAction);
    const canRunAutonomous = Boolean(allowAutonomous && matched.skill.supportsAutonomousLocalWrite);
    return {
      matched: true,
      skillId: matched.skill.id,
      tier: matched.skill.capabilities.includes(cleanAction)
        ? SITE_SKILL_TIERS.TIER0_DETERMINISTIC
        : SITE_SKILL_TIERS.TIER1_DECISION_MODEL,
      blocked: false,
      requiresConfirmation: isSensitive && !canRunAutonomous,
      requiresHumanTakeover: false,
      takeoverReason: "",
    };
  }
}

module.exports = {
  BUILTIN_SITE_SKILLS,
  SITE_SKILL_TIERS,
  SiteSkillRegistry,
  validateSkillDefinition,
};
