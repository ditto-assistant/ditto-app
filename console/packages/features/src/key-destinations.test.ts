import { describe, expect, it } from "vitest";
import {
  CATEGORIES,
  DESTINATIONS,
  destination,
  destinationsIn,
  initialValues,
  type QuickSetupTarget,
  REPO_PLACEHOLDER,
  shq,
} from "./endpoints/key-destinations";

const CTX = { slug: "klyro", baseUrl: "https://api.test/v1", key: "ditto_inf_secret" };
const PLAINTEXT = CTX.key;

/**
 * The flags each destination's "mint straight into …" command uses. These must
 * stay in step with `endpoints keys create` in ditto-cli — a command this page
 * prints that the CLI rejects is worse than no command at all.
 */
const CLI_FLAGS: Record<string, string[]> = {
  github: ["--gh-secret", "--repo"],
  gitlab: ["--gitlab-var", "--project"],
  aws: ["--aws-secret", "--region"],
  gcloud: ["--gcp-secret", "--project"],
  azure: ["--az-secret", "--key-vault"],
  "1password": ["--op-item", "--op-vault"],
  vault: ["--vault-secret", "--mount", "--field"],
  doppler: ["--doppler-secret", "--project", "--doppler-config"],
  cloudflare: ["--cf-secret", "--worker"],
  vercel: ["--vercel-env", "--vercel-target"],
  kubernetes: ["--k8s-secret", "--namespace", "--k8s-key"],
  fly: ["--fly-secret", "--app"],
};

const delegating = DESTINATIONS.filter((d) => d.cli);

/** Undoes shq() for a run of single-quoted shell words, as a shell would. */
function unshq(line: string): string[] {
  return line
    .split(/(?<=')\s+(?=')/)
    .map((word) => word.replace(/^'|'$/g, "").replace(/'\\''/g, "'"));
}

describe("key destinations", () => {
  it("groups every destination under a category tab", () => {
    for (const d of DESTINATIONS) {
      expect(CATEGORIES.map((c) => c.value)).toContain(d.category);
      expect(destinationsIn(d.category)).toContain(d);
    }
    // Every category has at least one destination, so picking one never lands
    // on an empty tab.
    for (const c of CATEGORIES) expect(destinationsIn(c.value).length).toBeGreaterThan(0);
  });

  it("covers the destinations the CLI can write to", () => {
    expect(delegating.map((d) => d.id)).toEqual(Object.keys(CLI_FLAGS));
  });

  it.each(delegating.map((d) => [d.id, d] as const))(
    "%s leads with the CLI mint command",
    (id, d) => {
      const blocks = d.blocks(initialValues(id as QuickSetupTarget), CTX);
      const mint = blocks[0];
      expect(mint.title).toMatch(/^Mint straight into /);
      expect(mint.code).toContain(`npx @heyditto/cli@latest endpoints keys create ${CTX.slug} `);
      for (const flag of CLI_FLAGS[id]) expect(mint.code).toContain(`${flag} `);
      // The recommended path mints its own key, so the current one must not appear.
      expect(mint.code).not.toContain(PLAINTEXT);
    },
  );

  it.each(delegating.map((d) => [d.id, d] as const))(
    "%s keeps the key off argv everywhere",
    (id, d) => {
      for (const block of d.blocks(initialValues(id as QuickSetupTarget), CTX)) {
        if (!block.code.includes(PLAINTEXT)) continue;
        // Any snippet carrying the plaintext must pipe it in: a value in argv is
        // readable by every process on the machine through `ps`.
        expect(block.code, `${id} / ${block.title}`).toMatch(/^printf /);
        expect(block.code, `${id} / ${block.title}`).toContain("|");
      }
    },
  );

  it.each(delegating.map((d) => [d.id, d] as const))(
    "%s names its own CLI in every block",
    (id, d) => {
      const blocks = d.blocks(initialValues(id as QuickSetupTarget), CTX);
      expect(blocks.length).toBeGreaterThanOrEqual(3);
      expect(
        blocks.some((b) => b.code.includes(`| ${d.cli}`) || b.code.includes(`${d.cli} `)),
      ).toBe(true);
      // Something always explains how to consume it.
      expect(blocks.some((b) => b.code.includes(CTX.baseUrl) || b.code.includes("op://"))).toBe(
        true,
      );
    },
  );

  it("escapes operator input into the shell", () => {
    const github = destination("github");
    const [mint, manual] = github.blocks({ name: "MY KEY'S", repo: "acme/app" }, CTX);
    expect(mint.code).toContain("--gh-secret 'MY KEY'\\''S'");
    expect(manual.code).toContain("gh secret set 'MY KEY'\\''S' --repo 'acme/app'");
    expect(shq("a'b")).toBe("'a'\\''b'");
  });

  it("falls back to each field's placeholder so a command is never half-written", () => {
    const [mint] = destination("github").blocks({ name: "", repo: "" }, CTX);
    expect(mint.code).toContain("--gh-secret 'DITTO_INFERENCE_KEY'");
    expect(mint.code).toContain(`--repo '${REPO_PLACEHOLDER}'`);
  });

  it("uses a shell variable when no key was just minted", () => {
    for (const d of delegating) {
      for (const block of d.blocks(initialValues(d.id), {
        slug: "k",
        baseUrl: "https://api.test/v1",
      })) {
        expect(block.code).not.toContain("undefined");
      }
      const manual = d.blocks(initialValues(d.id), {
        slug: "k",
        baseUrl: "https://api.test/v1",
      })[1];
      expect(manual.code).toContain("$DITTO_INFERENCE_KEY");
      expect(manual.code).not.toContain("'$DITTO_INFERENCE_KEY'");
    }
  });

  it("stores AWS and Azure values through a file the CLI reads, not --value", () => {
    const [, awsManual] = destination("aws").blocks(initialValues("aws"), CTX);
    expect(awsManual.code).toContain("--secret-string file:///dev/stdin");
    expect(awsManual.code).not.toContain(`--secret-string ${PLAINTEXT}`);
    const [, azManual] = destination("azure").blocks(initialValues("azure"), CTX);
    expect(azManual.code).toContain("--file /dev/stdin");
    expect(azManual.code).not.toContain("--value");
  });

  it("keeps the 1Password template valid whatever the title contains", () => {
    const [, manual] = destination("1password").blocks(
      { name: `He said "100%" it's fine`, vault: "Eng" },
      CTX,
    );
    const quoted = manual.code.slice(
      "printf ".length,
      manual.code.lastIndexOf(" | op item create"),
    );
    // Undo the shell quoting the way a shell would, then what printf does:
    // %% becomes a literal %, %s becomes the credential.
    const [format] = unshq(quoted);
    const rendered = format.replaceAll("\\\\", "\\").replace(/%%/g, "%").replace("%s", PLAINTEXT);
    const item = JSON.parse(rendered);
    expect(item.title).toBe(`He said "100%" it's fine`);
    expect(item.fields[0].value).toBe(PLAINTEXT);
    expect(manual.code).toContain("op item create --vault 'Eng' -");
  });

  it("gives coding agents no key at all", () => {
    const blocks = destination("agents").blocks({}, CTX);
    expect(blocks.map((b) => b.title)).toEqual(["Claude Code", "Codex"]);
    for (const b of blocks) expect(b.code).not.toContain(PLAINTEXT);
    expect(destination("agents").cli).toBeUndefined();
  });
});
