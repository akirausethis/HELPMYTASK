import { NextResponse } from "next/server";
import {
  NotFoundError,
  updateDocumentSchema,
  ValidationError,
} from "@helpmytask/core";
import {
  and,
  asc,
  desc,
  documentPages,
  documentProcessingJobs,
  documents,
  eq,
  getDb,
  isNull,
} from "@helpmytask/db";
import { createPresignedGetUrl, deleteStoredObject } from "@helpmytask/storage";
import { z } from "zod";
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

  if (!doc) {
    throw new NotFoundError("Document not found");
  }

  await requireWorkspaceAccess(doc.workspaceId, session.user.id, "viewer");

  const [pages, latestJobRows] = await Promise.all([
    db
      .select()
      .from(documentPages)
      .where(eq(documentPages.documentId, doc.id))
      .orderBy(asc(documentPages.pageNumber)),
    db
      .select({
        progressPct: documentProcessingJobs.progressPct,
        stage: documentProcessingJobs.stage,
      })
      .from(documentProcessingJobs)
      .where(eq(documentProcessingJobs.documentId, doc.id))
      .orderBy(desc(documentProcessingJobs.createdAt))
      .limit(1),
  ]);
  const latestProgressPct = latestJobRows[0]?.progressPct ?? null;

  let pdfSignedUrl: string | null = null;
  try {
    pdfSignedUrl = await createPresignedGetUrl({
      key: doc.storageKey,
      expiresInSeconds: 300,
    });
  } catch {
    pdfSignedUrl = null;
  }

  const pagesWithUrls = await Promise.all(
    pages.map(async (page) => {
      let previewUrl: string | null = null;
      if (page.previewImageKey) {
        try {
          previewUrl = await createPresignedGetUrl({
            key: page.previewImageKey,
            expiresInSeconds: 300,
          });
        } catch {
          previewUrl = null;
        }
      }
      return {
        id: page.id,
        pageNumber: page.pageNumber,
        extractionMethod: page.extractionMethod,
        isScanned: page.isScanned,
        rawText: page.rawText,
        normalizedText: page.normalizedText,
        charCount: page.charCount,
        confidenceScore: page.confidenceScore,
        tables: page.tablesJson ?? [],
        warnings: page.warningsJson ?? [],
        previewUrl,
      };
    })
  );

  return NextResponse.json({
    document: {
      id: doc.id,
      workspaceId: doc.workspaceId,
      title: doc.title,
      originalFilename: doc.originalFilename,
      fileSizeBytes: doc.fileSizeBytes,
      pageCount: doc.pageCount,
      detectedLanguage: doc.detectedLanguage,
      ingestionStatus: doc.ingestionStatus,
      progressPct:
        doc.ingestionStatus === "ready" ? 100 : latestProgressPct,
      ocrPagesCount: doc.ocrPagesCount,
      errorCode: doc.errorCode,
      errorMessage: doc.errorMessage,
      pdfSignedUrl,
      createdAt: doc.createdAt.toISOString(),
      updatedAt: doc.updatedAt.toISOString(),
    },
    pages: pagesWithUrls,
  });
});

export const PATCH = withApiHandler(async (req, context) => {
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

  const input = await parseJsonBody(req, updateDocumentSchema);
  const [updated] = await db
    .update(documents)
    .set({ title: input.title, updatedAt: new Date() })
    .where(eq(documents.id, doc.id))
    .returning();

  return NextResponse.json({ document: updated });
});

export const DELETE = withApiHandler(async (_req, context) => {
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

  const pages = await db
    .select({ previewImageKey: documentPages.previewImageKey })
    .from(documentPages)
    .where(eq(documentPages.documentId, doc.id));

  // Best-effort cleanup of R2 objects before deleting DB metadata
  await Promise.allSettled([
    deleteStoredObject(doc.storageKey),
    ...pages
      .map((p) => p.previewImageKey)
      .filter((k): k is string => Boolean(k))
      .map((key) => deleteStoredObject(key)),
  ]);

  await db.delete(documents).where(eq(documents.id, doc.id));

  return NextResponse.json({ deleted: true, documentId: doc.id });
});
