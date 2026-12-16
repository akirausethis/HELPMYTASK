import { NextResponse } from "next/server";
import { updateWorkspaceSchema } from "@helpmytask/core";
import { and, documents, eq, getDb, isNull, sql, workspaces } from "@helpmytask/db";
import {
  parseJsonBody,
  requireSession,
  requireWorkspaceAccess,
  withApiHandler,
} from "@/lib/api-handler";

export const GET = withApiHandler(async (_req, context) => {
  const session = await requireSession();
  const params = await context?.params;
  const workspaceId = params?.workspaceId ?? "";

  const { workspace, role } = await requireWorkspaceAccess(
    workspaceId,
    session.user.id,
    "viewer"
  );

  const db = getDb();
  const docCountRows = await db
    .select({ count: sql<number>`count(*)::int` })
    .from(documents)
    .where(
      and(eq(documents.workspaceId, workspace.id), isNull(documents.deletedAt))
    );

  return NextResponse.json({
    workspace: {
      id: workspace.id,
      ownerId: workspace.ownerId,
      title: workspace.title,
      description: workspace.description,
      defaultLanguage: workspace.defaultLanguage,
      role,
      documentCount: docCountRows[0]?.count ?? 0,
      archivedAt: workspace.archivedAt
        ? workspace.archivedAt.toISOString()
        : null,
      createdAt: workspace.createdAt.toISOString(),
      updatedAt: workspace.updatedAt.toISOString(),
    },
  });
});

export const PATCH = withApiHandler(async (req, context) => {
  const session = await requireSession();
  const params = await context?.params;
  const workspaceId = params?.workspaceId ?? "";

  await requireWorkspaceAccess(workspaceId, session.user.id, "editor");
  const input = await parseJsonBody(req, updateWorkspaceSchema);
  const db = getDb();

  const updateValues: Partial<typeof workspaces.$inferInsert> = {
    updatedAt: new Date(),
  };

  if (input.title !== undefined) updateValues.title = input.title;
  if (input.description !== undefined) {
    updateValues.description = input.description || null;
  }
  if (input.defaultLanguage !== undefined) {
    updateValues.defaultLanguage = input.defaultLanguage;
  }
  if (input.archived !== undefined) {
    updateValues.archivedAt = input.archived ? new Date() : null;
  }

  const [updated] = await db
    .update(workspaces)
    .set(updateValues)
    .where(eq(workspaces.id, workspaceId))
    .returning();

  return NextResponse.json({
    workspace: updated
      ? {
          id: updated.id,
          ownerId: updated.ownerId,
          title: updated.title,
          description: updated.description,
          defaultLanguage: updated.defaultLanguage,
          archivedAt: updated.archivedAt
            ? updated.archivedAt.toISOString()
            : null,
          createdAt: updated.createdAt.toISOString(),
          updatedAt: updated.updatedAt.toISOString(),
        }
      : null,
  });
});

export const DELETE = withApiHandler(async (_req, context) => {
  const session = await requireSession();
  const params = await context?.params;
  const workspaceId = params?.workspaceId ?? "";

  await requireWorkspaceAccess(workspaceId, session.user.id, "owner");
  const db = getDb();

  await db.delete(workspaces).where(eq(workspaces.id, workspaceId));

  return NextResponse.json({ deleted: true, workspaceId });
});
