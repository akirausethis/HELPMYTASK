import { randomUUID } from "node:crypto";
import {
  ACTIVE_RECALL_EVAL_MODULE_ID,
  ACTIVE_RECALL_EVAL_PROMPT_VERSION,
  ASSIGNMENT_WRITING_MODULE_ID,
  buildActiveRecallEvaluationPrompt,
  buildAssignmentWritingPrompt,
  buildFlashcardGenerationPrompt,
  buildPodcastScriptPrompt,
  buildQuizGenerationPrompt,
  buildSrtSubtitles,
  buildVisualStoryboardPrompt,
  concatenateWavBuffers,
  countLowConfidenceWords,
  DeepgramSttProvider,
  FLASHCARD_GENERATION_MODULE_ID,
  GeminiLlmProvider,
  GeminiSttProvider,
  GeminiTtsProvider,
  PODCAST_SCRIPT_MODULE_ID,
  QUIZ_GENERATION_MODULE_ID,
  sanitizeAndDeduplicateFlashcards,
  sanitizeAndDeduplicateQuizQuestions,
  sanitizeAssignmentCitations,
  sanitizePodcastCitations,
  sanitizeRecallEvaluationCitations,
  sanitizeStoryboardCitations,
  VISUAL_STORYBOARD_MODULE_ID,
} from "@helpmytask/ai";
import {
  assessTextQuality,
  computeHandwritingCapacity,
  estimateAssignmentPages,
  LOW_CONFIDENCE_THRESHOLD,
  type PageEstimationConfig,
} from "@helpmytask/core";
import {
  and,
  asc,
  assignmentDrafts,
  assignmentRevisions,
  assignments,
  documentChunks,
  documents,
  ensureDbReady,
  eq,
  flashcards,
  flashcardSets,
  generatedContents,
  getDb,
  gte,
  inArray,
  isNull,
  lte,
  mediaJobs,
  or,
  podcastAudioAssets,
  podcastScripts,
  quizQuestions,
  quizzes,
  recallEvaluations,
  recallRecordings,
  recallSessions,
  studySessions,
  transcripts,
  transcriptWords,
  usageRecords,
  visualScenes,
  visualStoryboards,
} from "@helpmytask/db";
import {
  buildWorkspaceObjectKey,
  createPresignedGetUrl,
  getStoredObjectBuffer,
  putStoredObjectBuffer,
} from "@helpmytask/storage";
import { synthesizeSharedKnowledge } from "@/lib/knowledge-service";

async function markJobFailure(params: {
  mediaJobId?: string | null;
  generatedContentId?: string | null;
  recallSessionId?: string | null;
  error: unknown;
}) {
  const message =
    params.error instanceof Error
      ? params.error.message
      : String(params.error);
  const db = getDb();

  if (params.mediaJobId) {
    await db
      .update(mediaJobs)
      .set({
        status: "failed",
        errorDetail: { message: message.slice(0, 500) },
        completedAt: new Date(),
      })
      .where(eq(mediaJobs.id, params.mediaJobId));
  }
  if (params.generatedContentId) {
    await db
      .update(generatedContents)
      .set({ status: "failed", updatedAt: new Date() })
      .where(eq(generatedContents.id, params.generatedContentId));
  }
  if (params.recallSessionId) {
    await db
      .update(recallSessions)
      .set({ status: "failed" })
      .where(eq(recallSessions.id, params.recallSessionId));
  }
}

/**
 * Self-heals any selected document that was previously marked "ready" with 0
 * extracted text chunks (e.g., scanned PDFs uploaded before batched OCR fix)
 * by running fast local batched OCR automatically before AI synthesis.
 */
async function ensureDocumentsHaveTextChunks(params: {
  workspaceId: string;
  userId: string;
  mediaJobId?: string;
  docs: Array<{ id: string; storageKey: string }>;
}): Promise<void> {
  const db = getDb();
  const docIds = params.docs.map((d) => d.id);
  if (docIds.length === 0) return;

  const existingChunks = await db
    .select({
      documentId: documentChunks.documentId,
      content: documentChunks.content,
    })
    .from(documentChunks)
    .where(inArray(documentChunks.documentId, docIds));

  const textByDoc = new Map<string, string[]>();
  for (const c of existingChunks) {
    const list = textByDoc.get(c.documentId) ?? [];
    if (list.length < 12) list.push(c.content);
    textByDoc.set(c.documentId, list);
  }

  // Re-extract docs that have no chunks OR whose stored text is corrupted glyph soup
  const missingDocs = params.docs.filter((d) => {
    const sample = textByDoc.get(d.id);
    if (!sample || sample.length === 0) return true;
    return assessTextQuality(sample.join("\n")).isGarbled;
  });
  if (missingDocs.length === 0) return;

  if (params.mediaJobId) {
    await db
      .update(mediaJobs)
      .set({
        progressPct: 15,
        currentStep: "running_ocr_on_source_pdf",
      })
      .where(eq(mediaJobs.id, params.mediaJobId));
  }

  const { processDocumentLocally } = await import("@/lib/local-pipeline");
  for (const missing of missingDocs) {
    await processDocumentLocally({
      documentId: missing.id,
      workspaceId: params.workspaceId,
      userId: params.userId,
      storageKey: missing.storageKey,
      force: true,
    });
  }
}

