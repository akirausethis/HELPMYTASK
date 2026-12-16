import { randomUUID } from "node:crypto";
import { NextResponse } from "next/server";
import {
  VISUAL_STORYBOARD_MODULE_ID,
  VISUAL_STORYBOARD_PROMPT_VERSION,
} from "@helpmytask/ai";
import {
  createVisualLearningSchema,
  enforceRateLimit,
  estimateVisualLearningCostUsd,
  NotFoundError,
  ValidationError,
  visualLearningPatchSchema,
} from "@helpmytask/core";
import {
  and,
  asc,
  desc,
  documents,
  eq,
  generatedContents,
  generatedContentSources,
  getDb,
  inArray,
  isNull,
  mediaJobs,
  visualScenes,
  visualStoryboards,
  visualVideoAssets,
} from "@helpmytask/db";
import { createPresignedGetUrl } from "@helpmytask/storage";
import { z } from "zod";
import { dispatchBackgroundEvent } from "@/lib/local-pipeline";
import {
  parseJsonBody,
  requireSession,
  requireWorkspaceAccess,
  withApiHandler,
} from "@/lib/api-handler";
import { assertQuotaAvailable } from "@/lib/quota";

export const GET = withApiHandler(async (req: Request) => {
  const session = await requireSession();
  const url = new URL(req.url);
  const storyboardId = url.searchParams.get("storyboardId");
  const workspaceId = url.searchParams.get("workspaceId");
  const db = getDb();

  if (storyboardId) {
    if (!z.string().uuid().safeParse(storyboardId).success) {
      throw new ValidationError("Invalid storyboardId");
    }

    const [row] = await db
      .select({
        storyboard: visualStoryboards,
        content: generatedContents,
      })
      .from(visualStoryboards)
      .innerJoin(
        generatedContents,
        eq(generatedContents.id, visualStoryboards.generatedContentId)
      )
      .where(eq(visualStoryboards.id, storyboardId))
      .limit(1);

    if (!row) throw new NotFoundError("Visual learning storyboard not found");
    await requireWorkspaceAccess(
      row.content.workspaceId,
      session.user.id,
      "viewer"
    );

    const [scenes, videoAssets, jobs] = await Promise.all([
      db
        .select()
        .from(visualScenes)
        .where(eq(visualScenes.storyboardId, row.storyboard.id))
        .orderBy(asc(visualScenes.sceneIndex)),
      db
        .select()
        .from(visualVideoAssets)
        .where(eq(visualVideoAssets.storyboardId, row.storyboard.id))
        .orderBy(desc(visualVideoAssets.createdAt))
        .limit(5),
      db
        .select()
        .from(mediaJobs)
        .where(eq(mediaJobs.generatedContentId, row.content.id))
        .orderBy(desc(mediaJobs.createdAt))
        .limit(5),
    ]);

    const scenesWithUrls = await Promise.all(
      scenes.map(async (s) => {
        const [slideUrl, audioUrl, clipUrl] = await Promise.all([
          s.sceneSlideImageKey
            ? createPresignedGetUrl({
                key: s.sceneSlideImageKey,
                expiresInSeconds: 300,
              }).catch(() => null)
            : Promise.resolve(null),
          s.sceneAudioKey
            ? createPresignedGetUrl({
                key: s.sceneAudioKey,
                expiresInSeconds: 300,
              }).catch(() => null)
            : Promise.resolve(null),
          s.sceneVideoKey
            ? createPresignedGetUrl({
                key: s.sceneVideoKey,
                expiresInSeconds: 300,
              }).catch(() => null)
            : Promise.resolve(null),
        ]);
        return {
          ...s,
          slideUrl,
          audioUrl,
          clipUrl,
        };
      })
    );

    const assetsWithUrls = await Promise.all(
      videoAssets.map(async (a) => {
        const [videoUrl, srtUrl] = await Promise.all([
          createPresignedGetUrl({
            key: a.storageKey,
            expiresInSeconds: 300,
          }).catch(() => null),
          a.subtitleSrtKey
            ? createPresignedGetUrl({
                key: a.subtitleSrtKey,
                expiresInSeconds: 300,
              }).catch(() => null)
            : Promise.resolve(null),
        ]);
        return {
          ...a,
          videoUrl,
          srtUrl,
          createdAt: a.createdAt.toISOString(),
        };
      })
    );

    const costEstimate = estimateVisualLearningCostUsd({
      scenes: scenes.map((s) => ({
        durationSec: s.durationSec,
        narrationText: s.narrationText,
      })),
      renderMode: row.storyboard.renderMode as
        | "ai_video"
        | "narrated_slides_fallback",
    });

    return NextResponse.json({
      storyboard: {
        id: row.storyboard.id,
        generatedContentId: row.content.id,
        workspaceId: row.content.workspaceId,
        title: row.content.title,
        language: row.content.language,
        status: row.content.status,
        outline: row.storyboard.outlineJson,
        characterBible: row.storyboard.characterBibleJson,
        visualStyle: row.storyboard.visualStyle,
        aspectRatio: row.storyboard.aspectRatio,
        targetDurationSec: row.storyboard.targetDurationSec,
        subtitleEnabled: row.storyboard.subtitleEnabled,
        renderMode: row.storyboard.renderMode,
      },
      scenes: scenesWithUrls,
      videoAssets: assetsWithUrls,
      costEstimate,
      latestJob: jobs[0]
        ? {
            id: jobs[0].id,
            jobType: jobs[0].jobType,
            status: jobs[0].status,
            progressPct: jobs[0].progressPct,
            currentStep: jobs[0].currentStep,
            errorMessage:
              (jobs[0].errorDetail as { message?: string } | null)?.message ??
              null,
          }
        : null,
    });
  }

  if (!workspaceId || !z.string().uuid().safeParse(workspaceId).success) {
    throw new ValidationError("workspaceId or storyboardId is required");
  }

  await requireWorkspaceAccess(workspaceId, session.user.id, "viewer");

  const items = await db
    .select({
      id: visualStoryboards.id,
      title: generatedContents.title,
      language: generatedContents.language,
      status: generatedContents.status,
      visualStyle: visualStoryboards.visualStyle,
      aspectRatio: visualStoryboards.aspectRatio,
      renderMode: visualStoryboards.renderMode,
      targetDurationSec: visualStoryboards.targetDurationSec,
      createdAt: visualStoryboards.createdAt,
    })
    .from(visualStoryboards)
    .innerJoin(
      generatedContents,
      eq(generatedContents.id, visualStoryboards.generatedContentId)
    )
    .where(eq(generatedContents.workspaceId, workspaceId))
    .orderBy(desc(visualStoryboards.createdAt))
    .limit(40);

  return NextResponse.json({
    items: items.map((item) => ({
      ...item,
      createdAt: item.createdAt.toISOString(),
    })),
  });
});

