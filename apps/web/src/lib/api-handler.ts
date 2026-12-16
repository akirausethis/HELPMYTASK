import { headers } from "next/headers";
import { NextResponse } from "next/server";
import {
  ForbiddenError,
  NotFoundError,
  UnauthorizedError,
  ValidationError,
  serializeError,
} from "@helpmytask/core";
import {
  and,
  ensureDbReady,
  eq,
  getDb,
  workspaceMembers,
  workspaces,
} from "@helpmytask/db";
import { z } from "zod";
import { getAuth } from "./auth";

async function resolveAuthInstance() {
  const auth = getAuth();
  if ("handler" in auth) {
    await ensureDbReady();
  }
  return auth;
}

export async function getOptionalSession() {
  const reqHeaders = await headers();
  if (process.env.NEXT_PHASE === "phase-production-build") {
    return null;
  }
  try {
    const auth = await resolveAuthInstance();
    return await auth.api.getSession({ headers: reqHeaders });
  } catch {
    return null;
  }
}

export async function requireSession() {
  const reqHeaders = await headers();
  const auth = await resolveAuthInstance();
  const session = await auth.api.getSession({ headers: reqHeaders });
  if (!session) {
    throw new UnauthorizedError();
  }
  return session;
}

const ROLE_WEIGHT: Record<"viewer" | "editor" | "owner", number> = {
  viewer: 1,
  editor: 2,
  owner: 3,
};

export async function requireWorkspaceAccess(
  workspaceId: string,
  userId: string,
  minimumRole: "viewer" | "editor" | "owner" = "viewer"
) {
  const uuidCheck = z.string().uuid().safeParse(workspaceId);
  if (!uuidCheck.success) {
    throw new ValidationError("Invalid workspace ID format");
  }

  await ensureDbReady();
  const db = getDb();
  const rows = await db
    .select({
      workspace: workspaces,
      role: workspaceMembers.role,
    })
    .from(workspaces)
    .innerJoin(
      workspaceMembers,
      and(
        eq(workspaceMembers.workspaceId, workspaces.id),
        eq(workspaceMembers.userId, userId)
      )
    )
    .where(eq(workspaces.id, workspaceId))
    .limit(1);

  const match = rows[0];
  if (!match) {
    throw new NotFoundError("Workspace not found or access denied");
  }

  if (ROLE_WEIGHT[match.role] < ROLE_WEIGHT[minimumRole]) {
    throw new ForbiddenError(
      `This operation requires ${minimumRole} permissions`
    );
  }

  return match;
}

export async function parseJsonBody<T extends z.ZodType>(
  req: Request,
  schema: T
): Promise<z.infer<T>> {
  let raw: unknown;
  try {
    raw = await req.json();
  } catch {
    throw new ValidationError("Request body must be valid JSON");
  }

  const parsed = schema.safeParse(raw);
  if (!parsed.success) {
    throw new ValidationError("Validation failed", parsed.error.flatten());
  }

  return parsed.data;
}

export function withApiHandler(
  handler: (
    req: Request,
    context?: { params: Promise<Record<string, string>> }
  ) => Promise<NextResponse>
) {
  return async (
    req: Request,
    context?: { params: Promise<Record<string, string>> }
  ): Promise<NextResponse> => {
    try {
      return await handler(req, context);
    } catch (error) {
      const { status, body } = serializeError(error);
      if (status >= 500) {
        console.error("[API_ERROR]", error);
      }
      return NextResponse.json(body, { status });
    }
  };
}
