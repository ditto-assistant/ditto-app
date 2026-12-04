export interface GatherResult {
  memories: unknown;
  web: unknown;
}

export default function gather(): GatherResult {
  const memories = tools.search_memories({
    queries: ["topics I am tracking", "open research questions"],
    since: "7 days ago",
  });
  const web = tools.search_web({
    queries: ["AI agent workflows release notes this week"],
  });
  return { memories, web };
}