export async function runFlashcardsLocally(data: {
  generatedContentId: string;
  flashcardSetId: string;
  mediaJobId: string;
  workspaceId: string;
  userId: string;
  documentIds: string[];
  language: "en" | "id";
  cardCount: number;
  cardTypes: string[];
  difficulty: string;
}): Promise<void> {
  await ensureDbReady();
  const db = getDb();

  try {
    const docRows = await db
      .select()
      .from(documents)
      .where(
        and(
          eq(documents.workspaceId, data.workspaceId),
          inArray(documents.id, data.documentIds),
          isNull(documents.deletedAt)
        )
      );
    if (docRows.length === 0) {
      throw new Error("No valid source documents found for flashcard set");
    }

    await db
      .update(mediaJobs)
      .set({
        status: "running",
        progressPct: 20,
        currentStep: "loading_shared_knowledge",
        startedAt: new Date(),
      })
      .where(eq(mediaJobs.id, data.mediaJobId));

    await ensureDocumentsHaveTextChunks({
      workspaceId: data.workspaceId,
      userId: data.userId,
      mediaJobId: data.mediaJobId,
      docs: docRows,
    });

    const knowledge = await synthesizeSharedKnowledge({
      workspaceId: data.workspaceId,
      userId: data.userId,
      documentIds: data.documentIds,
      language: data.language,
    });

    await db
      .update(mediaJobs)
      .set({ progressPct: 55, currentStep: "generating_cards" })
      .where(eq(mediaJobs.id, data.mediaJobId));

    const chunks = await db
      .select({
        documentId: documentChunks.documentId,
        pageStart: documentChunks.pageStart,
        sectionHeading: documentChunks.sectionHeading,
        content: documentChunks.content,
      })
      .from(documentChunks)
      .where(inArray(documentChunks.documentId, data.documentIds))
      .orderBy(asc(documentChunks.documentId), asc(documentChunks.chunkIndex))
      .limit(100);

    const prompt = buildFlashcardGenerationPrompt({
      language: data.language,
      cardCount: data.cardCount,
      cardTypes: data.cardTypes,
      difficulty: data.difficulty,
      sharedKnowledge: knowledge.knowledge,
      sourceChunks: chunks.map((c) => ({
        documentId: c.documentId,
        pageNumber: c.pageStart,
        heading: c.sectionHeading ?? undefined,
        text: c.content,
      })),
    });

    const llm = new GeminiLlmProvider();
    const generated = await llm.generateStructured({
      tier: "fast-structured",
      systemPrompt: prompt.systemPrompt,
      userPrompt: prompt.userPrompt,
      schema: prompt.schema,
      temperature: 0.25,
    });

    const cleanCards = sanitizeAndDeduplicateFlashcards(
      generated.data.cards,
      docRows.map((d) => ({ documentId: d.id, pageCount: d.pageCount ?? 1 }))
    ).slice(0, data.cardCount);

    await db
      .delete(flashcards)
      .where(eq(flashcards.flashcardSetId, data.flashcardSetId));

    if (cleanCards.length > 0) {
      await db.insert(flashcards).values(
        cleanCards.map((card, index) => ({
          flashcardSetId: data.flashcardSetId,
          userId: data.userId,
          cardType: card.cardType,
          front: card.front,
          back: card.back,
          explanation: card.explanation,
          difficulty: card.difficulty,
          topic: card.topic,
          learningObjective: card.learningObjective,
          sourceDocumentId: card.sourceDocumentId,
          sourcePage: card.sourcePage,
          position: index,
        }))
      );
    }

    await Promise.all([
      db
        .update(flashcardSets)
        .set({ cardCount: cleanCards.length, updatedAt: new Date() })
        .where(eq(flashcardSets.id, data.flashcardSetId)),
      db
        .update(generatedContents)
        .set({
          status: "ready",
          modelId: generated.modelId,
          updatedAt: new Date(),
        })
        .where(eq(generatedContents.id, data.generatedContentId)),
      db
        .update(mediaJobs)
        .set({
          status: "succeeded",
          progressPct: 100,
          currentStep: "completed",
          completedAt: new Date(),
        })
        .where(eq(mediaJobs.id, data.mediaJobId)),
    ]);

    const totalTokens =
      generated.usage.inputTokens + generated.usage.outputTokens;
    if (totalTokens > 0) {
      await db.insert(usageRecords).values({
        userId: data.userId,
        workspaceId: data.workspaceId,
        jobId: data.mediaJobId,
        category: "llm_tokens",
        provider: llm.providerId,
        modelId: generated.modelId,
        units: totalTokens,
        metadata: {
          module: FLASHCARD_GENERATION_MODULE_ID,
          flashcardSetId: data.flashcardSetId,
        },
      });
    }
  } catch (error) {
    console.error("[LOCAL_FLASHCARDS_ERROR]", error);
    await markJobFailure({
      mediaJobId: data.mediaJobId,
      generatedContentId: data.generatedContentId,
      error,
    });
  }
}

export async function runQuizLocally(data: {
  generatedContentId: string;
  quizId: string;
  mediaJobId: string;
  workspaceId: string;
  userId: string;
  documentIds: string[];
  language: "en" | "id";
  questionCount: number;
  questionTypes: string[];
  difficulty: string;
}): Promise<void> {
  await ensureDbReady();
  const db = getDb();

  try {
    const docRows = await db
      .select()
      .from(documents)
      .where(
        and(
          eq(documents.workspaceId, data.workspaceId),
          inArray(documents.id, data.documentIds),
          isNull(documents.deletedAt)
        )
      );
    if (docRows.length === 0) {
      throw new Error("No valid source documents found for quiz");
    }

    await db
      .update(mediaJobs)
      .set({
        status: "running",
        progressPct: 20,
        currentStep: "loading_shared_knowledge",
        startedAt: new Date(),
      })
      .where(eq(mediaJobs.id, data.mediaJobId));

    await ensureDocumentsHaveTextChunks({
      workspaceId: data.workspaceId,
      userId: data.userId,
      mediaJobId: data.mediaJobId,
      docs: docRows,
    });

    const knowledge = await synthesizeSharedKnowledge({
      workspaceId: data.workspaceId,
      userId: data.userId,
      documentIds: data.documentIds,
      language: data.language,
    });

    await db
      .update(mediaJobs)
      .set({ progressPct: 55, currentStep: "generating_questions" })
      .where(eq(mediaJobs.id, data.mediaJobId));

    const chunks = await db
      .select({
        documentId: documentChunks.documentId,
        pageStart: documentChunks.pageStart,
        sectionHeading: documentChunks.sectionHeading,
        content: documentChunks.content,
      })
      .from(documentChunks)
      .where(inArray(documentChunks.documentId, data.documentIds))
      .orderBy(asc(documentChunks.documentId), asc(documentChunks.chunkIndex))
      .limit(100);

    const prompt = buildQuizGenerationPrompt({
      language: data.language,
      questionCount: data.questionCount,
      questionTypes: data.questionTypes,
      difficulty: data.difficulty,
      sharedKnowledge: knowledge.knowledge,
      sourceChunks: chunks.map((c) => ({
        documentId: c.documentId,
        pageNumber: c.pageStart,
        heading: c.sectionHeading ?? undefined,
        text: c.content,
      })),
    });

    const llm = new GeminiLlmProvider();
    const generated = await llm.generateStructured({
      tier: "deep-reasoning",
      systemPrompt: prompt.systemPrompt,
      userPrompt: prompt.userPrompt,
      schema: prompt.schema,
      temperature: 0.2,
    });

    const cleanQuestions = sanitizeAndDeduplicateQuizQuestions(
      generated.data.questions,
      docRows.map((d) => ({ documentId: d.id, pageCount: d.pageCount ?? 1 })),
      data.language
    ).slice(0, data.questionCount);

    await db
      .delete(quizQuestions)
      .where(eq(quizQuestions.quizId, data.quizId));

    if (cleanQuestions.length > 0) {
      await db.insert(quizQuestions).values(
        cleanQuestions.map((q, index) => ({
          quizId: data.quizId,
          questionType: q.questionType,
          prompt: q.prompt,
          optionsJson: q.options,
          correctAnswer: q.correctAnswer,
          explanation: q.explanation,
          difficulty: q.difficulty,
          topic: q.topic,
          learningObjective: q.learningObjective,
          sourceDocumentId: q.sourceDocumentId,
          sourcePage: q.sourcePage,
          position: index,
        }))
      );
    }

    await Promise.all([
      db
        .update(quizzes)
        .set({ questionCount: cleanQuestions.length, updatedAt: new Date() })
        .where(eq(quizzes.id, data.quizId)),
      db
        .update(generatedContents)
        .set({
          status: "ready",
          modelId: generated.modelId,
          updatedAt: new Date(),
        })
        .where(eq(generatedContents.id, data.generatedContentId)),
      db
        .update(mediaJobs)
        .set({
          status: "succeeded",
          progressPct: 100,
          currentStep: "completed",
          completedAt: new Date(),
        })
        .where(eq(mediaJobs.id, data.mediaJobId)),
    ]);

    const totalTokens =
      generated.usage.inputTokens + generated.usage.outputTokens;
    if (totalTokens > 0) {
      await db.insert(usageRecords).values({
        userId: data.userId,
        workspaceId: data.workspaceId,
        jobId: data.mediaJobId,
        category: "llm_tokens",
        provider: llm.providerId,
        modelId: generated.modelId,
        units: totalTokens,
        metadata: { module: QUIZ_GENERATION_MODULE_ID, quizId: data.quizId },
      });
    }
  } catch (error) {
    console.error("[LOCAL_QUIZ_ERROR]", error);
    await markJobFailure({
      mediaJobId: data.mediaJobId,
      generatedContentId: data.generatedContentId,
      error,
    });
  }
}

