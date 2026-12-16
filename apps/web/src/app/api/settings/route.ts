import { NextResponse } from "next/server";
import { updateProfileSettingsSchema } from "@helpmytask/core";
import {
  eq,
  getDb,
  sql,
  subscriptions,
  usageRecords,
  users,
  workspaces,
} from "@helpmytask/db";
import {
  deleteStoredObject,
  listStoredObjectsByPrefix,
} from "@helpmytask/storage";
import {
  parseJsonBody,
  requireSession,
  withApiHandler,
} from "@/lib/api-handler";

export const GET = withApiHandler(async () => {
  const session = await requireSession();
  const db = getDb();

  const [userRow] = await db
    .select({
      id: users.id,
      name: users.name,
      email: users.email,
      preferredLanguage: users.preferredLanguage,
      retentionDaysAudio: users.retentionDaysAudio,
      createdAt: users.createdAt,
    })
    .from(users)
    .where(eq(users.id, session.user.id))
    .limit(1);

  const [subRow] = await db
    .select()
    .from(subscriptions)
    .where(eq(subscriptions.userId, session.user.id))
    .limit(1);

  const usageSummary = await db
    .select({
      category: usageRecords.category,
      totalUnits: sql<number>`coalesce(sum(${usageRecords.units}), 0)::bigint`,
    })
    .from(usageRecords)
    .where(eq(usageRecords.userId, session.user.id))
    .groupBy(usageRecords.category);

  return NextResponse.json({
    profile: userRow
      ? {
          ...userRow,
          createdAt: userRow.createdAt.toISOString(),
        }
      : null,
    subscription: subRow
      ? {
          planTier: subRow.planTier,
          status: subRow.status,
          monthlyTokenLimit: subRow.monthlyTokenLimit,
          monthlyAudioMinutesLimit: subRow.monthlyAudioMinutesLimit,
          monthlyVideoSecondsLimit: subRow.monthlyVideoSecondsLimit,
          currentPeriodStart: subRow.currentPeriodStart.toISOString(),
          currentPeriodEnd: subRow.currentPeriodEnd.toISOString(),
        }
      : null,
    usage: usageSummary.map((row) => ({
      category: row.category,
      totalUnits: Number(row.totalUnits),
    })),
  });
});

export const PATCH = withApiHandler(async (req) => {
  const session = await requireSession();
  const input = await parseJsonBody(req, updateProfileSettingsSchema);
  const db = getDb();

  const updateValues: Partial<typeof users.$inferInsert> = {
    updatedAt: new Date(),
  };

  if (input.name !== undefined) updateValues.name = input.name;
  if (input.preferredLanguage !== undefined) {
    updateValues.preferredLanguage = input.preferredLanguage;
  }
  if (input.retentionDaysAudio !== undefined) {
    updateValues.retentionDaysAudio = input.retentionDaysAudio;
  }

  const [updated] = await db
    .update(users)
    .set(updateValues)
    .where(eq(users.id, session.user.id))
    .returning({
      id: users.id,
      name: users.name,
      email: users.email,
      preferredLanguage: users.preferredLanguage,
      retentionDaysAudio: users.retentionDaysAudio,
    });

  return NextResponse.json({ profile: updated ?? null });
});

export const DELETE = withApiHandler(async () => {
  const session = await requireSession();
  const db = getDb();

  const ownedWorkspaces = await db
    .select({ id: workspaces.id })
    .from(workspaces)
    .where(eq(workspaces.ownerId, session.user.id));

  // Clean up private R2 objects for all owned workspaces
  if (
    process.env.CLOUDFLARE_ACCOUNT_ID &&
    process.env.CLOUDFLARE_R2_ACCESS_KEY_ID
  ) {
    for (const ws of ownedWorkspaces) {
      const objects = await listStoredObjectsByPrefix(`workspaces/${ws.id}/`).catch(
        () => []
      );
      await Promise.allSettled(objects.map((o) => deleteStoredObject(o.key)));
    }
  }

  await db.delete(users).where(eq(users.id, session.user.id));

  return NextResponse.json({ deleted: true });
});
