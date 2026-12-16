import { randomUUID } from "node:crypto";
import { NextResponse } from "next/server";
import {
  ASSIGNMENT_WRITING_MODULE_ID,
  ASSIGNMENT_WRITING_PROMPT_VERSION,
  buildAssignmentSectionRewritePrompt,
  GeminiLlmProvider,
} from "@helpmytask/ai";
import {
  assignmentPatchSchema,
  createAssignmentSchema,
  enforceRateLimit,
  estimateAssignmentPages,
  NotFoundError,
  ValidationError,
  type AssignmentReferenceInput,
  type AssignmentSectionInput,
  type PageEstimationConfig,
} from "@helpmytask/core";
import {
  and,
  asc,
  assignmentDrafts,
  assignmentRevisions,
  assignments,
  desc,
  documentChunks,
  documents,
  eq,
  generatedContents,
  generatedContentSources,
  getDb,
  inArray,
  isNull,
  mediaJobs,
} from "@helpmytask/db";
import { z } from "zod";
import { dispatchBackgroundEvent } from "@/lib/local-pipeline";
import {
  parseJsonBody,
  requireSession,
  requireWorkspaceAccess,
  withApiHandler,
} from "@/lib/api-handler";
import { assertQuotaAvailable } from "@/lib/quota";

function buildEstimationConfig(row: typeof assignments.$inferSelect): PageEstimationConfig {
  const stored = (row.estimationConfigJson ?? {}) as Partial<PageEstimationConfig>;
  return {
    paperSize: row.paperSize as PageEstimationConfig["paperSize"],
    folioLayout: row.folioLayout as PageEstimationConfig["folioLayout"],
    isDoubleSided: row.isDoubleSided,
    marginsCm: (row.marginsJson as PageEstimationConfig["marginsCm"]) ?? {
      top: 2.5,
      bottom: 2.0,
      left: 2.5,
      right: 1.5,
    },
    handwritingSize: row.handwritingSize as PageEstimationConfig["handwritingSize"],
    lineSpacing: row.lineSpacing as PageEstimationConfig["lineSpacing"],
    writingDensity: row.writingDensity as PageEstimationConfig["writingDensity"],
    customWordsPerLine: stored.customWordsPerLine,
    customLinesPerPage: stored.customLinesPerPage,
  };
}

export const GET = withApiHandler(async (req: Request) => {
  const session = await requireSession();
  const url = new URL(req.url);
  const assignmentId = url.searchParams.get("assignmentId");
  const workspaceId = url.searchParams.get("workspaceId");
  const db = getDb();

  if (assignmentId) {
    if (!z.string().uuid().safeParse(assignmentId).success) {
      throw new ValidationError("Invalid assignmentId");
    }

    const [row] = await db
      .select()
      .from(assignments)
      .where(eq(assignments.id, assignmentId))
      .limit(1);

    if (!row) throw new NotFoundError("Assignment not found");
    await requireWorkspaceAccess(row.workspaceId, session.user.id, "viewer");

    const [[content], [draft]] = await Promise.all([
      row.generatedContentId
        ? db
            .select()
            .from(generatedContents)
            .where(eq(generatedContents.id, row.generatedContentId))
            .limit(1)
        : Promise.resolve([undefined]),
      db
        .select()
        .from(assignmentDrafts)
        .where(
          and(
            eq(assignmentDrafts.assignmentId, row.id),
            eq(assignmentDrafts.isCurrent, true)
          )
        )
        .limit(1),
    ]);

    const revisions = draft
      ? await db
          .select()
          .from(assignmentRevisions)
          .where(eq(assignmentRevisions.assignmentDraftId, draft.id))
          .orderBy(desc(assignmentRevisions.revisionNumber))
          .limit(15)
      : [];

    const sections = (draft?.sectionsJson ?? []) as AssignmentSectionInput[];
    const references = (draft?.referencesJson ?? []) as AssignmentReferenceInput[];
    const config = buildEstimationConfig(row);

    const estimation = estimateAssignmentPages({
      title: row.title,
      sections,
      references,
      config,
      minPages: row.minPages,
      maxPages: row.maxPages,
    });

    return NextResponse.json({
      assignment: {
        ...row,
        status: content?.status ?? "ready",
        createdAt: row.createdAt.toISOString(),
        updatedAt: row.updatedAt.toISOString(),
      },
      draft: draft
        ? {
            id: draft.id,
            version: draft.version,
            sections: draft.sectionsJson,
            references: draft.referencesJson,
            updatedAt: draft.updatedAt.toISOString(),
          }
        : null,
      estimation,
      revisions: revisions.map((r) => ({
        id: r.id,
        revisionNumber: r.revisionNumber,
        actionType: r.actionType,
        diffSummary: r.diffSummary,
        estimatedPages: r.estimatedPages,
        createdAt: r.createdAt.toISOString(),
      })),
    });
  }

  if (!workspaceId || !z.string().uuid().safeParse(workspaceId).success) {
    throw new ValidationError("workspaceId or assignmentId is required");
  }

  await requireWorkspaceAccess(workspaceId, session.user.id, "viewer");

  const list = await db
    .select()
    .from(assignments)
    .where(eq(assignments.workspaceId, workspaceId))
    .orderBy(desc(assignments.createdAt))
    .limit(40);

  return NextResponse.json({
    items: list.map((a) => ({
      id: a.id,
      title: a.title,
      language: a.language,
      minPages: a.minPages,
      maxPages: a.maxPages,
      paperSize: a.paperSize,
      createdAt: a.createdAt.toISOString(),
      updatedAt: a.updatedAt.toISOString(),
    })),
  });
});