export async function runAssignmentLocally(data: {
  assignmentId: string;
  generatedContentId: string;
  mediaJobId: string;
  workspaceId: string;
  userId: string;
  documentIds: string[];
}): Promise<void> {
  await ensureDbReady();
  const db = getDb();

  try {
    const [[assignment], docRows] = await Promise.all([
      db
        .select()
        .from(assignments)
        .where(eq(assignments.id, data.assignmentId))
        .limit(1),
      db
        .select()
        .from(documents)
        .where(
          and(
            eq(documents.workspaceId, data.workspaceId),
            inArray(documents.id, data.documentIds),
            isNull(documents.deletedAt)
          )
        ),
    ]);

    if (!assignment || docRows.length === 0) {
      throw new Error("Assignment or source documents not found");
    }

    await db
      .update(mediaJobs)
      .set({
        status: "running",
        progressPct: 20,
        currentStep: "loading_shared_knowledge",
        startedAt: new Date(),
      })
      .where(eq(mediaJobs.id, data.mediaJobId));

    await ensureDocumentsHaveTextChunks({
      workspaceId: data.workspaceId,
      userId: data.userId,
      mediaJobId: data.mediaJobId,
      docs: docRows,
    });

    const knowledge = await synthesizeSharedKnowledge({
      workspaceId: data.workspaceId,
      userId: data.userId,
      documentIds: data.documentIds,
      language: assignment.language,
    });

    await db
      .update(mediaJobs)
      .set({ progressPct: 55, currentStep: "drafting_sections" })
      .where(eq(mediaJobs.id, data.mediaJobId));

    const estConfig =
      assignment.estimationConfigJson as unknown as PageEstimationConfig;
    const capacity = computeHandwritingCapacity(estConfig);
    const targetMinWords = Math.round(
      assignment.minPages * capacity.estimatedWordsPerPage
    );
    const targetMaxWords = Math.round(
      assignment.maxPages * capacity.estimatedWordsPerPage
    );

    const chunks = await db
      .select({
        documentId: documentChunks.documentId,
        pageStart: documentChunks.pageStart,
        sectionHeading: documentChunks.sectionHeading,
        content: documentChunks.content,
      })
      .from(documentChunks)
      .where(inArray(documentChunks.documentId, data.documentIds))
      .orderBy(asc(documentChunks.documentId), asc(documentChunks.chunkIndex))
      .limit(130);

    const prompt = buildAssignmentWritingPrompt({
      title: assignment.title,
      language: assignment.language,
      targetMinWords,
      targetMaxWords,
      academicTone: assignment.academicTone,
      explanationDepth: assignment.explanationDepth,
      requiredSections: assignment.requiredSectionsJson,
      citationStyle: assignment.citationStyle,
      lecturerRequirements: assignment.lecturerRequirements ?? "",
      documentsMeta: docRows.map((d) => ({ documentId: d.id, title: d.title })),
      sharedKnowledge: knowledge.knowledge,
      sourceChunks: chunks.map((c) => ({
        documentId: c.documentId,
        pageNumber: c.pageStart,
        heading: c.sectionHeading ?? undefined,
        text: c.content,
      })),
    });

    const llm = new GeminiLlmProvider();
    const generated = await llm.generateStructured({
      tier: "deep-reasoning",
      systemPrompt: prompt.systemPrompt,
      userPrompt: prompt.userPrompt,
      schema: prompt.schema,
      temperature: 0.25,
    });

    const sanitized = sanitizeAssignmentCitations(
      generated.data,
      docRows.map((d) => ({ documentId: d.id, pageCount: d.pageCount ?? 1 }))
    );

    const estimation = estimateAssignmentPages({
      title: assignment.title,
      sections: sanitized.sections,
      references: sanitized.references,
      config: estConfig,
      minPages: assignment.minPages,
      maxPages: assignment.maxPages,
    });

    await db
      .update(assignmentDrafts)
      .set({ isCurrent: false })
      .where(eq(assignmentDrafts.assignmentId, data.assignmentId));

    const [draft] = await db
      .insert(assignmentDrafts)
      .values({
        assignmentId: data.assignmentId,
        version: 1,
        sectionsJson: sanitized.sections,
        referencesJson: sanitized.references,
        wordCount: estimation.wordCount,
        estimatedWordsPerPage: estimation.estimatedWordsPerPage,
        estimatedPages: estimation.estimatedPages,
        remainingWordsNeeded: estimation.remainingWordsNeeded,
        isCurrent: true,
      })
      .returning();

    if (!draft) throw new Error("Failed saving assignment draft");

    await db.insert(assignmentRevisions).values({
      assignmentDraftId: draft.id,
      revisionNumber: 1,
      actionType: "initial_generate",
      diffSummary:
        sanitized.contentGaps.length > 0
          ? `Generated with ${sanitized.contentGaps.length} source coverage note(s).`
          : "Initial source-grounded academic draft.",
      snapshotJson: {
        sections: sanitized.sections,
        references: sanitized.references,
        contentGaps: sanitized.contentGaps,
      },
      estimatedPages: estimation.estimatedPages,
    });

    await Promise.all([
      db
        .update(generatedContents)
        .set({
          status: "ready",
          modelId: generated.modelId,
          updatedAt: new Date(),
        })
        .where(eq(generatedContents.id, data.generatedContentId)),
      db
        .update(mediaJobs)
        .set({
          status: "succeeded",
          progressPct: 100,
          currentStep: "completed",
          completedAt: new Date(),
        })
        .where(eq(mediaJobs.id, data.mediaJobId)),
    ]);

    const totalTokens =
      generated.usage.inputTokens + generated.usage.outputTokens;
    if (totalTokens > 0) {
      await db.insert(usageRecords).values({
        userId: data.userId,
        workspaceId: data.workspaceId,
        jobId: data.mediaJobId,
        category: "llm_tokens",
        provider: llm.providerId,
        modelId: generated.modelId,
        units: totalTokens,
        metadata: {
          module: ASSIGNMENT_WRITING_MODULE_ID,
          assignmentId: data.assignmentId,
        },
      });
    }
  } catch (error) {
    console.error("[LOCAL_ASSIGNMENT_ERROR]", error);
    await markJobFailure({
      mediaJobId: data.mediaJobId,
      generatedContentId: data.generatedContentId,
      error,
    });
  }
}

