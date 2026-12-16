import { randomUUID } from "node:crypto";
import { NextResponse } from "next/server";
import {
  documentUploadActionSchema,
  enforceRateLimit,
  MULTIPART_PART_SIZE_BYTES,
  MULTIPART_THRESHOLD_BYTES,
  NotFoundError,
  ValidationError,
} from "@helpmytask/core";
import { and, documents, eq, getDb, isNull } from "@helpmytask/db";
import {
  abortMultipartUpload,
  buildWorkspaceObjectKey,
  completeMultipartUpload,
  createPresignedPartUrl,
  createPresignedPutUrl,
  headStoredObject,
  initMultipartUpload,
} from "@helpmytask/storage";
import { dispatchBackgroundEvent } from "@/lib/local-pipeline";
import {
  parseJsonBody,
  requireSession,
  requireWorkspaceAccess,
  withApiHandler,
} from "@/lib/api-handler";

export const POST = withApiHandler(async (req: Request) => {
  const session = await requireSession();
  await enforceRateLimit(`doc:upload:${session.user.id}`, 60, 60_000);

  const input = await parseJsonBody(req, documentUploadActionSchema);
  const db = getDb();

  if (input.action === "init") {
    await requireWorkspaceAccess(input.workspaceId, session.user.id, "editor");

    if (!input.filename.toLowerCase().endsWith(".pdf")) {
      throw new ValidationError("Only .pdf files are supported");
    }

    const docId = input.replaceDocumentId ?? randomUUID();

    if (input.replaceDocumentId) {
      const [existing] = await db
        .select()
        .from(documents)
        .where(
          and(
            eq(documents.id, input.replaceDocumentId),
            eq(documents.workspaceId, input.workspaceId),
            isNull(documents.deletedAt)
          )
        )
        .limit(1);

      if (!existing) {
        throw new NotFoundError("Target document to replace was not found");
      }
    }

    const storageKey = buildWorkspaceObjectKey({
      workspaceId: input.workspaceId,
      category: "document-original",
      entityId: docId,
      filename: `${Date.now()}-${input.filename}`,
    });

    const derivedTitle =
      input.title || input.filename.replace(/\.pdf$/i, "").slice(0, 160);

    if (input.replaceDocumentId) {
      await db
        .update(documents)
        .set({
          title: derivedTitle,
          originalFilename: input.filename,
          mimeType: input.contentType,
          fileSizeBytes: input.fileSizeBytes,
          storageKey,
          ingestionStatus: "uploading",
          errorCode: null,
          errorMessage: null,
          knowledgeVersion: 1,
          updatedAt: new Date(),
        })
        .where(eq(documents.id, docId));
    } else {
      await db.insert(documents).values({
        id: docId,
        workspaceId: input.workspaceId,
        uploadedBy: session.user.id,
        title: derivedTitle,
        originalFilename: input.filename,
        mimeType: input.contentType,
        fileSizeBytes: input.fileSizeBytes,
        storageKey,
        ingestionStatus: "uploading",
      });
    }

    const useMultipart = input.fileSizeBytes >= MULTIPART_THRESHOLD_BYTES;

    if (useMultipart) {
      const { uploadId } = await initMultipartUpload({
        key: storageKey,
        contentType: input.contentType,
      });

      return NextResponse.json(
        {
          documentId: docId,
          storageKey,
          useMultipart: true,
          uploadId,
          partSizeBytes: MULTIPART_PART_SIZE_BYTES,
        },
        { status: 201 }
      );
    }

    const presignedUrl = await createPresignedPutUrl({
      key: storageKey,
      contentType: input.contentType,
      expiresInSeconds: 600,
    });

    return NextResponse.json(
      {
        documentId: docId,
        storageKey,
        useMultipart: false,
        presignedUrl,
      },
      { status: 201 }
    );
  }

  // Subsequent actions lookup document and enforce workspace editor access
  const [doc] = await db
    .select()
    .from(documents)
    .where(and(eq(documents.id, input.documentId), isNull(documents.deletedAt)))
    .limit(1);

  if (!doc) {
    throw new NotFoundError("Document not found");
  }

  await requireWorkspaceAccess(doc.workspaceId, session.user.id, "editor");

  if (input.action === "sign-part") {
    const presignedUrl = await createPresignedPartUrl({
      key: doc.storageKey,
      uploadId: input.uploadId,
      partNumber: input.partNumber,
      expiresInSeconds: 600,
    });
    return NextResponse.json({ presignedUrl });
  }

  if (input.action === "abort") {
    if (input.uploadId) {
      await abortMultipartUpload({
        key: doc.storageKey,
        uploadId: input.uploadId,
      });
    }
    await db
      .update(documents)
      .set({
        ingestionStatus: "failed",
        errorCode: "UPLOAD_ABORTED",
        errorMessage: "Upload was cancelled before completion.",
        updatedAt: new Date(),
      })
      .where(eq(documents.id, doc.id));

    return NextResponse.json({ aborted: true, documentId: doc.id });
  }

  // action === "complete"
  if (input.uploadId && input.parts && input.parts.length > 0) {
    await completeMultipartUpload({
      key: doc.storageKey,
      uploadId: input.uploadId,
      parts: input.parts,
    });
  }

  // Verify the uploaded object actually exists in private R2 storage
  await headStoredObject(doc.storageKey);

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
    },
  });

  return NextResponse.json({
    documentId: doc.id,
    ingestionStatus: "uploaded",
  });
});
