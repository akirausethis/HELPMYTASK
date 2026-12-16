import { z } from "zod";
import { ConfigurationError } from "./errors";

const databaseEnvSchema = z.object({
  DATABASE_URL: z
    .string()
    .trim()
    .refine(
      (val) => val.startsWith("postgres://") || val.startsWith("postgresql://"),
      "DATABASE_URL must be a PostgreSQL connection string"
    ),
  DIRECT_DATABASE_URL: z.string().optional(),
});

const authEnvSchema = z.object({
  BETTER_AUTH_SECRET: z
    .string()
    .min(32, "BETTER_AUTH_SECRET must be at least 32 characters"),
  BETTER_AUTH_URL: z.string().url().optional(),
  NEXT_PUBLIC_APP_URL: z.string().url().optional(),
});

const r2EnvSchema = z.object({
  CLOUDFLARE_ACCOUNT_ID: z.string().min(1, "CLOUDFLARE_ACCOUNT_ID is required"),
  CLOUDFLARE_R2_ACCESS_KEY_ID: z
    .string()
    .min(1, "CLOUDFLARE_R2_ACCESS_KEY_ID is required"),
  CLOUDFLARE_R2_SECRET_ACCESS_KEY: z
    .string()
    .min(1, "CLOUDFLARE_R2_SECRET_ACCESS_KEY is required"),
  CLOUDFLARE_R2_BUCKET_NAME: z
    .string()
    .min(1, "CLOUDFLARE_R2_BUCKET_NAME is required"),
});

export function isManagedCloudDeployment(): boolean {
  return Boolean(
    process.env.VERCEL ||
      process.env.FLY_APP_NAME ||
      process.env.RAILWAY_ENVIRONMENT ||
      process.env.RENDER
  );
}

export function getDatabaseMode(): "neon" | "local-pglite" {
  return databaseEnvSchema.safeParse(process.env).success
    ? "neon"
    : "local-pglite";
}

export function getStorageMode(): "r2" | "local-disk" {
  return r2EnvSchema.safeParse(process.env).success ? "r2" : "local-disk";
}

export function isInngestEnabled(): boolean {
  return Boolean(
    process.env.INNGEST_EVENT_KEY?.trim() ||
      process.env.INNGEST_SIGNING_KEY?.trim() ||
      process.env.INNGEST_DEV === "1" ||
      process.env.INNGEST_DEV === "true"
  );
}

export function getDatabaseEnv() {
  const parsed = databaseEnvSchema.safeParse(process.env);
  if (!parsed.success) {
    throw new ConfigurationError(
      "Database environment variables are not configured (DATABASE_URL)"
    );
  }
  return parsed.data;
}

export function getR2Env() {
  const parsed = r2EnvSchema.safeParse(process.env);
  if (!parsed.success) {
    throw new ConfigurationError(
      "Cloudflare R2 environment variables are not configured"
    );
  }
  return parsed.data;
}

export function getServiceReadiness() {
  const databaseMode = getDatabaseMode();
  const storageMode = getStorageMode();
  const inngestConfigured = isInngestEnabled();

  return {
    databaseConfigured:
      databaseMode === "neon" || !isManagedCloudDeployment(),
    databaseMode,
    authConfigured:
      authEnvSchema.safeParse(process.env).success ||
      !isManagedCloudDeployment(),
    storageConfigured: storageMode === "r2" || !isManagedCloudDeployment(),
    storageMode,
    geminiConfigured: Boolean(process.env.GEMINI_API_KEY?.trim()),
    deepgramConfigured: Boolean(process.env.DEEPGRAM_API_KEY?.trim()),
    inngestConfigured,
    backgroundMode: inngestConfigured ? "inngest" : "local-direct",
  };
}
