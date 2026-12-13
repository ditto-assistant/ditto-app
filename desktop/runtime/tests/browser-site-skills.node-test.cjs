"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const {
  SITE_SKILL_TIERS,
  SiteSkillRegistry,
} = require("../src/browser-site-skills.cjs");

test("SiteSkillRegistry ships built-in social packs for X, Instagram, and YouTube", () => {
  const reg = new SiteSkillRegistry();
  const ids = reg.list().map((s) => s.id).sort();
  assert.deepEqual(ids, ["instagram", "x", "youtube"]);

  const xMatch = reg.matchUrl("https://x.com/compose/post");
  assert.equal(xMatch.skill.id, "x");
  assert.equal(xMatch.isForbiddenPath, false);
  assert.equal(xMatch.recommendedTier, SITE_SKILL_TIERS.TIER0_DETERMINISTIC);

  const igSignup = reg.matchUrl("https://www.instagram.com/accounts/emailsignup/");
  assert.equal(igSignup.skill.id, "instagram");
  assert.equal(igSignup.isForbiddenPath, true);
  assert.equal(igSignup.recommendedTier, SITE_SKILL_TIERS.TIER2_FRONTIER_LLM);

  // Percent-encoded and double-slash variants are normalized before matching forbidden/login gates.
  const igEncodedSignup = reg.matchUrl("https://www.instagram.com//%61ccounts/emailsignup/");
  assert.equal(igEncodedSignup.isForbiddenPath, true);
  assert.equal(igEncodedSignup.recommendedTier, SITE_SKILL_TIERS.TIER2_FRONTIER_LLM);

  const ytStudio = reg.matchUrl("https://studio.youtube.com/channel/UC123/videos");
  assert.equal(ytStudio.skill.id, "youtube");
  assert.equal(ytStudio.skill.preferredTransport, "api_first_then_supervised_browser");
});

test("SiteSkillRegistry respects allowAutonomous for X/Instagram writes and enforces takeover on login/signup", () => {
  const reg = new SiteSkillRegistry();

  const xDefault = reg.classifyAction("https://x.com/home", "publish_post", { allowAutonomous: false });
  assert.equal(xDefault.requiresConfirmation, true);
  assert.equal(xDefault.blocked, false);

  const xAuto = reg.classifyAction("https://x.com/home", "publish_post", { allowAutonomous: true });
  assert.equal(xAuto.requiresConfirmation, false);

  const igLogin = reg.classifyAction("https://www.instagram.com/accounts/login/", "publish_photo", {
    allowAutonomous: true,
  });
  assert.equal(igLogin.requiresHumanTakeover, true);
  assert.equal(igLogin.takeoverReason, "authentication");

  const igSignup = reg.classifyAction("https://www.instagram.com/accounts/signup/", "publish_photo", {
    allowAutonomous: true,
  });
  assert.equal(igSignup.blocked, true);

  // Unknown sites fall through cleanly to Tier 1 decision model.
  const generic = reg.classifyAction("https://news.ycombinator.com/", "click");
  assert.equal(generic.matched, false);
  assert.equal(generic.tier, SITE_SKILL_TIERS.TIER1_DECISION_MODEL);
});

test("SiteSkillRegistry supports registering extensible Stage 2+ site packs", () => {
  const reg = new SiteSkillRegistry();
  reg.register({
    id: "linkedin",
    name: "LinkedIn",
    category: "social",
    hosts: ["linkedin.com", "www.linkedin.com"],
    capabilities: ["Compose_Post", "Schedule_Post"],
    sensitiveActions: ["publish_post"],
  });

  const matched = reg.matchUrl("https://www.linkedin.com/feed/");
  assert.equal(matched.skill.id, "linkedin");
  const action = reg.classifyAction("https://www.linkedin.com/feed/", "compose_post");
  assert.equal(action.tier, SITE_SKILL_TIERS.TIER0_DETERMINISTIC);

  // Conflicting host ownership across distinct skill IDs is rejected without mutating the registry.
  assert.throws(() =>
    reg.register({
      id: "hijack-x",
      hosts: ["x.com"],
    }),
  );
  assert.equal(reg.matchUrl("https://x.com/home").skill.id, "x");
});