export const POST = withApiHandler(async (req: Request) => {
  const session = await requireSession();
  await enforceRateLimit(`visual:write:${session.user.id}`, 15, 60_000);

  const input = await parseJsonBody(req, createVisualLearningSchema);
  await requireWorkspaceAccess(input.workspaceId, session.user.id, "editor");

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
      "All selected documents must exist and be in 'ready' status"
    );
  }

  const promptVersion = `${VISUAL_STORYBOARD_MODULE_ID}@${VISUAL_STORYBOARD_PROMPT_VERSION}`;
  const jobId = randomUUID();

  const created = await db.transaction(async (tx) => {
    const [content] = await tx
      .insert(generatedContents)
      .values({
        workspaceId: input.workspaceId,
        createdBy: session.user.id,
        kind: "visual_learning",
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

    const [sb] = await tx
      .insert(visualStoryboards)
      .values({
        generatedContentId: content.id,
        outlineJson: {},
        visualStyle: input.visualStyle,
        aspectRatio: input.aspectRatio,
        targetDurationSec: input.targetDurationSec,
        audienceLevel: input.audienceLevel,
        explanationDepth: input.explanationDepth,
        narrationStyle: input.narrationStyle,
        subtitleEnabled: input.subtitleEnabled,
        renderMode: input.renderMode,
      })
      .returning();

    if (!sb) throw new Error("Failed creating visual_storyboards");

    await tx.insert(mediaJobs).values({
      id: jobId,
      workspaceId: input.workspaceId,
      userId: session.user.id,
      generatedContentId: content.id,
      jobType: "visual-storyboard",
      idempotencyKey: `visual-storyboard:${sb.id}`,
      status: "queued",
      progressPct: 0,
      currentStep: "queued",
    });

    return { content, sb };
  });

  await dispatchBackgroundEvent({
    name: "visual/storyboard.requested",
    data: {
      storyboardId: created.sb.id,
      generatedContentId: created.content.id,
      mediaJobId: jobId,
      workspaceId: input.workspaceId,
      userId: session.user.id,
      documentIds: uniqueDocIds,
      config: {
        title: input.title,
        language: input.language,
        targetDurationSec: input.targetDurationSec,
        audienceLevel: input.audienceLevel,
        visualStyle: input.visualStyle,
        explanationDepth: input.explanationDepth,
        narrationStyle: input.narrationStyle,
        aspectRatio: input.aspectRatio,
      },
    },
  });

  return NextResponse.json(
    {
      storyboardId: created.sb.id,
      generatedContentId: created.content.id,
      jobId,
      status: "generating",
    },
    { status: 202 }
  );
});

