import { betterAuth } from "better-auth";
import { drizzleAdapter } from "@better-auth/drizzle-adapter";
import { getAuthEnv } from "@helpmytask/core/server";
import {
  accounts,
  ensureDbReady,
  getDb,
  sessions,
  subscriptions,
  users,
  verifications,
} from "@helpmytask/db";

function createAuthInstance() {
  const env = getAuthEnv();
  const db = getDb();

  const trustedOrigins = Array.from(
    new Set(
      [
        "http://localhost:3000",
        "http://127.0.0.1:3000",
        "http://localhost:3001",
        "http://127.0.0.1:3001",
        env.BETTER_AUTH_URL,
        env.NEXT_PUBLIC_APP_URL,
      ].filter((origin): origin is string => Boolean(origin))
    )
  );

  return betterAuth({
    secret: env.BETTER_AUTH_SECRET,
    baseURL:
      env.BETTER_AUTH_URL ||
      env.NEXT_PUBLIC_APP_URL ||
      "http://localhost:3000",
    trustedOrigins,
    database: drizzleAdapter(db, {
      provider: "pg",
      schema: {
        user: users,
        session: sessions,
        account: accounts,
        verification: verifications,
      },
    }),
    emailAndPassword: {
      enabled: true,
      minPasswordLength: 8,
    },
    user: {
      additionalFields: {
        preferredLanguage: {
          type: "string",
          required: false,
          defaultValue: "en",
        },
        retentionDaysAudio: {
          type: "number",
          required: false,
          defaultValue: 30,
        },
      },
    },
    databaseHooks: {
      user: {
        create: {
          after: async (createdUser) => {
            const periodStart = new Date();
            const periodEnd = new Date(periodStart);
            periodEnd.setMonth(periodEnd.getMonth() + 1);

            await db
              .insert(subscriptions)
              .values({
                userId: createdUser.id,
                planTier: "free",
                status: "active",
                currentPeriodStart: periodStart,
                currentPeriodEnd: periodEnd,
              })
              .onConflictDoNothing();
          },
        },
      },
    },
  });
}

type AuthInstance = ReturnType<typeof createAuthInstance>;

const globalForAuth = globalThis as unknown as {
  __helpmytaskAuth?: AuthInstance;
};

export function getAuth(): AuthInstance {
  if (!globalForAuth.__helpmytaskAuth) {
    globalForAuth.__helpmytaskAuth = createAuthInstance();
  }
  return globalForAuth.__helpmytaskAuth;
}

export async function getReadyAuth(): Promise<AuthInstance> {
  await ensureDbReady();
  return getAuth();
}