export async function runPodcastScriptLocally(data: {
  podcastScriptId: string;
  generatedContentId: string;
  mediaJobId: string;
  workspaceId: string;
  userId: string;
  documentIds: string[];
  config: {
    title: string;
    language: "en" | "id";
    format: string;
    targetDurationMin: number;
    speakerCount: number;
    speakingStyle: string;
    explanationDepth: string;
    audienceLevel: string;
    includeIntroOutro: boolean;
    speakers: Array<{
      id: string;
      name: string;
      role: string;
      voiceId: string;
    }>;
  };
}): Promise<void> {
  await ensureDbReady();
  const db = getDb();

  try {
    const docRows = await db
      .select()
      .from(documents)
      .where(
        and(
          eq(documents.workspaceId, data.workspaceId),
          inArray(documents.id, data.documentIds),
          isNull(documents.deletedAt)
        )
      );
    if (docRows.length === 0) {
      throw new Error("No valid source documents found for podcast");
    }

    await db
      .update(mediaJobs)
      .set({
        status: "running",
        progressPct: 20,
        currentStep: "loading_shared_knowledge",
        startedAt: new Date(),
      })
      .where(eq(mediaJobs.id, data.mediaJobId));

    await ensureDocumentsHaveTextChunks({
      workspaceId: data.workspaceId,
      userId: data.userId,
      mediaJobId: data.mediaJobId,
      docs: docRows,
    });

    const knowledge = await synthesizeSharedKnowledge({
      workspaceId: data.workspaceId,
      userId: data.userId,
      documentIds: data.documentIds,
      language: data.config.language,
    });

    await db
      .update(mediaJobs)
      .set({ progressPct: 55, currentStep: "writing_script" })
      .where(eq(mediaJobs.id, data.mediaJobId));

    const chunks = await db
      .select({
        documentId: documentChunks.documentId,
        pageStart: documentChunks.pageStart,
        sectionHeading: documentChunks.sectionHeading,
        content: documentChunks.content,
      })
      .from(documentChunks)
      .where(inArray(documentChunks.documentId, data.documentIds))
      .orderBy(asc(documentChunks.documentId), asc(documentChunks.chunkIndex))
      .limit(120);

    const prompt = buildPodcastScriptPrompt({
      ...data.config,
      sharedKnowledge: knowledge.knowledge,
      sourceChunks: chunks.map((c) => ({
        documentId: c.documentId,
        pageNumber: c.pageStart,
        heading: c.sectionHeading ?? undefined,
        text: c.content,
      })),
    });

    const llm = new GeminiLlmProvider();
    const generated = await llm.generateStructured({
      tier: "deep-reasoning",
      systemPrompt: prompt.systemPrompt,
      userPrompt: prompt.userPrompt,
      schema: prompt.schema,
      temperature: 0.3,
    });

    const sanitized = sanitizePodcastCitations(
      generated.data,
      docRows.map((d) => ({ documentId: d.id, pageCount: d.pageCount ?? 1 }))
    );

    await Promise.all([
      db
        .update(podcastScripts)
        .set({
          speakersJson: sanitized.speakers,
          segmentsJson: sanitized.segments,
          totalEstimatedSec: sanitized.totalEstimatedSec,
          updatedAt: new Date(),
        })
        .where(eq(podcastScripts.id, data.podcastScriptId)),
      db
        .update(generatedContents)
        .set({
          status: "ready",
          modelId: generated.modelId,
          updatedAt: new Date(),
        })
        .where(eq(generatedContents.id, data.generatedContentId)),
      db
        .update(mediaJobs)
        .set({
          status: "succeeded",
          progressPct: 100,
          currentStep: "script_ready",
          completedAt: new Date(),
        })
        .where(eq(mediaJobs.id, data.mediaJobId)),
    ]);

    const totalTokens =
      generated.usage.inputTokens + generated.usage.outputTokens;
    if (totalTokens > 0) {
      await db.insert(usageRecords).values({
        userId: data.userId,
        workspaceId: data.workspaceId,
        jobId: data.mediaJobId,
        category: "llm_tokens",
        provider: llm.providerId,
        modelId: generated.modelId,
        units: totalTokens,
        metadata: {
          module: PODCAST_SCRIPT_MODULE_ID,
          podcastScriptId: data.podcastScriptId,
        },
      });
    }
  } catch (error) {
    console.error("[LOCAL_PODCAST_SCRIPT_ERROR]", error);
    await markJobFailure({
      mediaJobId: data.mediaJobId,
      generatedContentId: data.generatedContentId,
      error,
    });
  }
}

export async function runPodcastAudioLocally(data: {
  podcastScriptId: string;
  mediaJobId: string;
  workspaceId: string;
  userId: string;
  speakingSpeed: number;
}): Promise<void> {
  await ensureDbReady();
  const db = getDb();

  try {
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
      .where(eq(podcastScripts.id, data.podcastScriptId))
      .limit(1);

    if (!row) throw new Error("Podcast script not found");

    await db
      .update(mediaJobs)
      .set({
        status: "running",
        progressPct: 15,
        currentStep: "synthesizing_tts",
        startedAt: new Date(),
      })
      .where(eq(mediaJobs.id, data.mediaJobId));

    const speakers = row.script.speakersJson as Array<{
      id: string;
      name: string;
      role: string;
      voiceId: string;
    }>;
    const segments = row.script.segmentsJson as Array<{
      id: string;
      speakerId: string;
      text: string;
    }>;
    const speakerMap = new Map(speakers.map((s) => [s.id, s]));
    const tts = new GeminiTtsProvider();

    const wavBuffers: Uint8Array[] = [];
    let totalChars = 0;
    let totalDurationSec = 0;
    let usedModelId = "";

    for (let i = 0; i < segments.length; i += 1) {
      const seg = segments[i]!;
      const sp = speakerMap.get(seg.speakerId) ?? speakers[0] ?? {
        id: "host",
        voiceId: "Kore",
      };
      const text = seg.text.trim();
      if (!text) continue;
      totalChars += text.length;

      const res = await tts.synthesizeSpeech({
        script: text,
        language: row.content.language,
        speakers: [{ id: sp.id, voiceId: sp.voiceId || "Kore" }],
        speakingSpeed: data.speakingSpeed,
      });
      usedModelId = res.modelId;
      totalDurationSec += res.durationSec;
      wavBuffers.push(res.audioBuffer);

      const pct = Math.min(
        85,
        15 + Math.round(((i + 1) / Math.max(1, segments.length)) * 70)
      );
      await db
        .update(mediaJobs)
        .set({ progressPct: pct })
        .where(eq(mediaJobs.id, data.mediaJobId));
    }

    if (wavBuffers.length === 0) {
      throw new Error("Podcast script contains no speakable segments");
    }

    const finalWav =
      wavBuffers.length === 1
        ? wavBuffers[0]!
        : concatenateWavBuffers(wavBuffers);
    const newAssetId = randomUUID();
    const storageKey = buildWorkspaceObjectKey({
      workspaceId: data.workspaceId,
      category: "podcast-audio",
      entityId: data.podcastScriptId,
      filename: `podcast-${newAssetId}.wav`,
    });

    await putStoredObjectBuffer({
      key: storageKey,
      body: finalWav,
      contentType: "audio/wav",
    });

    await db
      .update(podcastAudioAssets)
      .set({ isCurrent: false })
      .where(eq(podcastAudioAssets.podcastScriptId, data.podcastScriptId));

    await db.insert(podcastAudioAssets).values({
      id: newAssetId,
      podcastScriptId: data.podcastScriptId,
      scriptVersion: row.script.version,
      storageKey,
      durationSec: Number(totalDurationSec.toFixed(2)),
      mimeType: "audio/wav",
      fileSizeBytes: finalWav.byteLength,
      speakingSpeed: data.speakingSpeed,
      providerId: tts.providerId,
      modelId: usedModelId || "gemini-3.8-flash-tts",
      isCurrent: true,
    });

    await Promise.all([
      db
        .update(mediaJobs)
        .set({
          status: "succeeded",
          progressPct: 100,
          currentStep: "audio_ready",
          completedAt: new Date(),
        })
        .where(eq(mediaJobs.id, data.mediaJobId)),
      db.insert(usageRecords).values({
        userId: data.userId,
        workspaceId: data.workspaceId,
        jobId: data.mediaJobId,
        category: "tts_chars",
        provider: tts.providerId,
        modelId: usedModelId || "gemini-3.8-flash-tts",
        units: totalChars,
        metadata: { podcastScriptId: data.podcastScriptId, assetId: newAssetId },
      }),
    ]);
  } catch (error) {
    console.error("[LOCAL_PODCAST_AUDIO_ERROR]", error);
    await markJobFailure({ mediaJobId: data.mediaJobId, error });
  }
}

