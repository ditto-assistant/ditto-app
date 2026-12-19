/**
 * The backend's sub-agent rule matcher (`inference.Profile.SubagentRule`), so
 * models-seen reports the rule each id matches under the routes the console
 * just saved. Keys match the requested id exactly, then provider- and
 * version-neutrally against the requested id, then the resolved model, then
 * `*`; a rule whose target is the model already served keeps it.
 */
const ANY = "*";

export function subagentModelKey(model: string): string {
  const id = model.trim().toLowerCase();
  return id.slice(id.lastIndexOf("/") + 1).replaceAll(".", "-");
}

export function subagentRule(
  routes: Record<string, string>,
  requested: string,
  resolved: string,
): { rule: string; model: string } | undefined {
  const pick = (key: string) => {
    const target = routes[key]?.trim() ?? "";
    if (!target) return undefined;
    const t = subagentModelKey(target);
    if (t === subagentModelKey(resolved) || t === subagentModelKey(requested))
      return { rule: key, model: "" };
    return { rule: key, model: target };
  };
  const keys = Object.keys(routes).sort();
  const exact = keys.find((key) => key === requested && pick(key));
  if (exact) return pick(exact);
  for (const want of [subagentModelKey(requested), subagentModelKey(resolved)]) {
    for (const key of keys) {
      if (key === ANY || subagentModelKey(key) !== want) continue;
      const hit = pick(key);
      if (hit) return hit;
    }
  }
  return pick(ANY);
}