export const POST = withApiHandler(async (req: Request) => {
  const session = await requireSession();
  await enforceRateLimit(`assignments:write:${session.user.id}`, 20, 60_000);

  const input = await parseJsonBody(req, createAssignmentSchema);
  await requireWorkspaceAccess(input.workspaceId, session.user.id, "editor");
  await assertQuotaAvailable(session.user.id, "llm");

  const db = getDb();
  const uniqueDocIds = [...new Set(input.documentIds)];

  const readyDocs = await db
    .select({ id: documents.id })
    .from(documents)
    .where(
      and(
        eq(documents.workspaceId, input.workspaceId),
        inArray(documents.id, uniqueDocIds),
        eq(documents.ingestionStatus, "ready"),
        isNull(documents.deletedAt)
      )
    );

  if (readyDocs.length !== uniqueDocIds.length) {
    throw new ValidationError(
      "All selected source documents must exist and be in 'ready' status"
    );
  }

  const promptVersion = `${ASSIGNMENT_WRITING_MODULE_ID}@${ASSIGNMENT_WRITING_PROMPT_VERSION}`;
  const jobId = randomUUID();

  const estimationConfig: PageEstimationConfig = {
    paperSize: input.paperSize,
    folioLayout: input.folioLayout,
    isDoubleSided: input.isDoubleSided,
    marginsCm: input.margins,
    handwritingSize: input.handwritingSize,
    lineSpacing: input.lineSpacing,
    writingDensity: input.writingDensity,
    customWordsPerLine: input.customWordsPerLine,
    customLinesPerPage: input.customLinesPerPage,
  };

  const created = await db.transaction(async (tx) => {
    const [content] = await tx
      .insert(generatedContents)
      .values({
        workspaceId: input.workspaceId,
        createdBy: session.user.id,
        kind: "assignment",
        title: input.title,
        language: input.language,
        status: "generating",
        promptVersion,
        configJson: input as unknown as Record<string, unknown>,
      })
      .returning();

    if (!content) throw new Error("Failed creating generated_contents");

    await tx.insert(generatedContentSources).values(
      uniqueDocIds.map((docId) => ({
        generatedContentId: content.id,
        documentId: docId,
      }))
    );

    const [assignmentRow] = await tx
      .insert(assignments)
      .values({
        workspaceId: input.workspaceId,
        userId: session.user.id,
        generatedContentId: content.id,
        title: input.title,
        language: input.language,
        minPages: input.minPages,
        maxPages: input.maxPages,
        paperSize: input.paperSize,
        folioLayout: input.folioLayout,
        isDoubleSided: input.isDoubleSided,
        marginsJson: input.margins,
        handwritingSize: input.handwritingSize,
        lineSpacing: input.lineSpacing,
        writingDensity: input.writingDensity,
        academicTone: input.academicTone,
        explanationDepth: input.explanationDepth,
        requiredSectionsJson: input.requiredSections,
        citationStyle: input.citationStyle,
        lecturerRequirements: input.lecturerRequirements || null,
        estimationConfigJson: estimationConfig as unknown as Record<string, unknown>,
      })
      .returning();

    if (!assignmentRow) throw new Error("Failed creating assignment");

    await tx.insert(mediaJobs).values({
      id: jobId,
      workspaceId: input.workspaceId,
      userId: session.user.id,
      generatedContentId: content.id,
      jobType: "assignment-generation",
      idempotencyKey: `assignment:${assignmentRow.id}`,
      status: "queued",
      progressPct: 0,
      currentStep: "queued",
    });

    return { content, assignmentRow };
  });

  await dispatchBackgroundEvent({
    name: "assignment/generate.requested",
    data: {
      assignmentId: created.assignmentRow.id,
      generatedContentId: created.content.id,
      mediaJobId: jobId,
      workspaceId: input.workspaceId,
      userId: session.user.id,
      documentIds: uniqueDocIds,
    },
  });

  return NextResponse.json(
    {
      assignmentId: created.assignmentRow.id,
      generatedContentId: created.content.id,
      jobId,
      status: "generating",
    },
    { status: 202 }
  );
});

