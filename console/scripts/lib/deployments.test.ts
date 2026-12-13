import { readFileSync } from "node:fs";
import { expect, it } from "vitest";

it.each([
  ["admin", "admin"],
  ["platform", "developer"],
])("keeps the %s Worker paired with its own SPA and preview versions", (app, kind) => {
  const read = (file: string) => readFileSync(`apps/${app}/${file}`, "utf8");
  expect(JSON.parse(read("package.json")).name).toBe(`@heyditto/console-${app}`);
  expect(read("index.html")).toContain(`data-console-kind="${kind}"`);
  const worker = read("wrangler.jsonc");
  expect(worker).toContain(`"name": "console-${app}"`);
  expect(worker).toContain('"preview_urls": true');
  expect(worker).toContain('"directory": "./dist/client"');
  expect(worker).toContain('"not_found_handling": "single-page-application"');
});
