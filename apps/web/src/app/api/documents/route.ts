import { NextResponse } from "next/server";
import { listDocumentsQuerySchema, ValidationError } from "@helpmytask/core";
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
} from "@helpmytask/db";
import {
  requireSession,
  requireWorkspaceAccess,
  withApiHandler,
} from "@/lib/api-handler";

export const GET = withApiHandler(async (req: Request) => {
  const session = await requireSession();
  const url = new URL(req.url);
  const parsed = listDocumentsQuerySchema.safeParse({
    workspaceId: url.searchParams.get("workspaceId"),
    page: url.searchParams.get("page") ?? undefined,
    pageSize: url.searchParams.get("pageSize") ?? undefined,
    status: url.searchParams.get("status") ?? undefined,
    search: url.searchParams.get("search") ?? undefined,
  });

  if (!parsed.success) {
    throw new ValidationError("Invalid query parameters", parsed.error.flatten());
  }

  const { workspaceId, page, pageSize, status, search } = parsed.data;
  await requireWorkspaceAccess(workspaceId, session.user.id, "viewer");

  const db = getDb();
  const conditions = [
    eq(documents.workspaceId, workspaceId),
    isNull(documents.deletedAt),
  ];

  if (status) {
    conditions.push(eq(documents.ingestionStatus, status));
  }
  if (search) {
    const pattern = `%${search}%`;
    const cond = or(
      ilike(documents.title, pattern),
      ilike(documents.originalFilename, pattern)
    );
    if (cond) conditions.push(cond);
  }

  const whereClause = and(...conditions);

  const countRows = await db
    .select({ total: sql<number>`count(*)::int` })
    .from(documents)
    .where(whereClause);

  const total = countRows[0]?.total ?? 0;
  const offset = (page - 1) * pageSize;

  const rows = await db
    .select()
    .from(documents)
    .where(whereClause)
    .orderBy(desc(documents.updatedAt))
    .limit(pageSize)
    .offset(offset);

  return NextResponse.json({
    items: rows.map((row) => ({
      id: row.id,
      workspaceId: row.workspaceId,
      title: row.title,
      originalFilename: row.originalFilename,
      fileSizeBytes: row.fileSizeBytes,
      pageCount: row.pageCount,
      detectedLanguage: row.detectedLanguage,
      ingestionStatus: row.ingestionStatus,
      ocrPagesCount: row.ocrPagesCount,
      errorCode: row.errorCode,
      errorMessage: row.errorMessage,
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
