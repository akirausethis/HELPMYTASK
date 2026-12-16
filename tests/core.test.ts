import { describe, expect, it } from "vitest";
import {
  createWorkspaceSchema,
  enforceRateLimit,
  MemorySlidingWindowRateLimiter,
  RateLimitError,
  serializeError,
  UnauthorizedError,
  updateWorkspaceSchema,
  ValidationError,
} from "../packages/core/src";

describe("@helpmytask/core validation & rate limiting", () => {
  it("validates workspace creation payload and defaults language to en", () => {
    const parsed = createWorkspaceSchema.parse({
      title: "Hukum Perdata",
      description: "Semester 3 notes",
    });
    expect(parsed.title).toBe("Hukum Perdata");
    expect(parsed.defaultLanguage).toBe("en");
  });

  it("rejects empty workspace updates", () => {
    const result = updateWorkspaceSchema.safeParse({});
    expect(result.success).toBe(false);
  });

  it("serializes AppError consistently without leaking stack traces", () => {
    const { status, body } = serializeError(new UnauthorizedError());
    expect(status).toBe(401);
    expect(body).toEqual({
      error: {
        code: "UNAUTHORIZED",
        message: "Authentication required",
      },
    });

    const val = serializeError(new ValidationError("Bad input", { field: "title" }));
    expect(val.status).toBe(400);
    expect(val.body.error.details).toEqual({ field: "title" });
  });

  it("enforces sliding-window rate limits", async () => {
    const limiter = new MemorySlidingWindowRateLimiter();
    await enforceRateLimit("test:key", 2, 60_000, limiter);
    await enforceRateLimit("test:key", 2, 60_000, limiter);

    await expect(
      enforceRateLimit("test:key", 2, 60_000, limiter)
    ).rejects.toBeInstanceOf(RateLimitError);
  });
});