export async function runVisualStoryboardLocally(data: {
  storyboardId: string;
  generatedContentId: string;
  mediaJobId: string;
  workspaceId: string;
  userId: string;
  documentIds: string[];
  config: {
    title: string;
    language: "en" | "id";
    targetDurationSec: number;
    audienceLevel: string;
    visualStyle: string;
    explanationDepth: string;
    narrationStyle: string;
    aspectRatio: string;
  };
}): Promise<void> {
  await ensureDbReady();
  const db = getDb();

  try {
    const docRows = await db
      .select()
      .from(documents)
      .where(
        and(
          eq(documents.workspaceId, data.workspaceId),
          inArray(documents.id, data.documentIds),
          isNull(documents.deletedAt)
        )
      );
    if (docRows.length === 0) {
      throw new Error("No valid source documents found for storyboard");
    }

    await db
      .update(mediaJobs)
      .set({
        status: "running",
        progressPct: 20,
        currentStep: "loading_shared_knowledge",
        startedAt: new Date(),
      })
      .where(eq(mediaJobs.id, data.mediaJobId));

    await ensureDocumentsHaveTextChunks({
      workspaceId: data.workspaceId,
      userId: data.userId,
      mediaJobId: data.mediaJobId,
      docs: docRows,
    });

    const knowledge = await synthesizeSharedKnowledge({
      workspaceId: data.workspaceId,
      userId: data.userId,
      documentIds: data.documentIds,
      language: data.config.language,
    });

    await db
      .update(mediaJobs)
      .set({ progressPct: 55, currentStep: "planning_storyboard" })
      .where(eq(mediaJobs.id, data.mediaJobId));

    const chunks = await db
      .select({
        documentId: documentChunks.documentId,
        pageStart: documentChunks.pageStart,
        sectionHeading: documentChunks.sectionHeading,
        content: documentChunks.content,
      })
      .from(documentChunks)
      .where(inArray(documentChunks.documentId, data.documentIds))
      .orderBy(asc(documentChunks.documentId), asc(documentChunks.chunkIndex))
      .limit(100);

    const prompt = buildVisualStoryboardPrompt({
      ...data.config,
      sharedKnowledge: knowledge.knowledge,
      sourceChunks: chunks.map((c) => ({
        documentId: c.documentId,
        pageNumber: c.pageStart,
        heading: c.sectionHeading ?? undefined,
        text: c.content,
      })),
    });

    const llm = new GeminiLlmProvider();
    const generated = await llm.generateStructured({
      tier: "deep-reasoning",
      systemPrompt: prompt.systemPrompt,
      userPrompt: prompt.userPrompt,
      schema: prompt.schema,
      temperature: 0.25,
    });

    const sanitized = sanitizeStoryboardCitations(
      generated.data,
      docRows.map((d) => ({ documentId: d.id, pageCount: d.pageCount ?? 1 }))
    );

    await db
      .delete(visualScenes)
      .where(eq(visualScenes.storyboardId, data.storyboardId));

    if (sanitized.scenes.length > 0) {
      await db.insert(visualScenes).values(
        sanitized.scenes.map((scene) => ({
          storyboardId: data.storyboardId,
          sceneIndex: scene.sceneIndex,
          title: scene.title,
          durationSec: scene.durationSec,
          visualPrompt: scene.visualPrompt,
          narrationText: scene.narrationText,
          onScreenText: scene.onScreenText,
          sourceCitationsJson: scene.sourceCitations,
          status: "pending",
        }))
      );
    }

    await Promise.all([
      db
        .update(visualStoryboards)
        .set({
          outlineJson: sanitized.learningOutline,
          characterBibleJson: sanitized.characterAndStyleBible,
          updatedAt: new Date(),
        })
        .where(eq(visualStoryboards.id, data.storyboardId)),
      db
        .update(generatedContents)
        .set({
          status: "ready",
          modelId: generated.modelId,
          updatedAt: new Date(),
        })
        .where(eq(generatedContents.id, data.generatedContentId)),
      db
        .update(mediaJobs)
        .set({
          status: "succeeded",
          progressPct: 100,
          currentStep: "storyboard_ready",
          completedAt: new Date(),
        })
        .where(eq(mediaJobs.id, data.mediaJobId)),
    ]);

    const totalTokens =
      generated.usage.inputTokens + generated.usage.outputTokens;
    if (totalTokens > 0) {
      await db.insert(usageRecords).values({
        userId: data.userId,
        workspaceId: data.workspaceId,
        jobId: data.mediaJobId,
        category: "llm_tokens",
        provider: llm.providerId,
        modelId: generated.modelId,
        units: totalTokens,
        metadata: {
          module: VISUAL_STORYBOARD_MODULE_ID,
          storyboardId: data.storyboardId,
        },
      });
    }
  } catch (error) {
    console.error("[LOCAL_VISUAL_STORYBOARD_ERROR]", error);
    await markJobFailure({
      mediaJobId: data.mediaJobId,
      generatedContentId: data.generatedContentId,
      error,
    });
  }
}

