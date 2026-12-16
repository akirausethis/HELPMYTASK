import { NextResponse } from "next/server";
import { NotFoundError, ValidationError } from "@helpmytask/core";
import {
  and,
  desc,
  documentProcessingJobs,
  eq,
  getDb,
  mediaJobs,
} from "@helpmytask/db";
import { z } from "zod";
import {
  parseJsonBody,
  requireSession,
  requireWorkspaceAccess,
  withApiHandler,
} from "@/lib/api-handler";

const jobsQuerySchema = z.object({
  workspaceId: z.string().uuid(),
  generatedContentId: z.string().uuid().optional(),
  limit: z.coerce.number().int().min(1).max(50).default(25),
});

const cancelJobSchema = z.object({
  action: z.literal("cancel"),
  jobId: z.string().uuid(),
  workspaceId: z.string().uuid(),
});

export const GET = withApiHandler(async (req: Request) => {
  const session = await requireSession();
  const url = new URL(req.url);
  const parsed = jobsQuerySchema.safeParse({
    workspaceId: url.searchParams.get("workspaceId"),
    generatedContentId: url.searchParams.get("generatedContentId") ?? undefined,
    limit: url.searchParams.get("limit") ?? undefined,
  });

  if (!parsed.success) {
    throw new ValidationError("Invalid jobs query", parsed.error.flatten());
  }

  const { workspaceId, generatedContentId, limit } = parsed.data;
  await requireWorkspaceAccess(workspaceId, session.user.id, "viewer");

  const db = getDb();

  if (generatedContentId) {
    const contentJobs = await db
      .select()
      .from(mediaJobs)
      .where(
        and(
          eq(mediaJobs.workspaceId, workspaceId),
          eq(mediaJobs.generatedContentId, generatedContentId)
        )
      )
      .orderBy(desc(mediaJobs.createdAt))
      .limit(limit);

    return NextResponse.json({
      documentJobs: [],
      mediaJobs: contentJobs.map((m) => ({
        ...m,
        createdAt: m.createdAt.toISOString(),
        startedAt: m.startedAt ? m.startedAt.toISOString() : null,
        completedAt: m.completedAt ? m.completedAt.toISOString() : null,
      })),
    });
  }

  const [docJobs, media] = await Promise.all([
    db
      .select()
      .from(documentProcessingJobs)
      .where(eq(documentProcessingJobs.workspaceId, workspaceId))
      .orderBy(desc(documentProcessingJobs.createdAt))
      .limit(limit),
    db
      .select()
      .from(mediaJobs)
      .where(eq(mediaJobs.workspaceId, workspaceId))
      .orderBy(desc(mediaJobs.createdAt))
      .limit(limit),
  ]);

  return NextResponse.json({
    documentJobs: docJobs.map((j) => ({
      ...j,
      createdAt: j.createdAt.toISOString(),
      startedAt: j.startedAt ? j.startedAt.toISOString() : null,
      completedAt: j.completedAt ? j.completedAt.toISOString() : null,
    })),
    mediaJobs: media.map((m) => ({
      ...m,
      createdAt: m.createdAt.toISOString(),
      startedAt: m.startedAt ? m.startedAt.toISOString() : null,
      completedAt: m.completedAt ? m.completedAt.toISOString() : null,
    })),
  });
});

export const POST = withApiHandler(async (req: Request) => {
  const session = await requireSession();
  const input = await parseJsonBody(req, cancelJobSchema);
  await requireWorkspaceAccess(input.workspaceId, session.user.id, "editor");

  const db = getDb();
  const [job] = await db
    .select()
    .from(mediaJobs)
    .where(
      and(
        eq(mediaJobs.id, input.jobId),
        eq(mediaJobs.workspaceId, input.workspaceId)
      )
    )
    .limit(1);

  if (!job) {
    throw new NotFoundError("Background job not found");
  }

  const now = new Date();
  const [updated] = await db
    .update(mediaJobs)
    .set({
      status: "cancelled",
      cancellationRequestedAt: now,
      completedAt: now,
    })
    .where(eq(mediaJobs.id, job.id))
    .returning();

  return NextResponse.json({ job: updated });
});
