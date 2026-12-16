import { describe, expect, it, vi } from "vitest";
import { verifyWorkerAuth } from "../apps/worker/src/index";

vi.mock("next/headers", () => ({
  headers: async () => new Headers(),
}));

const mockGetSession = vi.fn(async () => null as null | { user: { id: string } });

vi.mock("@/lib/auth", () => ({
  getAuth: () => ({
    api: {
      getSession: mockGetSession,
    },
  }),
}));

describe("@helpmytask/worker auth & @helpmytask/web API guards", () => {
  it("rejects worker requests when WORKER_SHARED_SECRET is unset or mismatched", () => {
    const prev = process.env.WORKER_SHARED_SECRET;
    delete process.env.WORKER_SHARED_SECRET;
    expect(verifyWorkerAuth("Bearer anything")).toBe(false);

    process.env.WORKER_SHARED_SECRET = "super-secret-token";
    expect(verifyWorkerAuth(undefined)).toBe(false);
    expect(verifyWorkerAuth("Bearer wrong")).toBe(false);
    expect(verifyWorkerAuth("Bearer super-secret-token")).toBe(true);

    if (prev !== undefined) process.env.WORKER_SHARED_SECRET = prev;
    else delete process.env.WORKER_SHARED_SECRET;
  });

  it("returns 401 JSON when GET /api/workspaces is called unauthenticated", async () => {
    mockGetSession.mockResolvedValueOnce(null);
    const { GET } = await import("../apps/web/src/app/api/workspaces/route");
    const response = await GET(new Request("http://localhost:3000/api/workspaces"));
    expect(response.status).toBe(401);
    const body = await response.json();
    expect(body).toEqual({
      error: {
        code: "UNAUTHORIZED",
        message: "Authentication required",
      },
    });
  });

  it("returns 400 VALIDATION_ERROR on invalid workspace UUID when authenticated", async () => {
    mockGetSession.mockResolvedValueOnce({ user: { id: "user-1" } });
    const { GET } = await import(
      "../apps/web/src/app/api/workspaces/[workspaceId]/route"
    );
    const response = await GET(
      new Request("http://localhost:3000/api/workspaces/not-a-uuid"),
      { params: Promise.resolve({ workspaceId: "not-a-uuid" }) }
    );
    expect(response.status).toBe(400);
    const body = await response.json();
    expect(body.error.code).toBe("VALIDATION_ERROR");
  });

  it("returns safe readiness flags on GET /api/health without leaking secrets", async () => {
    const { GET } = await import("../apps/web/src/app/api/health/route");
    const response = await GET();
    expect(response.status).toBe(200);
    const body = await response.json();
    expect(body.status).toBe("ok");
    expect(body.phase).toBe("phase-1-foundation");
    expect(typeof body.readiness.databaseConfigured).toBe("boolean");
  });
});