function wrapSlideLines(text: string, maxChars: number): string[] {
  const words = text.trim().split(/\s+/).filter(Boolean);
  const lines: string[] = [];
  let curr = "";
  for (const w of words) {
    if (!curr) curr = w;
    else if (curr.length + 1 + w.length <= maxChars) curr = `${curr} ${w}`;
    else {
      lines.push(curr);
      curr = w;
    }
  }
  if (curr) lines.push(curr);
  return lines;
}

export async function runVisualRenderLocally(data: {
  storyboardId: string;
  mediaJobId: string;
  workspaceId: string;
  userId: string;
  requestedRenderMode: "ai_video" | "narrated_slides_fallback";
}): Promise<void> {
  await ensureDbReady();
  const db = getDb();

  try {
    const [[sb], scenes] = await Promise.all([
      db
        .select({
          storyboard: visualStoryboards,
          content: generatedContents,
        })
        .from(visualStoryboards)
        .innerJoin(
          generatedContents,
          eq(generatedContents.id, visualStoryboards.generatedContentId)
        )
        .where(eq(visualStoryboards.id, data.storyboardId))
        .limit(1),
      db
        .select()
        .from(visualScenes)
        .where(eq(visualScenes.storyboardId, data.storyboardId))
        .orderBy(asc(visualScenes.sceneIndex)),
    ]);

    if (!sb || scenes.length === 0) {
      throw new Error("Storyboard or scenes not found");
    }

    await db
      .update(mediaJobs)
      .set({
        status: "running",
        progressPct: 12,
        currentStep: "rendering_narrated_slides",
        startedAt: new Date(),
      })
      .where(eq(mediaJobs.id, data.mediaJobId));

    const { createCanvas } = await import("@napi-rs/canvas");
    const tts = new GeminiTtsProvider();
    const aspectRatio = sb.storyboard.aspectRatio as "16:9" | "9:16" | "1:1";
    const dims =
      aspectRatio === "9:16"
        ? { width: 720, height: 1280 }
        : aspectRatio === "1:1"
        ? { width: 1024, height: 1024 }
        : { width: 1280, height: 720 };

    let totalTtsChars = 0;
    const renderedCues: Array<{
      sceneIndex: number;
      durationSec: number;
      text: string;
    }> = [];

    for (let i = 0; i < scenes.length; i += 1) {
      const scene = scenes[i]!;
      await db
        .update(visualScenes)
        .set({ status: "generating", updatedAt: new Date() })
        .where(eq(visualScenes.id, scene.id));

      // 1. Render crisp editorial slide PNG
      const canvas = createCanvas(dims.width, dims.height);
      const ctx = canvas.getContext("2d");
      ctx.fillStyle = "#F7F4EE";
      ctx.fillRect(0, 0, dims.width, dims.height);
      ctx.fillStyle = "#164434";
      ctx.fillRect(0, 0, dims.width, 12);

      const padX = Math.round(dims.width * 0.075);
      const cardTop = Math.round(dims.height * 0.1);
      const cardW = dims.width - padX * 2;
      const cardH = Math.round(dims.height * 0.8);
      ctx.fillStyle = "#FFFFFF";
      ctx.strokeStyle = "#E2DCD1";
      ctx.lineWidth = 2;
      ctx.fillRect(padX, cardTop, cardW, cardH);
      ctx.strokeRect(padX, cardTop, cardW, cardH);

      const innerX = padX + 44;
      let cursorY = cardTop + 56;
      ctx.fillStyle = "#E6F0EB";
      ctx.fillRect(innerX, cursorY - 22, 175, 32);
      ctx.fillStyle = "#164434";
      ctx.font = "bold 15px sans-serif";
      ctx.fillText(
        `SCENE ${scene.sceneIndex + 1} / ${scenes.length}`,
        innerX + 14,
        cursorY
      );

      cursorY += 56;
      ctx.fillStyle = "#171614";
      ctx.font = "bold 34px serif";
      const maxTitleChars = aspectRatio === "9:16" ? 26 : 44;
      for (const line of wrapSlideLines(scene.title, maxTitleChars).slice(0, 3)) {
        ctx.fillText(line, innerX, cursorY);
        cursorY += 44;
      }

      cursorY += 16;
      const bodyText = scene.onScreenText.trim() || scene.narrationText;
      ctx.fillStyle = "#EFEAE0";
      ctx.fillRect(innerX, cursorY, cardW - 88, 185);
      ctx.fillStyle = "#B85D34";
      ctx.fillRect(innerX, cursorY, 6, 185);

      ctx.fillStyle = "#171614";
      ctx.font = "22px sans-serif";
      let bodyY = cursorY + 42;
      const maxBodyChars = aspectRatio === "9:16" ? 32 : 56;
      for (const line of wrapSlideLines(bodyText, maxBodyChars).slice(0, 4)) {
        ctx.fillText(line, innerX + 24, bodyY);
        bodyY += 34;
      }

      const citationLabel = scene.sourceCitationsJson
        .map((c) => `p.${c.pageNumber}`)
        .join(", ");
      ctx.fillStyle = "#57534C";
      ctx.font = "16px monospace";
      ctx.fillText(
        citationLabel
          ? `Source: ${citationLabel} · Narrated Slide Alternative`
          : "Source-grounded lesson · Narrated Slide Alternative",
        innerX,
        cardTop + cardH - 30
      );

      const slidePng = new Uint8Array(canvas.toBuffer("image/png"));
      canvas.width = 0;
      canvas.height = 0;

      const slideImageKey = buildWorkspaceObjectKey({
        workspaceId: data.workspaceId,
        category: "visual-scene",
        entityId: data.storyboardId,
        filename: `slide-${scene.id}.png`,
      });
      await putStoredObjectBuffer({
        key: slideImageKey,
        body: slidePng,
        contentType: "image/png",
      });

      // 2. Synthesize narration WAV audio via Gemini TTS
      let audioKey: string | null = null;
      let actualDuration = scene.durationSec;
      try {
        const audioRes = await tts.synthesizeSpeech({
          script: scene.narrationText,
          language: sb.content.language,
          speakers: [{ id: "narrator", voiceId: "Kore" }],
        });
        totalTtsChars += scene.narrationText.length;
        actualDuration = Math.max(3, audioRes.durationSec);
        audioKey = buildWorkspaceObjectKey({
          workspaceId: data.workspaceId,
          category: "visual-scene",
          entityId: data.storyboardId,
          filename: `audio-${scene.id}.wav`,
        });
        await putStoredObjectBuffer({
          key: audioKey,
          body: audioRes.audioBuffer,
          contentType: "audio/wav",
        });
      } catch (ttsErr) {
        console.warn("[LOCAL_VISUAL_TTS_WARNING]", ttsErr);
      }

      const fallbackNotice =
        data.requestedRenderMode === "ai_video"
          ? "AI video model quota/FFmpeg is unavailable locally; rendered as Narrated Slide Alternative."
          : null;

      await db
        .update(visualScenes)
        .set({
          sceneSlideImageKey: slideImageKey,
          sceneAudioKey: audioKey,
          durationSec: actualDuration,
          status: "ready",
          errorMessage: fallbackNotice,
          updatedAt: new Date(),
        })
        .where(eq(visualScenes.id, scene.id));

      renderedCues.push({
        sceneIndex: scene.sceneIndex,
        durationSec: actualDuration,
        text: scene.narrationText,
      });

      const pct = Math.min(
        90,
        15 + Math.round(((i + 1) / scenes.length) * 75)
      );
      await db
        .update(mediaJobs)
        .set({ progressPct: pct })
        .where(eq(mediaJobs.id, data.mediaJobId));
    }

    if (sb.storyboard.subtitleEnabled && renderedCues.length > 0) {
      const srtText = buildSrtSubtitles(renderedCues);
      const srtKey = buildWorkspaceObjectKey({
        workspaceId: data.workspaceId,
        category: "visual-render",
        entityId: data.storyboardId,
        filename: `subtitles-${randomUUID()}.srt`,
      });
      await putStoredObjectBuffer({
        key: srtKey,
        body: Buffer.from(srtText, "utf8"),
        contentType: "application/x-subrip",
      });
    }

    await db
      .update(visualStoryboards)
      .set({
        renderMode: "narrated_slides_fallback",
        updatedAt: new Date(),
      })
      .where(eq(visualStoryboards.id, data.storyboardId));

    if (totalTtsChars > 0) {
      await db.insert(usageRecords).values({
        userId: data.userId,
        workspaceId: data.workspaceId,
        jobId: data.mediaJobId,
        category: "tts_chars",
        provider: tts.providerId,
        modelId: process.env.AI_MODEL_TTS || "gemini-3.8-flash-tts",
        units: totalTtsChars,
        metadata: { storyboardId: data.storyboardId },
      });
    }

    await db
      .update(mediaJobs)
      .set({
        status: "succeeded",
        progressPct: 100,
        currentStep: "slides_and_audio_ready",
        completedAt: new Date(),
      })
      .where(eq(mediaJobs.id, data.mediaJobId));
  } catch (error) {
    console.error("[LOCAL_VISUAL_RENDER_ERROR]", error);
    await markJobFailure({ mediaJobId: data.mediaJobId, error });
  }
}

