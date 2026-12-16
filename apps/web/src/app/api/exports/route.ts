import { randomUUID } from "node:crypto";
import { NextResponse } from "next/server";
import {
  enforceRateLimit,
  estimateAssignmentPages,
  NotFoundError,
  type AssignmentReferenceInput,
  type AssignmentSectionInput,
  type PageEstimationConfig,
} from "@helpmytask/core";
import {
  and,
  assignmentDrafts,
  assignments,
  eq,
  getDb,
  mediaJobs,
} from "@helpmytask/db";
import { createPresignedGetUrl } from "@helpmytask/storage";
import { z } from "zod";
import {
  parseJsonBody,
  requireSession,
  requireWorkspaceAccess,
  withApiHandler,
} from "@/lib/api-handler";
import { renderAssignmentPdfLocally } from "@/lib/local-pipeline";

const exportRequestSchema = z.object({
  kind: z.literal("assignment_pdf"),
  assignmentId: z.string().uuid(),
});

export const POST = withApiHandler(async (req: Request) => {
  const session = await requireSession();
  await enforceRateLimit(`exports:${session.user.id}`, 15, 60_000);

  const input = await parseJsonBody(req, exportRequestSchema);
  const db = getDb();

  const [assignment] = await db
    .select()
    .from(assignments)
    .where(eq(assignments.id, input.assignmentId))
    .limit(1);

  if (!assignment) throw new NotFoundError("Assignment not found");
  await requireWorkspaceAccess(assignment.workspaceId, session.user.id, "viewer");

  const [draft] = await db
    .select()
    .from(assignmentDrafts)
    .where(
      and(
        eq(assignmentDrafts.assignmentId, assignment.id),
        eq(assignmentDrafts.isCurrent, true)
      )
    )
    .limit(1);

  if (!draft) {
    throw new NotFoundError("No generated draft available to export");
  }

  const cfg = {
    ...(assignment.estimationConfigJson as unknown as PageEstimationConfig),
    paperSize: assignment.paperSize as PageEstimationConfig["paperSize"],
    folioLayout: assignment.folioLayout as PageEstimationConfig["folioLayout"],
    isDoubleSided: assignment.isDoubleSided,
    marginsCm: assignment.marginsJson as PageEstimationConfig["marginsCm"],
    handwritingSize:
      assignment.handwritingSize as PageEstimationConfig["handwritingSize"],
    lineSpacing: assignment.lineSpacing as PageEstimationConfig["lineSpacing"],
    writingDensity:
      assignment.writingDensity as PageEstimationConfig["writingDensity"],
  };

  const estimation = estimateAssignmentPages({
    title: assignment.title,
    sections: (draft.sectionsJson ?? []) as AssignmentSectionInput[],
    references: (draft.referencesJson ?? []) as AssignmentReferenceInput[],
    config: cfg,
    minPages: assignment.minPages,
    maxPages: assignment.maxPages,
  });

  const exportId = randomUUID();
  const safeSlug = assignment.title
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-|-$/g, "")
    .slice(0, 60);
  const filename = `${safeSlug || "assignment"}-draft.pdf`;

  await db.insert(mediaJobs).values({
    id: exportId,
    workspaceId: assignment.workspaceId,
    userId: session.user.id,
    generatedContentId: assignment.generatedContentId,
    jobType: "export-generation",
    idempotencyKey: `export:${exportId}`,
    status: "running",
    progressPct: 30,
    currentStep: "rendering_pdf",
    startedAt: new Date(),
  });

  const workerBaseUrl = process.env.WORKER_BASE_URL || "http://localhost:4001";
  const workerSecret = process.env.WORKER_SHARED_SECRET;

  let workerData: { storageKey: string; byteLength: number };

  if (!workerSecret) {
    workerData = await renderAssignmentPdfLocally({
      workspaceId: assignment.workspaceId,
      exportId,
      filename,
      title: assignment.title,
      paperSize: assignment.paperSize as "double_folio" | "folio_f4" | "a4",
      estimation,
    });
  } else {
    const workerRes = await fetch(
      `${workerBaseUrl}/jobs/export-assignment-pdf`,
      {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Authorization: `Bearer ${workerSecret}`,
        },
        body: JSON.stringify({
          workspaceId: assignment.workspaceId,
          exportId,
          filename,
          title: assignment.title,
          paperSize: assignment.paperSize,
          estimation,
        }),
      }
    );

    if (!workerRes.ok) {
      const errPayload = await workerRes.json().catch(() => null);
      await db
        .update(mediaJobs)
        .set({
          status: "failed",
          errorDetail: {
            message: errPayload?.message || "Worker export failed",
          },
          completedAt: new Date(),
        })
        .where(eq(mediaJobs.id, exportId));

      throw new Error(
        errPayload?.message || `Export worker returned HTTP ${workerRes.status}`
      );
    }

    workerData = (await workerRes.json()) as {
      storageKey: string;
      byteLength: number;
    };
  }

  await db
    .update(mediaJobs)
    .set({
      status: "succeeded",
      progressPct: 100,
      currentStep: "completed",
      completedAt: new Date(),
    })
    .where(eq(mediaJobs.id, exportId));

  const downloadUrl = await createPresignedGetUrl({
    key: workerData.storageKey,
    expiresInSeconds: 300,
    downloadFilename: filename,
  });

  return NextResponse.json({
    exportId,
    filename,
    byteLength: workerData.byteLength,
    downloadUrl,
  });
});
