import { randomUUID } from "node:crypto";
import { NextResponse } from "next/server";
import {
  GEMINI_TTS_VOICES,
  PODCAST_SCRIPT_MODULE_ID,
  PODCAST_SCRIPT_PROMPT_VERSION,
} from "@helpmytask/ai";
import {
  createPodcastSchema,
  enforceRateLimit,
  NotFoundError,
  podcastPatchSchema,
  ValidationError,
} from "@helpmytask/core";
import {
  and,
  desc,
  documents,
  eq,
  generatedContents,
  generatedContentSources,
  getDb,
  inArray,
  isNull,
  mediaJobs,
  podcastAudioAssets,
  podcastScripts,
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

function buildDefaultSpeakers(
  speakerCount: number,
  format: string,
  language: "en" | "id"
) {
  const presets = [
    {
      id: "speaker-1",
      name: language === "id" ? "Raka" : "Alex",
      role:
        format === "teacher_student"
          ? language === "id"
            ? "Dosen / Tutor"
            : "Tutor"
          : language === "id"
          ? "Host Utama"
          : "Lead Host",
      voiceId: GEMINI_TTS_VOICES[0],
    },
    {
      id: "speaker-2",
      name: language === "id" ? "Nadia" : "Maya",
      role:
        format === "teacher_student"
          ? language === "id"
            ? "Mahasiswa"
            : "Student"
          : language === "id"
          ? "Co-Host"
          : "Co-Host",
      voiceId: GEMINI_TTS_VOICES[1],
    },
    {
      id: "speaker-3",
      name: language === "id" ? "Bima" : "Sam",
      role: language === "id" ? "Pembahas" : "Discussant",
      voiceId: GEMINI_TTS_VOICES[2],
    },
  ];
  return presets.slice(0, speakerCount);
}

export const GET = withApiHandler(async (req: Request) => {
  const session = await requireSession();
  const url = new URL(req.url);
  const podcastId = url.searchParams.get("podcastId");
  const workspaceId = url.searchParams.get("workspaceId");
  const db = getDb();

  if (podcastId) {
    if (!z.string().uuid().safeParse(podcastId).success) {
      throw new ValidationError("Invalid podcastId");
    }

    const [row] = await db
      .select({
        script: podcastScripts,
        content: generatedContents,
      })
      .from(podcastScripts)
      .innerJoin(
        generatedContents,
        eq(generatedContents.id, podcastScripts.generatedContentId)
      )
      .where(eq(podcastScripts.id, podcastId))
      .limit(1);

    if (!row) throw new NotFoundError("Podcast not found");
    await requireWorkspaceAccess(
      row.content.workspaceId,
      session.user.id,
      "viewer"
    );

    const [assets, jobs] = await Promise.all([
      db
        .select()
        .from(podcastAudioAssets)
        .where(eq(podcastAudioAssets.podcastScriptId, row.script.id))
        .orderBy(desc(podcastAudioAssets.createdAt))
        .limit(10),
      db
        .select()
        .from(mediaJobs)
        .where(eq(mediaJobs.generatedContentId, row.content.id))
        .orderBy(desc(mediaJobs.createdAt))
        .limit(5),
    ]);

    const assetsWithUrls = await Promise.all(
      assets.map(async (a) => {
        let audioSignedUrl: string | null = null;
        try {
          audioSignedUrl = await createPresignedGetUrl({
            key: a.storageKey,
            expiresInSeconds: 300,
          });
        } catch {
          audioSignedUrl = null;
        }
        return {
          ...a,
          audioSignedUrl,
          createdAt: a.createdAt.toISOString(),
        };
      })
    );

    return NextResponse.json({
      podcast: {
        id: row.script.id,
        generatedContentId: row.content.id,
        workspaceId: row.content.workspaceId,
        title: row.content.title,
        language: row.content.language,
        status: row.content.status,
        format: row.script.format,
        speakerCount: row.script.speakerCount,
        speakers: row.script.speakersJson,
        segments: row.script.segmentsJson,
        totalEstimatedSec: row.script.totalEstimatedSec,
        version: row.script.version,
        config: row.content.configJson,
      },
      audioAssets: assetsWithUrls,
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
    throw new ValidationError("workspaceId or podcastId is required");
  }

  await requireWorkspaceAccess(workspaceId, session.user.id, "viewer");

  const items = await db
    .select({
      id: podcastScripts.id,
      title: generatedContents.title,
      language: generatedContents.language,
      status: generatedContents.status,
      format: podcastScripts.format,
      speakerCount: podcastScripts.speakerCount,
      totalEstimatedSec: podcastScripts.totalEstimatedSec,
      createdAt: podcastScripts.createdAt,
    })
    .from(podcastScripts)
    .innerJoin(
      generatedContents,
      eq(generatedContents.id, podcastScripts.generatedContentId)
    )
    .where(eq(generatedContents.workspaceId, workspaceId))
    .orderBy(desc(podcastScripts.createdAt))
    .limit(40);

  return NextResponse.json({
    items: items.map((p) => ({
      ...p,
      createdAt: p.createdAt.toISOString(),
    })),
  });
});

export const POST = withApiHandler(async (req: Request) => {
  const session = await requireSession();
  await enforceRateLimit(`podcasts:write:${session.user.id}`, 20, 60_000);

  const input = await parseJsonBody(req, createPodcastSchema);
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
      "All selected documents must exist and be in 'ready' status"
    );
  }

  const effectiveSpeakerCount =
    input.format === "solo_tutor" ? 1 : input.speakerCount;
  const speakers =
    input.speakers ??
    buildDefaultSpeakers(effectiveSpeakerCount, input.format, input.language);

  const promptVersion = `${PODCAST_SCRIPT_MODULE_ID}@${PODCAST_SCRIPT_PROMPT_VERSION}`;
  const jobId = randomUUID();

  const created = await db.transaction(async (tx) => {
    const [content] = await tx
      .insert(generatedContents)
      .values({
        workspaceId: input.workspaceId,
        createdBy: session.user.id,
        kind: "podcast",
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

    const [scriptRow] = await tx
      .insert(podcastScripts)
      .values({
        generatedContentId: content.id,
        format: input.format,
        speakerCount: effectiveSpeakerCount,
        speakersJson: speakers,
        segmentsJson: [],
        totalEstimatedSec: input.targetDurationMin * 60,
        version: 1,
      })
      .returning();

    if (!scriptRow) throw new Error("Failed creating podcast_scripts");

    await tx.insert(mediaJobs).values({
      id: jobId,
      workspaceId: input.workspaceId,
      userId: session.user.id,
      generatedContentId: content.id,
      jobType: "podcast-script-generation",
      idempotencyKey: `podcast-script:${scriptRow.id}`,
      status: "queued",
      progressPct: 0,
      currentStep: "queued",
    });

    return { content, scriptRow };
  });

  await dispatchBackgroundEvent({
    name: "podcast/script.requested",
    data: {
      podcastScriptId: created.scriptRow.id,
      generatedContentId: created.content.id,
      mediaJobId: jobId,
      workspaceId: input.workspaceId,
      userId: session.user.id,
      documentIds: uniqueDocIds,
      config: {
        title: input.title,
        language: input.language,
        format: input.format,
        targetDurationMin: input.targetDurationMin,
        speakerCount: effectiveSpeakerCount,
        speakingStyle: input.speakingStyle,
        explanationDepth: input.explanationDepth,
        audienceLevel: input.audienceLevel,
        includeIntroOutro: input.includeIntroOutro,
        speakers,
      },
    },
  });

  return NextResponse.json(
    {
      podcastId: created.scriptRow.id,
      generatedContentId: created.content.id,
      jobId,
      status: "generating",
    },
    { status: 202 }
  );
});

export const PATCH = withApiHandler(async (req: Request) => {
  const session = await requireSession();
  const input = await parseJsonBody(req, podcastPatchSchema);
  const db = getDb();

  const [row] = await db
    .select({
      script: podcastScripts,
      content: generatedContents,
    })
    .from(podcastScripts)
    .innerJoin(
      generatedContents,
      eq(generatedContents.id, podcastScripts.generatedContentId)
    )
    .where(eq(podcastScripts.id, input.podcastId))
    .limit(1);

  if (!row) throw new NotFoundError("Podcast not found");
  await requireWorkspaceAccess(
    row.content.workspaceId,
    session.user.id,
    "editor"
  );

  if (input.action === "save-script") {
    const [updated] = await db
      .update(podcastScripts)
      .set({
        speakersJson: input.speakers,
        segmentsJson: input.segments,
        speakerCount: input.speakers.length,
        version: row.script.version + 1,
        updatedAt: new Date(),
      })
      .where(eq(podcastScripts.id, row.script.id))
      .returning();

    return NextResponse.json({ script: updated });
  }

  if (input.action === "retry-script") {
    const sourceRows = await db
      .select({ documentId: generatedContentSources.documentId })
      .from(generatedContentSources)
      .where(eq(generatedContentSources.generatedContentId, row.content.id));

    const documentIds = [...new Set(sourceRows.map((s) => s.documentId))];
    if (documentIds.length === 0) {
      throw new ValidationError("No source documents linked to this podcast");
    }

    const cfg = (row.content.configJson ?? {}) as {
      targetDurationMin?: number;
      speakingStyle?: string;
      explanationDepth?: string;
      audienceLevel?: string;
      includeIntroOutro?: boolean;
    };

    const jobId = randomUUID();
    await Promise.all([
      db
        .update(generatedContents)
        .set({ status: "generating", updatedAt: new Date() })
        .where(eq(generatedContents.id, row.content.id)),
      db.insert(mediaJobs).values({
        id: jobId,
        workspaceId: row.content.workspaceId,
        userId: session.user.id,
        generatedContentId: row.content.id,
        jobType: "podcast-script-generation",
        idempotencyKey: `podcast-script-retry:${row.script.id}:${Date.now()}`,
        status: "queued",
        progressPct: 0,
        currentStep: "queued",
      }),
    ]);

    await dispatchBackgroundEvent({
      name: "podcast/script.requested",
      data: {
        podcastScriptId: row.script.id,
        generatedContentId: row.content.id,
        mediaJobId: jobId,
        workspaceId: row.content.workspaceId,
        userId: session.user.id,
        documentIds,
        config: {
          title: row.content.title,
          language: row.content.language,
          format: row.script.format,
          targetDurationMin: cfg.targetDurationMin ?? 6,
          speakerCount: row.script.speakerCount,
          speakingStyle: cfg.speakingStyle ?? "conversational",
          explanationDepth: cfg.explanationDepth ?? "balanced",
          audienceLevel: cfg.audienceLevel ?? "university",
          includeIntroOutro: cfg.includeIntroOutro ?? true,
          speakers: row.script.speakersJson,
        },
      },
    });

    return NextResponse.json({ jobId, status: "generating" }, { status: 202 });
  }

  // action === "generate-audio" (runs without re-analyzing PDFs)
  const segments = row.script.segmentsJson as unknown[];
  if (segments.length === 0) {
    throw new ValidationError("Podcast script has no dialogue turns yet");
  }

  const jobId = randomUUID();
  const speed =
    input.speakingSpeed ??
    Number(
      (row.content.configJson as { speakingSpeed?: number })?.speakingSpeed ??
        1.0
    );

  await db.insert(mediaJobs).values({
    id: jobId,
    workspaceId: row.content.workspaceId,
    userId: session.user.id,
    generatedContentId: row.content.id,
    jobType: "podcast-audio-generation",
    idempotencyKey: `podcast-audio:${row.script.id}:v${row.script.version}:${Date.now()}`,
    status: "queued",
    progressPct: 0,
    currentStep: "queued",
  });

  await dispatchBackgroundEvent({
    name: "podcast/audio.requested",
    data: {
      podcastScriptId: row.script.id,
      mediaJobId: jobId,
      workspaceId: row.content.workspaceId,
      userId: session.user.id,
      speakingSpeed: speed,
    },
  });

  return NextResponse.json({ jobId, status: "queued" }, { status: 202 });
});

export const DELETE = withApiHandler(async (req: Request) => {
  const session = await requireSession();
  const url = new URL(req.url);
  const podcastId = url.searchParams.get("podcastId");
  if (!podcastId || !z.string().uuid().safeParse(podcastId).success) {
    throw new ValidationError("Valid podcastId is required");
  }

  const db = getDb();
  const [row] = await db
    .select({
      script: podcastScripts,
      content: generatedContents,
    })
    .from(podcastScripts)
    .innerJoin(
      generatedContents,
      eq(generatedContents.id, podcastScripts.generatedContentId)
    )
    .where(eq(podcastScripts.id, podcastId))
    .limit(1);

  if (!row) throw new NotFoundError("Podcast not found");
  await requireWorkspaceAccess(
    row.content.workspaceId,
    session.user.id,
    "editor"
  );

  await db
    .delete(generatedContents)
    .where(eq(generatedContents.id, row.content.id));

  return NextResponse.json({ deleted: true, podcastId });
});
