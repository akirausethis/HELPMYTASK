import { NextResponse } from "next/server";
import {
  documentProcessingActionSchema,
  NotFoundError,
  ValidationError,
} from "@helpmytask/core";
import {
  and,
  desc,
  documentProcessingJobs,
  documents,
  eq,
  getDb,
  isNull,
} from "@helpmytask/db";
import { z } from "zod";
import { dispatchBackgroundEvent } from "@/lib/local-pipeline";
import {
  parseJsonBody,
  requireSession,
  requireWorkspaceAccess,
  withApiHandler,
} from "@/lib/api-handler";

export const GET = withApiHandler(async (_req, context) => {
  const session = await requireSession();
  const params = await context?.params;
  const docId = params?.id ?? "";
  if (!z.string().uuid().safeParse(docId).success) {
    throw new ValidationError("Invalid document ID");
  }

  const db = getDb();
  const [doc] = await db
    .select()
    .from(documents)
    .where(and(eq(documents.id, docId), isNull(documents.deletedAt)))
    .limit(1);

  if (!doc) throw new NotFoundError("Document not found");
  await requireWorkspaceAccess(doc.workspaceId, session.user.id, "viewer");

  const jobs = await db
    .select()
    .from(documentProcessingJobs)
    .where(eq(documentProcessingJobs.documentId, doc.id))
    .orderBy(desc(documentProcessingJobs.createdAt))
    .limit(20);

  return NextResponse.json({
    ingestionStatus: doc.ingestionStatus,
    errorCode: doc.errorCode,
    errorMessage: doc.errorMessage,
    jobs,
  });
});

export const POST = withApiHandler(async (req, context) => {
  const session = await requireSession();
  const params = await context?.params;
  const docId = params?.id ?? "";
  if (!z.string().uuid().safeParse(docId).success) {
    throw new ValidationError("Invalid document ID");
  }

  const db = getDb();
  const [doc] = await db
    .select()
    .from(documents)
    .where(and(eq(documents.id, docId), isNull(documents.deletedAt)))
    .limit(1);

  if (!doc) throw new NotFoundError("Document not found");
  await requireWorkspaceAccess(doc.workspaceId, session.user.id, "editor");

  const input = await parseJsonBody(req, documentProcessingActionSchema);

  if (input.action === "retry") {
    await db
      .update(documents)
      .set({
        ingestionStatus: "uploaded",
        errorCode: null,
        errorMessage: null,
        updatedAt: new Date(),
      })
      .where(eq(documents.id, doc.id));

    await dispatchBackgroundEvent({
      name: "document/process.requested",
      data: {
        documentId: doc.id,
        workspaceId: doc.workspaceId,
        userId: session.user.id,
        storageKey: doc.storageKey,
        force: true,
      },
    });

    return NextResponse.json({ retried: true, ingestionStatus: "uploaded" });
  }

  await db
    .update(documents)
    .set({
      ingestionStatus: "failed",
      errorCode: "CANCELLED_BY_USER",
      errorMessage: "Processing cancelled by user.",
      updatedAt: new Date(),
    })
    .where(eq(documents.id, doc.id));

  return NextResponse.json({ cancelled: true, ingestionStatus: "failed" });
});
