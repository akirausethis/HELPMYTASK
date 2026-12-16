import { serve } from "inngest/next";
import { inngest } from "@/inngest/client";
import { processDocumentFunction } from "@/inngest/functions/process-document";
import { generateFlashcardsFunction } from "@/inngest/functions/generate-flashcards";
import { generateQuizFunction } from "@/inngest/functions/generate-quiz";
import { recallTranscriptionFunction } from "@/inngest/functions/recall-transcription";
import { recallEvaluationFunction } from "@/inngest/functions/recall-evaluation";
import { generateAssignmentFunction } from "@/inngest/functions/generate-assignment";
import { generatePodcastScriptFunction } from "@/inngest/functions/generate-podcast-script";
import { generatePodcastAudioFunction } from "@/inngest/functions/generate-podcast-audio";
import { generateVisualStoryboardFunction } from "@/inngest/functions/generate-visual-storyboard";
import { renderVisualLearningFunction } from "@/inngest/functions/render-visual-learning";
import { temporaryFileCleanupFunction } from "@/inngest/functions/temporary-file-cleanup";

export const maxDuration = 300;

export const { GET, POST, PUT } = serve({
  client: inngest,
  functions: [
    processDocumentFunction,
    generateFlashcardsFunction,
    generateQuizFunction,
    recallTranscriptionFunction,
    recallEvaluationFunction,
    generateAssignmentFunction,
    generatePodcastScriptFunction,
    generatePodcastAudioFunction,
    generateVisualStoryboardFunction,
    renderVisualLearningFunction,
    temporaryFileCleanupFunction,
  ],
});
