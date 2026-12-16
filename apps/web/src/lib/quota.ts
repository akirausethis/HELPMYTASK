import { ForbiddenError } from "@helpmytask/core";
import {
  and,
  eq,
  getDb,
  gte,
  inArray,
  sql,
  subscriptions,
  usageRecords,
} from "@helpmytask/db";

export type QuotaCheckCategory = "llm" | "audio" | "video";

export function evaluateQuotaDecision(params: {
  usedUnits: number;
  limitUnits: number;
  categoryLabel: string;
}): { allowed: boolean; remaining: number; message?: string } {
  const remaining = Math.max(0, params.limitUnits - params.usedUnits);
  if (params.usedUnits >= params.limitUnits) {
    return {
      allowed: false,
      remaining: 0,
      message: `Monthly ${params.categoryLabel} quota reached (${params.usedUnits}/${params.limitUnits}). Upgrade plan or wait for the next billing period.`,
    };
  }
  return { allowed: true, remaining };
}

/**
 * Verifies user subscription quota for the active billing period before queueing
 * expensive AI/media jobs.
 */
export async function assertQuotaAvailable(
  userId: string,
  category: QuotaCheckCategory
): Promise<void> {
  const db = getDb();
  const [sub] = await db
    .select()
    .from(subscriptions)
    .where(eq(subscriptions.userId, userId))
    .limit(1);

  if (!sub) {
    return;
  }

  const periodStart = sub.currentPeriodStart;

  if (category === "llm") {
    const rows = await db
      .select({
        total: sql<number>`coalesce(sum(${usageRecords.units}), 0)::bigint`,
      })
      .from(usageRecords)
      .where(
        and(
          eq(usageRecords.userId, userId),
          inArray(usageRecords.category, ["llm_tokens", "embedding_tokens"]),
          gte(usageRecords.createdAt, periodStart)
        )
      );

    const decision = evaluateQuotaDecision({
      usedUnits: Number(rows[0]?.total ?? 0),
      limitUnits: sub.monthlyTokenLimit,
      categoryLabel: "AI token",
    });
    if (!decision.allowed) throw new ForbiddenError(decision.message);
  } else if (category === "audio") {
    const rows = await db
      .select({
        total: sql<number>`coalesce(sum(${usageRecords.units}), 0)::bigint`,
      })
      .from(usageRecords)
      .where(
        and(
          eq(usageRecords.userId, userId),
          eq(usageRecords.category, "stt_seconds"),
          gte(usageRecords.createdAt, periodStart)
        )
      );

    const usedMinutes = Math.floor(Number(rows[0]?.total ?? 0) / 60);
    const decision = evaluateQuotaDecision({
      usedUnits: usedMinutes,
      limitUnits: sub.monthlyAudioMinutesLimit,
      categoryLabel: "audio minutes",
    });
    if (!decision.allowed) throw new ForbiddenError(decision.message);
  } else if (category === "video") {
    const rows = await db
      .select({
        total: sql<number>`coalesce(sum(${usageRecords.units}), 0)::bigint`,
      })
      .from(usageRecords)
      .where(
        and(
          eq(usageRecords.userId, userId),
          eq(usageRecords.category, "video_seconds"),
          gte(usageRecords.createdAt, periodStart)
        )
      );

    const decision = evaluateQuotaDecision({
      usedUnits: Number(rows[0]?.total ?? 0),
      limitUnits: sub.monthlyVideoSecondsLimit,
      categoryLabel: "video seconds",
    });
    if (!decision.allowed) throw new ForbiddenError(decision.message);
  }
}
