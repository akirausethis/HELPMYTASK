import { describe, expect, it, vi } from "vitest";
import {
  getActiveRateLimiter,
  MemorySlidingWindowRateLimiter,
  UpstashRestRateLimiter,
} from "../packages/core/src";
import { evaluateQuotaDecision } from "../apps/web/src/lib/quota";

vi.mock("next/headers", () => ({
  headers: async () => new Headers(),
}));

const mockSession = vi.fn(async () => null as null | { user: { id: string } });

vi.mock("@/lib/auth", () => ({
  getAuth: () => ({
    api: {
      getSession: mockSession,
    },
  }),
}));

describe("Phase 8 Security, Authorization & Quota Enforcement", () => {
  it("blocks unauthenticated callers (401) across every protected API domain", async () => {
    mockSession.mockResolvedValue(null);

    const routes = [
      () =>
        import("../apps/web/src/app/api/workspaces/route").then((m) =>
          m.GET(new Request("http://localhost:3000/api/workspaces"))
        ),
      () =>
        import("../apps/web/src/app/api/documents/route").then((m) =>
          m.GET(
            new Request(
              "http://localhost:3000/api/documents?workspaceId=11111111-1111-4111-8111-111111111111"
            )
          )
        ),
      () =>
        import("../apps/web/src/app/api/knowledge/route").then((m) =>
          m.GET(
            new Request(
              "http://localhost:3000/api/knowledge?workspaceId=11111111-1111-4111-8111-111111111111&q=test"
            )
          )
        ),
      () =>
        import("../apps/web/src/app/api/flashcards/route").then((m) =>
          m.GET(
            new Request(
              "http://localhost:3000/api/flashcards?workspaceId=11111111-1111-4111-8111-111111111111"
            )
          )
        ),
      () =>
        import("../apps/web/src/app/api/quizzes/route").then((m) =>
          m.GET(
            new Request(
              "http://localhost:3000/api/quizzes?workspaceId=11111111-1111-4111-8111-111111111111"
            )
          )
        ),
      () =>
        import("../apps/web/src/app/api/active-recall/route").then((m) =>
          m.GET(
            new Request(
              "http://localhost:3000/api/active-recall?workspaceId=11111111-1111-4111-8111-111111111111"
            )
          )
        ),
      () =>
        import("../apps/web/src/app/api/assignments/route").then((m) =>
          m.GET(
            new Request(
              "http://localhost:3000/api/assignments?workspaceId=11111111-1111-4111-8111-111111111111"
            )
          )
        ),
      () =>
        import("../apps/web/src/app/api/podcasts/route").then((m) =>
          m.GET(
            new Request(
              "http://localhost:3000/api/podcasts?workspaceId=11111111-1111-4111-8111-111111111111"
            )
          )
        ),
      () =>
        import("../apps/web/src/app/api/visual-learning/route").then((m) =>
          m.GET(
            new Request(
              "http://localhost:3000/api/visual-learning?workspaceId=11111111-1111-4111-8111-111111111111"
            )
          )
        ),
      () =>
        import("../apps/web/src/app/api/jobs/route").then((m) =>
          m.GET(
            new Request(
              "http://localhost:3000/api/jobs?workspaceId=11111111-1111-4111-8111-111111111111"
            )
          )
        ),
      () =>
        import("../apps/web/src/app/api/settings/route").then((m) =>
          m.GET(new Request("http://localhost:3000/api/settings"), {
            params: Promise.resolve({}),
          })
        ),
    ];

    for (const invoke of routes) {
      const res = await invoke();
      expect(res.status).toBe(401);
    }
  });

  it("enforces subscription quota boundaries accurately", () => {
    const ok = evaluateQuotaDecision({
      usedUnits: 120000,
      limitUnits: 500000,
      categoryLabel: "AI token",
    });
    expect(ok.allowed).toBe(true);
    expect(ok.remaining).toBe(380000);

    const exceeded = evaluateQuotaDecision({
      usedUnits: 60,
      limitUnits: 60,
      categoryLabel: "video seconds",
    });
    expect(exceeded.allowed).toBe(false);
    expect(exceeded.message).toContain("Monthly video seconds quota reached");
  });

  it("selects UpstashRestRateLimiter when Redis env vars are configured and memory fallback otherwise", () => {
    const prevUrl = process.env.UPSTASH_REDIS_REST_URL;
    const prevTok = process.env.UPSTASH_REDIS_REST_TOKEN;

    delete process.env.UPSTASH_REDIS_REST_URL;
    delete process.env.UPSTASH_REDIS_REST_TOKEN;
    expect(getActiveRateLimiter()).toBeInstanceOf(
      MemorySlidingWindowRateLimiter
    );

    process.env.UPSTASH_REDIS_REST_URL = "https://example.upstash.io";
    process.env.UPSTASH_REDIS_REST_TOKEN = "token";
    expect(getActiveRateLimiter()).toBeInstanceOf(UpstashRestRateLimiter);

    if (prevUrl !== undefined) process.env.UPSTASH_REDIS_REST_URL = prevUrl;
    else delete process.env.UPSTASH_REDIS_REST_URL;

    if (prevTok !== undefined) process.env.UPSTASH_REDIS_REST_TOKEN = prevTok;
    else delete process.env.UPSTASH_REDIS_REST_TOKEN;
  });
});