export const PATCH = withApiHandler(async (req: Request) => {
  const session = await requireSession();
  const input = await parseJsonBody(req, assignmentPatchSchema);
  const db = getDb();

  const [row] = await db
    .select()
    .from(assignments)
    .where(eq(assignments.id, input.assignmentId))
    .limit(1);

  if (!row) throw new NotFoundError("Assignment not found");
  await requireWorkspaceAccess(row.workspaceId, session.user.id, "editor");

  const [draft] = await db
    .select()
    .from(assignmentDrafts)
    .where(
      and(
        eq(assignmentDrafts.assignmentId, row.id),
        eq(assignmentDrafts.isCurrent, true)
      )
    )
    .limit(1);

  if (input.action === "update-config") {
    const existingCfg = buildEstimationConfig(row);
    const nextCfg: PageEstimationConfig = {
      paperSize: input.paperSize ?? existingCfg.paperSize,
      folioLayout: input.folioLayout ?? existingCfg.folioLayout,
      isDoubleSided: input.isDoubleSided ?? existingCfg.isDoubleSided,
      marginsCm: input.margins ?? existingCfg.marginsCm,
      handwritingSize: input.handwritingSize ?? existingCfg.handwritingSize,
      lineSpacing: input.lineSpacing ?? existingCfg.lineSpacing,
      writingDensity: input.writingDensity ?? existingCfg.writingDensity,
      customWordsPerLine:
        input.customWordsPerLine === null
          ? undefined
          : input.customWordsPerLine ?? existingCfg.customWordsPerLine,
      customLinesPerPage: existingCfg.customLinesPerPage,
    };

    const [updated] = await db
      .update(assignments)
      .set({
        ...(input.minPages !== undefined ? { minPages: input.minPages } : {}),
        ...(input.maxPages !== undefined ? { maxPages: input.maxPages } : {}),
        paperSize: nextCfg.paperSize,
        folioLayout: nextCfg.folioLayout,
        isDoubleSided: nextCfg.isDoubleSided,
        marginsJson: nextCfg.marginsCm,
        handwritingSize: nextCfg.handwritingSize,
        lineSpacing: nextCfg.lineSpacing,
        writingDensity: nextCfg.writingDensity,
        estimationConfigJson: nextCfg as unknown as Record<string, unknown>,
        updatedAt: new Date(),
      })
      .where(eq(assignments.id, row.id))
      .returning();

    const sections = (draft?.sectionsJson ?? []) as AssignmentSectionInput[];
    const references = (draft?.referencesJson ?? []) as AssignmentReferenceInput[];
    const estimation = estimateAssignmentPages({
      title: row.title,
      sections,
      references,
      config: nextCfg,
      minPages: updated?.minPages ?? row.minPages,
      maxPages: updated?.maxPages ?? row.maxPages,
    });

    if (draft) {
      await db
        .update(assignmentDrafts)
        .set({
          wordCount: estimation.wordCount,
          estimatedWordsPerPage: estimation.estimatedWordsPerPage,
          estimatedPages: estimation.estimatedPages,
          remainingWordsNeeded: estimation.remainingWordsNeeded,
          updatedAt: new Date(),
        })
        .where(eq(assignmentDrafts.id, draft.id));
    }

    return NextResponse.json({ assignment: updated, estimation });
  }

  if (!draft) {
    throw new NotFoundError("No active draft exists for this assignment yet");
  }

  const cfg = buildEstimationConfig(row);

  if (input.action === "save-draft") {
    const estimation = estimateAssignmentPages({
      title: row.title,
      sections: input.sections,
      references: input.references,
      config: cfg,
      minPages: row.minPages,
      maxPages: row.maxPages,
    });

    const latestRevs = await db
      .select({ revisionNumber: assignmentRevisions.revisionNumber })
      .from(assignmentRevisions)
      .where(eq(assignmentRevisions.assignmentDraftId, draft.id))
      .orderBy(desc(assignmentRevisions.revisionNumber))
      .limit(1);

    const nextRevNum = (latestRevs[0]?.revisionNumber ?? 0) + 1;

    await Promise.all([
      db
        .update(assignmentDrafts)
        .set({
          sectionsJson: input.sections,
          referencesJson: input.references,
          wordCount: estimation.wordCount,
          estimatedWordsPerPage: estimation.estimatedWordsPerPage,
          estimatedPages: estimation.estimatedPages,
          remainingWordsNeeded: estimation.remainingWordsNeeded,
          updatedAt: new Date(),
        })
        .where(eq(assignmentDrafts.id, draft.id)),
      db.insert(assignmentRevisions).values({
        assignmentDraftId: draft.id,
        revisionNumber: nextRevNum,
        actionType: "manual_edit",
        diffSummary: "Saved manual section edits or reordering.",
        snapshotJson: {
          sections: input.sections,
          references: input.references,
        },
        estimatedPages: estimation.estimatedPages,
      }),
    ]);

    return NextResponse.json({ estimation });
  }

  // action === "section-ai" (expand / shorten / regenerate a single section)
  const sections = (draft.sectionsJson ?? []) as Array<{
    id: string;
    heading: string;
    paragraphs: Array<{
      id: string;
      text: string;
      sourceRefs: Array<{ documentId: string; pageNumber: number }>;
    }>;
  }>;

  const targetIndex = sections.findIndex((s) => s.id === input.sectionId);
  if (targetIndex < 0) {
    throw new NotFoundError("Target section not found in draft");
  }

  const sourceLinks = row.generatedContentId
    ? await db
        .select({ documentId: generatedContentSources.documentId })
        .from(generatedContentSources)
        .where(eq(generatedContentSources.generatedContentId, row.generatedContentId))
    : [];

  const docIds = sourceLinks.map((s) => s.documentId);
  const chunks =
    docIds.length > 0
      ? await db
          .select({
            documentId: documentChunks.documentId,
            pageStart: documentChunks.pageStart,
            sectionHeading: documentChunks.sectionHeading,
            content: documentChunks.content,
          })
          .from(documentChunks)
          .where(inArray(documentChunks.documentId, docIds))
          .orderBy(asc(documentChunks.chunkIndex))
          .limit(80)
      : [];

  const rewritePrompt = buildAssignmentSectionRewritePrompt({
    language: row.language,
    operation: input.operation,
    section: sections[targetIndex]!,
    instruction: input.instruction,
    sourceChunks: chunks.map((c) => ({
      documentId: c.documentId,
      pageNumber: c.pageStart,
      heading: c.sectionHeading ?? undefined,
      text: c.content,
    })),
  });

  const llm = new GeminiLlmProvider();
  const rewritten = await llm.generateStructured({
    tier: "deep-reasoning",
    systemPrompt: rewritePrompt.systemPrompt,
    userPrompt: rewritePrompt.userPrompt,
    schema: rewritePrompt.schema,
    temperature: 0.2,
  });

  const nextSections = [...sections];
  nextSections[targetIndex] = rewritten.data.section;

  const references = (draft.referencesJson ?? []) as AssignmentReferenceInput[];
  const estimation = estimateAssignmentPages({
    title: row.title,
    sections: nextSections,
    references,
    config: cfg,
    minPages: row.minPages,
    maxPages: row.maxPages,
  });

  const latestRevs = await db
    .select({ revisionNumber: assignmentRevisions.revisionNumber })
    .from(assignmentRevisions)
    .where(eq(assignmentRevisions.assignmentDraftId, draft.id))
    .orderBy(desc(assignmentRevisions.revisionNumber))
    .limit(1);

  const nextRevNum = (latestRevs[0]?.revisionNumber ?? 0) + 1;

  await Promise.all([
    db
      .update(assignmentDrafts)
      .set({
        sectionsJson: nextSections,
        wordCount: estimation.wordCount,
        estimatedWordsPerPage: estimation.estimatedWordsPerPage,
        estimatedPages: estimation.estimatedPages,
        remainingWordsNeeded: estimation.remainingWordsNeeded,
        updatedAt: new Date(),
      })
      .where(eq(assignmentDrafts.id, draft.id)),
    db.insert(assignmentRevisions).values({
      assignmentDraftId: draft.id,
      revisionNumber: nextRevNum,
      actionType: `${input.operation}_section`,
      diffSummary: `AI ${input.operation} on "${rewritten.data.section.heading}"`,
      snapshotJson: {
        sections: nextSections,
        references,
      },
      estimatedPages: estimation.estimatedPages,
    }),
  ]);

  return NextResponse.json({
    sections: nextSections,
    estimation,
  });
});

export const DELETE = withApiHandler(async (req: Request) => {
  const session = await requireSession();
  const url = new URL(req.url);
  const assignmentId = url.searchParams.get("assignmentId");
  if (!assignmentId || !z.string().uuid().safeParse(assignmentId).success) {
    throw new ValidationError("Valid assignmentId is required");
  }

  const db = getDb();
  const [row] = await db
    .select()
    .from(assignments)
    .where(eq(assignments.id, assignmentId))
    .limit(1);

  if (!row) throw new NotFoundError("Assignment not found");
  await requireWorkspaceAccess(row.workspaceId, session.user.id, "editor");

  await db.delete(assignments).where(eq(assignments.id, row.id));
  if (row.generatedContentId) {
    await db
      .delete(generatedContents)
      .where(eq(generatedContents.id, row.generatedContentId));
  }

  return NextResponse.json({ deleted: true, assignmentId });
});