export const PATCH = withApiHandler(async (req: Request) => {
  const session = await requireSession();
  const input = await parseJsonBody(req, visualLearningPatchSchema);
  const db = getDb();

  const [row] = await db
    .select({
      storyboard: visualStoryboards,
      content: generatedContents,
    })
    .from(visualStoryboards)
    .innerJoin(
      generatedContents,
      eq(generatedContents.id, visualStoryboards.generatedContentId)
    )
    .where(eq(visualStoryboards.id, input.storyboardId))
    .limit(1);

  if (!row) throw new NotFoundError("Storyboard not found");
  await requireWorkspaceAccess(
    row.content.workspaceId,
    session.user.id,
    "editor"
  );

  if (input.action === "save-scenes") {
    for (const sc of input.scenes) {
      await db
        .update(visualScenes)
        .set({
          title: sc.title,
          durationSec: sc.durationSec,
          visualPrompt: sc.visualPrompt,
          narrationText: sc.narrationText,
          onScreenText: sc.onScreenText,
          updatedAt: new Date(),
        })
        .where(
          and(
            eq(visualScenes.id, sc.id),
            eq(visualScenes.storyboardId, row.storyboard.id)
          )
        );
    }

    await db
      .update(visualStoryboards)
      .set({
        ...(input.renderMode !== undefined
          ? { renderMode: input.renderMode }
          : {}),
        ...(input.subtitleEnabled !== undefined
          ? { subtitleEnabled: input.subtitleEnabled }
          : {}),
        updatedAt: new Date(),
      })
      .where(eq(visualStoryboards.id, row.storyboard.id));

    return NextResponse.json({ saved: true });
  }

  if (input.action === "retry-storyboard") {
    const sourceRows = await db
      .select({ documentId: generatedContentSources.documentId })
      .from(generatedContentSources)
      .where(eq(generatedContentSources.generatedContentId, row.content.id));
    const documentIds = [...new Set(sourceRows.map((s) => s.documentId))];
    if (documentIds.length === 0) {
      throw new ValidationError("No source documents linked to this storyboard");
    }

    const cfg = (row.content.configJson ?? {}) as {
      audienceLevel?: string;
      explanationDepth?: string;
      narrationStyle?: string;
    };

    const retryJobId = randomUUID();
    await Promise.all([
      db
        .update(generatedContents)
        .set({ status: "generating", updatedAt: new Date() })
        .where(eq(generatedContents.id, row.content.id)),
      db.insert(mediaJobs).values({
        id: retryJobId,
        workspaceId: row.content.workspaceId,
        userId: session.user.id,
        generatedContentId: row.content.id,
        jobType: "visual-storyboard",
        idempotencyKey: `visual-storyboard-retry:${row.storyboard.id}:${Date.now()}`,
        status: "queued",
        progressPct: 0,
        currentStep: "queued",
      }),
    ]);

    await dispatchBackgroundEvent({
      name: "visual/storyboard.requested",
      data: {
        storyboardId: row.storyboard.id,
        generatedContentId: row.content.id,
        mediaJobId: retryJobId,
        workspaceId: row.content.workspaceId,
        userId: session.user.id,
        documentIds,
        config: {
          title: row.content.title,
          language: row.content.language,
          targetDurationSec: row.storyboard.targetDurationSec,
          audienceLevel: cfg.audienceLevel ?? "university",
          visualStyle: row.storyboard.visualStyle,
          explanationDepth: cfg.explanationDepth ?? "balanced",
          narrationStyle: cfg.narrationStyle ?? "clear_educator",
          aspectRatio: row.storyboard.aspectRatio,
        },
      },
    });

    return NextResponse.json(
      { jobId: retryJobId, status: "generating" },
      { status: 202 }
    );
  }

  // action === "render"
  await assertQuotaAvailable(
    session.user.id,
    input.renderMode === "ai_video" ? "video" : "llm"
  );
  const jobId = randomUUID();
  await db.insert(mediaJobs).values({
    id: jobId,
    workspaceId: row.content.workspaceId,
    userId: session.user.id,
    generatedContentId: row.content.id,
    jobType: "visual-video-rendering",
    idempotencyKey: `visual-render:${row.storyboard.id}:${Date.now()}`,
    status: "queued",
    progressPct: 0,
    currentStep: "queued",
  });

  await dispatchBackgroundEvent({
    name: "visual/render.requested",
    data: {
      storyboardId: row.storyboard.id,
      mediaJobId: jobId,
      workspaceId: row.content.workspaceId,
      userId: session.user.id,
      requestedRenderMode: input.renderMode,
    },
  });

  return NextResponse.json({ jobId, status: "queued" }, { status: 202 });
});

export const DELETE = withApiHandler(async (req: Request) => {
  const session = await requireSession();
  const url = new URL(req.url);
  const storyboardId = url.searchParams.get("storyboardId");
  if (!storyboardId || !z.string().uuid().safeParse(storyboardId).success) {
    throw new ValidationError("Valid storyboardId is required");
  }

  const db = getDb();
  const [row] = await db
    .select({
      storyboard: visualStoryboards,
      content: generatedContents,
    })
    .from(visualStoryboards)
    .innerJoin(
      generatedContents,
      eq(generatedContents.id, visualStoryboards.generatedContentId)
    )
    .where(eq(visualStoryboards.id, storyboardId))
    .limit(1);

  if (!row) throw new NotFoundError("Storyboard not found");
  await requireWorkspaceAccess(
    row.content.workspaceId,
    session.user.id,
    "editor"
  );

  await db
    .delete(generatedContents)
    .where(eq(generatedContents.id, row.content.id));

  return NextResponse.json({ deleted: true, storyboardId });
});
