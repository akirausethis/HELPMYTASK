import { randomBytes } from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { z } from "zod";
import { isManagedCloudDeployment } from "./env";
import { ConfigurationError } from "./errors";

const authEnvSchema = z.object({
  BETTER_AUTH_SECRET: z
    .string()
    .min(32, "BETTER_AUTH_SECRET must be at least 32 characters"),
  BETTER_AUTH_URL: z.string().url().optional(),
  NEXT_PUBLIC_APP_URL: z.string().url().optional(),
});

let cachedProjectRoot: string | null = null;

/**
 * Resolves the monorepo root consistently whether invoked from repo root,
 * `apps/web`, or `apps/worker`. Server-only (uses node:fs).
 */
export function resolveProjectRoot(): string {
  if (cachedProjectRoot) return cachedProjectRoot;

  let current = process.cwd();
  for (let depth = 0; depth < 6; depth += 1) {
    if (
      fs.existsSync(path.join(current, "packages", "db", "drizzle")) ||
      fs.existsSync(path.join(current, "apps", "web", "package.json"))
    ) {
      cachedProjectRoot = current;
      return current;
    }
    const parent = path.dirname(current);
    if (parent === current) break;
    current = parent;
  }

  cachedProjectRoot = process.cwd();
  return cachedProjectRoot;
}

export function getLocalDataPath(...segments: string[]): string {
  const target = path.join(resolveProjectRoot(), ".data", ...segments);
  const parentDir = path.dirname(target);
  if (!fs.existsSync(parentDir)) {
    fs.mkdirSync(parentDir, { recursive: true });
  }
  return target;
}

function getOrCreateLocalAuthSecret(): string {
  const secretFile = getLocalDataPath("dev-auth-secret");
  try {
    if (fs.existsSync(secretFile)) {
      const existing = fs.readFileSync(secretFile, "utf8").trim();
      if (existing.length >= 32) {
        return existing;
      }
    }
    const generated = randomBytes(32).toString("hex");
    fs.writeFileSync(secretFile, `${generated}\n`, { mode: 0o600 });
    return generated;
  } catch {
    return randomBytes(32).toString("hex");
  }
}

export function getAuthEnv() {
  const parsed = authEnvSchema.safeParse(process.env);
  if (parsed.success) {
    return parsed.data;
  }

  if (!isManagedCloudDeployment()) {
    return {
      BETTER_AUTH_SECRET: getOrCreateLocalAuthSecret(),
      BETTER_AUTH_URL: process.env.BETTER_AUTH_URL || undefined,
      NEXT_PUBLIC_APP_URL: process.env.NEXT_PUBLIC_APP_URL || undefined,
    };
  }

  throw new ConfigurationError(
    "Authentication environment variables are not configured (BETTER_AUTH_SECRET)"
  );
}