export async function runRecallEvaluationLocally(data: {
  recallSessionId: string;
  studySessionId: string;
  transcriptId: string;
  mediaJobId: string;
  workspaceId: string;
  userId: string;
  language: "en" | "id";
}): Promise<void> {
  await ensureDbReady();
  const db = getDb();

  try {
    const [[study], [transcript]] = await Promise.all([
      db
        .select()
        .from(studySessions)
        .where(eq(studySessions.id, data.studySessionId))
        .limit(1),
      db
        .select()
        .from(transcripts)
        .where(eq(transcripts.id, data.transcriptId))
        .limit(1),
    ]);

    if (!study || !transcript) {
      throw new Error("Study session or transcript not found");
    }

    await Promise.all([
      db
        .update(recallSessions)
        .set({ status: "evaluating" })
        .where(eq(recallSessions.id, data.recallSessionId)),
      db
        .update(studySessions)
        .set({ status: "evaluating", updatedAt: new Date() })
        .where(eq(studySessions.id, data.studySessionId)),
      db
        .update(mediaJobs)
        .set({
          status: "running",
          progressPct: 30,
          currentStep: "evaluating_recall",
          startedAt: new Date(),
        })
        .where(eq(mediaJobs.id, data.mediaJobId)),
    ]);

    const docScopes = study.selectedDocumentsJson;
    const docIds = [...new Set(docScopes.map((d) => d.documentId))];

    const docRows = await db
      .select()
      .from(documents)
      .where(
        and(
          eq(documents.workspaceId, data.workspaceId),
          inArray(documents.id, docIds),
          isNull(documents.deletedAt)
        )
      );

    const scopeFilters = docScopes.map((scope) => {
      if (scope.pageStart !== undefined && scope.pageEnd !== undefined) {
        return and(
          eq(documentChunks.documentId, scope.documentId),
          gte(documentChunks.pageEnd, scope.pageStart),
          lte(documentChunks.pageStart, scope.pageEnd)
        );
      }
      return eq(documentChunks.documentId, scope.documentId);
    });

    const chunks = await db
      .select({
        documentId: documentChunks.documentId,
        pageStart: documentChunks.pageStart,
        sectionHeading: documentChunks.sectionHeading,
        content: documentChunks.content,
      })
      .from(documentChunks)
      .where(or(...scopeFilters))
      .orderBy(asc(documentChunks.documentId), asc(documentChunks.chunkIndex))
      .limit(120);

    let sharedKnowledge = null;
    try {
      const synthesized = await synthesizeSharedKnowledge({
        workspaceId: data.workspaceId,
        userId: data.userId,
        documentIds: docIds,
        language: data.language,
      });
      sharedKnowledge = synthesized.knowledge;
    } catch {
      sharedKnowledge = null;
    }

    const studentText =
      transcript.editedText?.trim() || transcript.verbatimText.trim();

    const prompt = buildActiveRecallEvaluationPrompt({
      language: data.language,
      studentTranscript: studentText,
      sharedKnowledge,
      sourceChunks: chunks.map((c) => ({
        documentId: c.documentId,
        pageNumber: c.pageStart,
        heading: c.sectionHeading ?? undefined,
        text: c.content,
      })),
    });

    const llm = new GeminiLlmProvider();
    const generated = await llm.generateStructured({
      tier: "deep-reasoning",
      systemPrompt: prompt.systemPrompt,
      userPrompt: prompt.userPrompt,
      schema: prompt.schema,
      temperature: 0.1,
    });

    const sanitized = sanitizeRecallEvaluationCitations(
      generated.data,
      docRows.map((d) => ({ documentId: d.id, pageCount: d.pageCount ?? 1 }))
    );

    const promptVersion = `${ACTIVE_RECALL_EVAL_MODULE_ID}@${ACTIVE_RECALL_EVAL_PROMPT_VERSION}`;

    await db.insert(recallEvaluations).values({
      recallSessionId: data.recallSessionId,
      transcriptId: data.transcriptId,
      promptVersion,
      modelId: generated.modelId,
      overallScore: sanitized.overallScore,
      rubricScoresJson: sanitized.rubricScores,
      correctlyExplainedJson: sanitized.correctlyExplained,
      missingConceptsJson: sanitized.missingConcepts,
      incorrectExplanationsJson: sanitized.incorrectExplanations,
      omittedTerminologyJson: sanitized.omittedTerminology,
      unsupportedStatementsJson: sanitized.unsupportedStatements,
      suggestedCorrectionsJson: sanitized.suggestedCorrections,
      topicsToReviewJson: sanitized.topicsToReview,
      followUpPlanJson: sanitized.followUpPlan,
    });

    await Promise.all([
      db
        .update(recallSessions)
        .set({ status: "completed", endedAt: new Date() })
        .where(eq(recallSessions.id, data.recallSessionId)),
      db
        .update(studySessions)
        .set({ status: "completed", updatedAt: new Date() })
        .where(eq(studySessions.id, data.studySessionId)),
      db
        .update(mediaJobs)
        .set({
          status: "succeeded",
          progressPct: 100,
          currentStep: "completed",
          completedAt: new Date(),
        })
        .where(eq(mediaJobs.id, data.mediaJobId)),
    ]);

    const totalTokens =
      generated.usage.inputTokens + generated.usage.outputTokens;
    if (totalTokens > 0) {
      await db.insert(usageRecords).values({
        userId: data.userId,
        workspaceId: data.workspaceId,
        jobId: data.mediaJobId,
        category: "llm_tokens",
        provider: llm.providerId,
        modelId: generated.modelId,
        units: totalTokens,
        metadata: {
          module: ACTIVE_RECALL_EVAL_MODULE_ID,
          recallSessionId: data.recallSessionId,
          transcriptId: data.transcriptId,
        },
      });
    }
  } catch (error) {
    console.error("[LOCAL_RECALL_EVAL_ERROR]", error);
    await markJobFailure({
      mediaJobId: data.mediaJobId,
      recallSessionId: data.recallSessionId,
      error,
    });
  }
}

