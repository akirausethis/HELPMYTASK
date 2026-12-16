import { NextResponse } from "next/server";
import {
  createWorkspaceSchema,
  enforceRateLimit,
  listWorkspacesQuerySchema,
  ValidationError,
} from "@helpmytask/core";
import {
  and,
  desc,
  documents,
  eq,
  getDb,
  ilike,
  isNull,
  or,
  sql,
  workspaceMembers,
  workspaces,
} from "@helpmytask/db";
import {
  parseJsonBody,
  requireSession,
  withApiHandler,
} from "@/lib/api-handler";

export const GET = withApiHandler(async (req: Request) => {
  const session = await requireSession();
  const url = new URL(req.url);
  const parsedQuery = listWorkspacesQuerySchema.safeParse({
    page: url.searchParams.get("page") ?? undefined,
    pageSize: url.searchParams.get("pageSize") ?? undefined,
    search: url.searchParams.get("search") ?? undefined,
    includeArchived: url.searchParams.get("includeArchived") ?? undefined,
  });

  if (!parsedQuery.success) {
    throw new ValidationError(
      "Invalid query parameters",
      parsedQuery.error.flatten()
    );
  }

  const { page, pageSize, search, includeArchived } = parsedQuery.data;
  const db = getDb();

  const conditions = [eq(workspaceMembers.userId, session.user.id)];
  if (!includeArchived) {
    conditions.push(isNull(workspaces.archivedAt));
  }
  if (search) {
    const pattern = `%${search}%`;
    const searchCond = or(
      ilike(workspaces.title, pattern),
      ilike(workspaces.description, pattern)
    );
    if (searchCond) {
      conditions.push(searchCond);
    }
  }

  const whereClause = and(...conditions);

  const countRows = await db
    .select({ total: sql<number>`count(*)::int` })
    .from(workspaces)
    .innerJoin(
      workspaceMembers,
      eq(workspaceMembers.workspaceId, workspaces.id)
    )
    .where(whereClause);

  const total = countRows[0]?.total ?? 0;
  const offset = (page - 1) * pageSize;

  const rows = await db
    .select({
      id: workspaces.id,
      ownerId: workspaces.ownerId,
      title: workspaces.title,
      description: workspaces.description,
      defaultLanguage: workspaces.defaultLanguage,
      role: workspaceMembers.role,
      archivedAt: workspaces.archivedAt,
      createdAt: workspaces.createdAt,
      updatedAt: workspaces.updatedAt,
      documentCount: sql<number>`(
        SELECT count(*)::int FROM ${documents}
        WHERE ${documents.workspaceId} = ${workspaces.id}
          AND ${documents.deletedAt} IS NULL
      )`,
    })
    .from(workspaces)
    .innerJoin(
      workspaceMembers,
      eq(workspaceMembers.workspaceId, workspaces.id)
    )
    .where(whereClause)
    .orderBy(desc(workspaces.updatedAt))
    .limit(pageSize)
    .offset(offset);

  return NextResponse.json({
    items: rows.map((row) => ({
      ...row,
      archivedAt: row.archivedAt ? row.archivedAt.toISOString() : null,
      createdAt: row.createdAt.toISOString(),
      updatedAt: row.updatedAt.toISOString(),
    })),
    pagination: {
      page,
      pageSize,
      total,
      totalPages: Math.max(1, Math.ceil(total / pageSize)),
    },
  });
});

export const POST = withApiHandler(async (req: Request) => {
  const session = await requireSession();
  await enforceRateLimit(`workspace:create:${session.user.id}`, 20, 60_000);

  const input = await parseJsonBody(req, createWorkspaceSchema);
  const db = getDb();

  const created = await db.transaction(async (tx) => {
    const [ws] = await tx
      .insert(workspaces)
      .values({
        ownerId: session.user.id,
        title: input.title,
        description: input.description || null,
        defaultLanguage: input.defaultLanguage,
      })
      .returning();

    if (!ws) {
      throw new Error("Failed to insert workspace");
    }

    await tx.insert(workspaceMembers).values({
      workspaceId: ws.id,
      userId: session.user.id,
      role: "owner",
    });

    return ws;
  });

  return NextResponse.json(
    {
      workspace: {
        id: created.id,
        ownerId: created.ownerId,
        title: created.title,
        description: created.description,
        defaultLanguage: created.defaultLanguage,
        role: "owner" as const,
        documentCount: 0,
        archivedAt: null,
        createdAt: created.createdAt.toISOString(),
        updatedAt: created.updatedAt.toISOString(),
      },
    },
    { status: 201 }
  );
});
