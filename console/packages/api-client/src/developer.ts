import { fetchDitto } from "@heyditto/console-core";

export type DeveloperOverview = {
  generatedAt: string;
  accountCreatedAt?: string | null;
  windowDays: number;
  trackedSince: string | null;
  spend: number;
  saved: number;
  requests: number;
  inputTokens: number;
  outputTokens: number;
  tracedRequests: number;
  memoryInjections: number;
  memoryRequests: number;
  sessions: number;
  sessions24h: number;
  longestSessionSeconds: number;
  peakActiveSessions: number;
  activeSessions: number;
  sessionIdleSeconds: number;
  peakParallelStreams: number | null;
  activity: { date: string; requests: number }[];
  timeline: { at: string; endpointId: string; spend: number; saved: number; requests: number }[];
  breakdown: {
    model: string;
    category: string;
    requests: number;
    inputTokens: number;
    outputTokens: number;
  }[];
  strategies: { strategy: string; saved: number; tokens: number }[];
  routers: {
    id: string;
    name: string;
    slug: string;
    companyId: string | null;
    memoryId: string;
    deleted: boolean;
    spend: number;
    tokens: number;
    requests: number;
  }[];
  recentSessions: {
    id: string;
    endpointId: string;
    harness: string;
    model: string;
    turns: number;
    firstSeenAt: string;
    lastSeenAt: string;
    activity: "active" | "idle";
  }[];
};

export const developerAPI = {
  overview(days: number, company = ""): Promise<DeveloperOverview> {
    return fetchDitto(
      "/api/v5/developer/overview?" + new URLSearchParams({ days: String(days), company }),
    );
  },
};