export async function runRecallTranscriptionLocally(data: {
  recallSessionId: string;
  studySessionId: string;
  recordingId: string;
  mediaJobId: string;
  workspaceId: string;
  userId: string;
  language: "en" | "id";
}): Promise<void> {
  await ensureDbReady();
  const db = getDb();

  try {
    const [rec] = await db
      .select()
      .from(recallRecordings)
      .where(eq(recallRecordings.id, data.recordingId))
      .limit(1);

    if (!rec || rec.deletedAt) {
      throw new Error("Recall recording no longer exists.");
    }

    await Promise.all([
      db
        .update(recallSessions)
        .set({ status: "transcribing" })
        .where(eq(recallSessions.id, data.recallSessionId)),
      db
        .update(studySessions)
        .set({ status: "transcribing", updatedAt: new Date() })
        .where(eq(studySessions.id, data.studySessionId)),
      db
        .update(mediaJobs)
        .set({
          status: "running",
          progressPct: 25,
          currentStep: "transcribing_audio",
          startedAt: new Date(),
        })
        .where(eq(mediaJobs.id, data.mediaJobId)),
    ]);

    let providerId = "google-gemini-audio";
    let res: {
      modelId: string;
      languageDetected: string;
      verbatimText: string;
      meanConfidence: number;
      words: Array<{
        wordIndex: number;
        word: string;
        punctuatedWord: string;
        startMs: number;
        endMs: number;
        confidence: number;
        isFiller: boolean;
        speakerLabel?: string;
      }>;
    };

    if (process.env.DEEPGRAM_API_KEY?.trim()) {
      const signedUrl = await createPresignedGetUrl({
        key: rec.storageKey,
        expiresInSeconds: 600,
      });
      const dg = new DeepgramSttProvider();
      providerId = dg.providerId;
      res = await dg.transcribeAudio({
        audioUrl: signedUrl,
        language: data.language,
        verbatim: true,
      });
    } else {
      const audioBytes = await getStoredObjectBuffer(rec.storageKey);
      const geminiStt = new GeminiSttProvider();
      providerId = geminiStt.providerId;
      res = await geminiStt.transcribeBuffer({
        audioBytes,
        mimeType: rec.mimeType || "audio/webm",
        language: data.language,
        durationSec: Math.max(1, rec.durationSec),
        verbatim: true,
      });
    }

    const lowConfCount = countLowConfidenceWords(res.words);
    const [existingTranscript] = await db
      .select()
      .from(transcripts)
      .where(eq(transcripts.recallRecordingId, data.recordingId))
      .limit(1);

    let transcriptId = existingTranscript?.id;
    if (existingTranscript) {
      await db
        .update(transcripts)
        .set({
          providerId,
          modelId: res.modelId,
          languageDetected: res.languageDetected,
          verbatimText: res.verbatimText,
          meanConfidence: res.meanConfidence,
          lowConfidenceWordCount: lowConfCount,
          updatedAt: new Date(),
        })
        .where(eq(transcripts.id, existingTranscript.id));
      await db
        .delete(transcriptWords)
        .where(eq(transcriptWords.transcriptId, existingTranscript.id));
    } else {
      const [inserted] = await db
        .insert(transcripts)
        .values({
          recallRecordingId: data.recordingId,
          providerId,
          modelId: res.modelId,
          languageDetected: res.languageDetected,
          verbatimText: res.verbatimText,
          meanConfidence: res.meanConfidence,
          lowConfidenceWordCount: lowConfCount,
        })
        .returning();
      transcriptId = inserted?.id;
    }

    if (!transcriptId) throw new Error("Failed storing transcript row");

    if (res.words.length > 0) {
      await db.insert(transcriptWords).values(
        res.words.map((w) => ({
          transcriptId,
          wordIndex: w.wordIndex,
          word: w.word,
          punctuatedWord: w.punctuatedWord,
          startMs: w.startMs,
          endMs: w.endMs,
          confidence: w.confidence,
          isFiller: w.isFiller,
          isLowConfidence: w.confidence < LOW_CONFIDENCE_THRESHOLD,
          speakerLabel: w.speakerLabel ?? null,
        }))
      );
    }

    await Promise.all([
      db
        .update(mediaJobs)
        .set({
          status: "succeeded",
          progressPct: 100,
          currentStep: "transcribed",
          completedAt: new Date(),
        })
        .where(eq(mediaJobs.id, data.mediaJobId)),
      db.insert(usageRecords).values({
        userId: data.userId,
        workspaceId: data.workspaceId,
        jobId: data.mediaJobId,
        category: "stt_seconds",
        provider: providerId,
        modelId: res.modelId,
        units: Math.max(1, Math.ceil(rec.durationSec)),
        metadata: {
          recallSessionId: data.recallSessionId,
          recordingId: data.recordingId,
        },
      }),
    ]);

    // Chain evidence-based AI evaluation automatically!
    const evalJobId = randomUUID();
    await db.insert(mediaJobs).values({
      id: evalJobId,
      workspaceId: data.workspaceId,
      userId: data.userId,
      recallSessionId: data.recallSessionId,
      jobType: "recall-evaluation",
      idempotencyKey: `recall-eval:${data.recallSessionId}:${transcriptId}:${Date.now()}`,
      status: "queued",
      progressPct: 0,
      currentStep: "queued",
    });

    await runRecallEvaluationLocally({
      recallSessionId: data.recallSessionId,
      studySessionId: data.studySessionId,
      transcriptId,
      mediaJobId: evalJobId,
      workspaceId: data.workspaceId,
      userId: data.userId,
      language: data.language,
    });
  } catch (error) {
    console.error("[LOCAL_RECALL_TRANSCRIPTION_ERROR]", error);
    await markJobFailure({
      mediaJobId: data.mediaJobId,
      recallSessionId: data.recallSessionId,
      error,
    });
  }
}
