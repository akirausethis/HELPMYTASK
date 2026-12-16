import { and, eq, getDb, isNull, lte, recallRecordings } from "@helpmytask/db";
import {
  deleteStoredObject,
  listStoredObjectsByPrefix,
} from "@helpmytask/storage";
import { inngest } from "../client";

export const temporaryFileCleanupFunction = inngest.createFunction(
  {
    id: "temporary-file-cleanup",
    retries: 1,
    triggers: [{ cron: "0 3 * * *" }],
  },
  async ({ step }) => {
    const expiredAudioCount = await step.run(
      "purge-expired-recall-recordings",
      async () => {
        const db = getDb();
        const now = new Date();

        const expired = await db
          .select()
          .from(recallRecordings)
          .where(
            and(
              isNull(recallRecordings.deletedAt),
              lte(recallRecordings.retainedUntil, now)
            )
          )
          .limit(200);

        let deleted = 0;
        for (const rec of expired) {
          await deleteStoredObject(rec.storageKey).catch(() => undefined);
          await db
            .update(recallRecordings)
            .set({ deletedAt: now })
            .where(eq(recallRecordings.id, rec.id));
          deleted += 1;
        }
        return deleted;
      }
    );

    const tmpDeletedCount = await step.run(
      "purge-stale-tmp-objects",
      async () => {
        if (
          !process.env.CLOUDFLARE_ACCOUNT_ID ||
          !process.env.CLOUDFLARE_R2_ACCESS_KEY_ID
        ) {
          return 0;
        }

        const cutoffMs = Date.now() - 24 * 60 * 60 * 1000;
        const objects = await listStoredObjectsByPrefix("tmp/");
        let count = 0;

        for (const obj of objects) {
          if (obj.lastModified && obj.lastModified.getTime() < cutoffMs) {
            await deleteStoredObject(obj.key).catch(() => undefined);
            count += 1;
          }
        }
        return count;
      }
    );

    return {
      expiredAudioCount,
      tmpDeletedCount,
    };
  }
);
