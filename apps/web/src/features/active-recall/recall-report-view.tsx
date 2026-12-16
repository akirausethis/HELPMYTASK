"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useRef, useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import {
  AlertTriangle,
  ArrowLeft,
  CheckCircle2,
  Loader2,
  RotateCcw,
  Save,
  XCircle,
} from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Textarea } from "@/components/ui/input";

interface SourceRef {
  documentId: string;
  pageNumber: number;
}

interface ReportResponse {
  studySession: {
    id: string;
    title: string;
    language: "en" | "id";
    status: string;
  };
  recallSession: {
    id: string;
    attemptNumber: number;
    status: string;
  } | null;
  recording: {
    id: string;
    durationSec: number;
    audioSignedUrl: string | null;
  } | null;
  transcript: {
    id: string;
    verbatimText: string;
    editedText: string | null;
    languageDetected: string;
    meanConfidence: number;
    lowConfidenceWordCount: number;
    isUserCorrected: boolean;
    words: Array<{
      id: string;
      wordIndex: number;
      punctuatedWord: string;
      startMs: number;
      confidence: number;
      isFiller: boolean;
      isLowConfidence: boolean;
      userEditedWord: string | null;
    }>;
  } | null;
  evaluation: {
    overallScore: number;
    rubricScores: Record<string, number>;
    correctlyExplained: Array<{
      concept: string;
      transcriptExcerpt: string;
      sourceRefs: SourceRef[];
    }>;
    missingConcepts: Array<{
      concept: string;
      importance: string;
      sourceRefs: SourceRef[];
    }>;
    incorrectExplanations: Array<{
      claim: string;
      transcriptExcerpt: string;
      correction: string;
      sourceRefs: SourceRef[];
    }>;
    omittedTerminology: Array<{
      term: string;
      context: string;
      sourceRefs: SourceRef[];
    }>;
    unsupportedStatements: Array<{
      statement: string;
      transcriptExcerpt: string;
      note: string;
    }>;
    suggestedCorrections: string[];
    topicsToReview: Array<{
      topic: string;
      sourceRefs: SourceRef[];
    }>;
    followUpPlan: {
      summary: string;
      suggestedReadingDurationSec: number;
      suggestedRecallDurationSec: number;
      focusPages: SourceRef[];
    };
  } | null;
}

const RUBRIC_LABELS: Record<string, string> = {
  conceptualAccuracy: "Conceptual Accuracy",
  topicCoverage: "Topic Coverage",
  missingConceptsScore: "Concept Completeness",
  misconceptionsScore: "Absence of Misconceptions",
  explanationClarity: "Explanation Clarity",
  logicalStructure: "Logical Structure",
  terminologyAccuracy: "Terminology Accuracy",
  relationshipExplanation: "Concept Relationships",
  unsupportedStatementsScore: "Source Groundedness",
};

export function RecallReportView({
  workspaceId,
  sessionId,
}: {
  workspaceId: string;
  sessionId: string;
}) {
  const router = useRouter();
  const queryClient = useQueryClient();
  const audioRef = useRef<HTMLAudioElement | null>(null);
  const [editingTranscript, setEditingTranscript] = useState(false);
  const [draftTranscriptText, setDraftTranscriptText] = useState("");

  const { data, isLoading, isError, error } = useQuery<ReportResponse>({
    queryKey: ["active-recall-report", sessionId],
    queryFn: async () => {
      const res = await fetch(`/api/active-recall?sessionId=${sessionId}`);
      if (!res.ok) {
        const body = await res.json().catch(() => null);
        throw new Error(body?.error?.message || "Failed loading report");
      }
      return res.json();
    },
    refetchInterval: (query) => {
      const st = query.state.data?.recallSession?.status;
      return st && ["uploaded", "transcribing", "evaluating"].includes(st)
        ? 2500
        : false;
    },
  });

  const saveTranscriptMutation = useMutation({
    mutationFn: async (reEvaluate: boolean) => {
      if (!data?.transcript) return;
      const res = await fetch("/api/transcription", {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          transcriptId: data.transcript.id,
          editedText: draftTranscriptText,
          reEvaluate,
        }),
      });
      if (!res.ok) throw new Error("Failed updating transcript");
      return res.json();
    },
    onSuccess: () => {
      setEditingTranscript(false);
      queryClient.invalidateQueries({
        queryKey: ["active-recall-report", sessionId],
      });
    },
  });

  const secondRecallMutation = useMutation({
    mutationFn: async () => {
      if (!data?.recallSession) throw new Error("No recall session found");
      const res = await fetch("/api/active-recall", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          action: "create-second-recall",
          parentRecallSessionId: data.recallSession.id,
        }),
      });
      const body = await res.json().catch(() => null);
      if (!res.ok) throw new Error(body?.error?.message || "Failed creating 2nd session");
      return body.studySession.id as string;
    },
    onSuccess: (newStudyId) => {
      router.push(`/workspaces/${workspaceId}/active-recall/${newStudyId}`);
    },
  });

  if (isLoading) {
    return <Card className="h-96 animate-pulse bg-subtle/40" />;
  }

  if (isError || !data) {
    return (
      <Card className="border-red-200 bg-red-50">
        <CardContent className="p-6 text-sm text-danger">
          {(error as Error)?.message || "Unable to load evaluation report."}
        </CardContent>
      </Card>
    );
  }

  const { studySession, recallSession, recording, transcript, evaluation } =
    data;
  const isProcessing =
    recallSession &&
    ["uploaded", "transcribing", "evaluating"].includes(recallSession.status);

  const seekAudio = (ms: number) => {
    if (audioRef.current) {
      audioRef.current.currentTime = ms / 1000;
      void audioRef.current.play();
    }
  };

  return (
    <div className="space-y-8">
      <div className="flex flex-col justify-between gap-4 border-b border-border-editorial pb-5 sm:flex-row sm:items-start">
        <div>
          <Link
            href={`/workspaces/${workspaceId}/active-recall`}
            className="inline-flex items-center gap-1.5 text-sm text-ink-muted hover:text-ink"
          >
            <ArrowLeft className="h-4 w-4" />
            All recall sessions
          </Link>
          <div className="mt-3 flex flex-wrap items-center gap-2">
            <Badge
              tone={
                recallSession?.status === "completed"
                  ? "success"
                  : recallSession?.status === "failed"
                  ? "danger"
                  : "accent"
              }
            >
              {recallSession?.status ?? studySession.status}
            </Badge>
            {transcript ? (
              <Badge tone="neutral">
                Mean STT confidence:{" "}
                {Math.round(transcript.meanConfidence * 100)}%
              </Badge>
            ) : null}
          </div>
          <h1 className="mt-2 font-serif text-3xl font-semibold text-ink">
            {studySession.title} — Evaluation Report
          </h1>
        </div>

        {evaluation ? (
          <div className="flex items-center gap-3">
            <div className="rounded-xl border border-border-editorial bg-surface px-5 py-2.5 text-right">
              <p className="font-mono text-xs text-ink-muted">Overall Score</p>
              <p className="font-serif text-3xl font-semibold text-accent">
                {Math.round(evaluation.overallScore)}/100
              </p>
            </div>
            <Button
              type="button"
              disabled={secondRecallMutation.isPending}
              onClick={() => secondRecallMutation.mutate()}
            >
              <RotateCcw className="h-4 w-4" />
              Start 2nd Recall
            </Button>
          </div>
        ) : null}
      </div>

      {isProcessing ? (
        <Card>
          <CardContent className="flex items-center justify-center gap-3 py-14 text-sm text-ink-muted">
            <Loader2 className="h-5 w-5 animate-spin text-accent" />
            <span>
              Currently {recallSession?.status}... Verbatim transcription and
              source-grounded evaluation will appear automatically.
            </span>
          </CardContent>
        </Card>
      ) : null}

      {/* Audio & Verbatim Transcript */}
      {transcript ? (
        <Card>
          <CardHeader>
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div>
                <CardTitle className="text-xl">
                  Recorded Audio &amp; Verbatim Transcript
                </CardTitle>
                <p className="mt-1 text-xs text-ink-muted">
                  Automated transcription may contain errors and does not
                  guarantee 100% accuracy. Amber words indicate low confidence
                  (&lt;72%); click any word to jump audio playback.
                </p>
              </div>
              <div className="flex items-center gap-2">
                {transcript.lowConfidenceWordCount > 0 ? (
                  <Badge tone="warning">
                    {transcript.lowConfidenceWordCount} uncertain words
                  </Badge>
                ) : null}
                <Button
                  type="button"
                  variant="secondary"
                  size="sm"
                  onClick={() => {
                    setDraftTranscriptText(
                      transcript.editedText ?? transcript.verbatimText
                    );
                    setEditingTranscript((e) => !e);
                  }}
                >
                  {editingTranscript ? "Cancel edit" : "Correct transcript"}
                </Button>
              </div>
            </div>
          </CardHeader>
          <CardContent className="space-y-4">
            {recording?.audioSignedUrl ? (
              <audio
                ref={audioRef}
                controls
                src={recording.audioSignedUrl}
                className="w-full"
              />
            ) : null}

            {editingTranscript ? (
              <div className="space-y-3">
                <Textarea
                  value={draftTranscriptText}
                  onChange={(e) => setDraftTranscriptText(e.target.value)}
                  className="min-h-40"
                />
                <div className="flex flex-wrap justify-end gap-2">
                  <Button
                    type="button"
                    variant="secondary"
                    size="sm"
                    disabled={saveTranscriptMutation.isPending}
                    onClick={() => saveTranscriptMutation.mutate(false)}
                  >
                    <Save className="h-3.5 w-3.5" />
                    Save corrections
                  </Button>
                  <Button
                    type="button"
                    size="sm"
                    disabled={saveTranscriptMutation.isPending}
                    onClick={() => saveTranscriptMutation.mutate(true)}
                  >
                    Save &amp; Re-evaluate
                  </Button>
                </div>
              </div>
            ) : transcript.words.length > 0 ? (
              <div className="rounded-lg border border-border-editorial bg-canvas p-4 leading-relaxed">
                {transcript.words.map((w) => (
                  <button
                    key={w.id}
                    type="button"
                    onClick={() => seekAudio(w.startMs)}
                    title={`Confidence: ${Math.round(w.confidence * 100)}%`}
                    className={`mr-1 inline rounded px-0.5 text-sm transition-colors hover:bg-subtle ${
                      w.isLowConfidence
                        ? "bg-amber-100 text-warning underline decoration-amber-400"
                        : w.isFiller
                        ? "text-ink-muted italic"
                        : "text-ink"
                    }`}
                  >
                    {w.userEditedWord ?? w.punctuatedWord}
                  </button>
                ))}
              </div>
            ) : (
              <p className="rounded-lg border border-border-editorial bg-canvas p-4 text-sm text-ink">
                {transcript.editedText ?? transcript.verbatimText}
              </p>
            )}
          </CardContent>
        </Card>
      ) : null}

      {/* 9-Dimension Rubric & Evidence Breakdown */}
      {evaluation ? (
        <div className="space-y-6">
          <Card>
            <CardHeader>
              <CardTitle className="text-xl">
                9-Dimension Evaluation Breakdown
              </CardTitle>
            </CardHeader>
            <CardContent className="grid gap-3 sm:grid-cols-3">
              {Object.entries(evaluation.rubricScores).map(([key, score]) => (
                <div
                  key={key}
                  className="rounded-lg border border-border-editorial bg-canvas p-3"
                >
                  <p className="text-xs text-ink-muted">
                    {RUBRIC_LABELS[key] ?? key}
                  </p>
                  <p className="mt-1 font-mono text-xl font-semibold text-ink">
                    {Math.round(score)}
                    <span className="text-xs text-ink-muted">/100</span>
                  </p>
                </div>
              ))}
            </CardContent>
          </Card>

          <div className="grid gap-6 md:grid-cols-2">
            <Card>
              <CardHeader>
                <CardTitle className="flex items-center gap-2 text-lg text-success">
                  <CheckCircle2 className="h-5 w-5" />
                  Correctly Explained Concepts (
                  {evaluation.correctlyExplained.length})
                </CardTitle>
              </CardHeader>
              <CardContent className="space-y-3 text-sm">
                {evaluation.correctlyExplained.map((item, i) => (
                  <div
                    key={i}
                    className="rounded-lg border border-emerald-200 bg-emerald-50/50 p-3"
                  >
                    <p className="font-semibold text-ink">{item.concept}</p>
                    <p className="mt-1 text-xs italic text-ink-muted">
                      &ldquo;{item.transcriptExcerpt}&rdquo;
                    </p>
                    <div className="mt-2 flex flex-wrap gap-1.5">
                      {item.sourceRefs.map((r, idx) => (
                        <Link
                          key={idx}
                          href={`/workspaces/${workspaceId}/documents/${r.documentId}?page=${r.pageNumber}`}
                          className="rounded bg-accent-soft px-1.5 py-0.5 font-mono text-[11px] text-accent hover:underline"
                        >
                          p.{r.pageNumber}
                        </Link>
                      ))}
                    </div>
                  </div>
                ))}
              </CardContent>
            </Card>

            <Card>
              <CardHeader>
                <CardTitle className="flex items-center gap-2 text-lg text-warning">
                  <AlertTriangle className="h-5 w-5" />
                  Missing Concepts ({evaluation.missingConcepts.length})
                </CardTitle>
              </CardHeader>
              <CardContent className="space-y-3 text-sm">
                {evaluation.missingConcepts.map((item, i) => (
                  <div
                    key={i}
                    className="rounded-lg border border-amber-200 bg-amber-50/50 p-3"
                  >
                    <div className="flex items-center justify-between gap-2">
                      <p className="font-semibold text-ink">{item.concept}</p>
                      <Badge tone="warning">{item.importance}</Badge>
                    </div>
                    <div className="mt-2 flex flex-wrap gap-1.5">
                      {item.sourceRefs.map((r, idx) => (
                        <Link
                          key={idx}
                          href={`/workspaces/${workspaceId}/documents/${r.documentId}?page=${r.pageNumber}`}
                          className="rounded bg-accent-soft px-1.5 py-0.5 font-mono text-[11px] text-accent hover:underline"
                        >
                          Review p.{r.pageNumber}
                        </Link>
                      ))}
                    </div>
                  </div>
                ))}
              </CardContent>
            </Card>
          </div>

          {evaluation.incorrectExplanations.length > 0 ? (
            <Card>
              <CardHeader>
                <CardTitle className="flex items-center gap-2 text-lg text-danger">
                  <XCircle className="h-5 w-5" />
                  Incorrect Explanations &amp; Corrections
                </CardTitle>
              </CardHeader>
              <CardContent className="space-y-3 text-sm">
                {evaluation.incorrectExplanations.map((item, i) => (
                  <div
                    key={i}
                    className="rounded-lg border border-red-200 bg-red-50/50 p-3"
                  >
                    <p className="font-semibold text-danger">{item.claim}</p>
                    <p className="mt-1 text-xs italic text-ink-muted">
                      Said: &ldquo;{item.transcriptExcerpt}&rdquo;
                    </p>
                    <p className="mt-2 text-xs text-ink">
                      <strong>Correction:</strong> {item.correction}
                    </p>
                  </div>
                ))}
              </CardContent>
            </Card>
          ) : null}

          <Card>
            <CardHeader>
              <CardTitle className="text-lg">
                Suggested Second Recall Session
              </CardTitle>
            </CardHeader>
            <CardContent className="flex flex-col justify-between gap-4 sm:flex-row sm:items-center">
              <div className="space-y-1 text-sm">
                <p className="text-ink">{evaluation.followUpPlan.summary}</p>
                <p className="font-mono text-xs text-ink-muted">
                  Recommended:{" "}
                  {Math.round(
                    evaluation.followUpPlan.suggestedReadingDurationSec / 60
                  )}
                  m focused reading ·{" "}
                  {Math.round(
                    evaluation.followUpPlan.suggestedRecallDurationSec / 60
                  )}
                  m recall
                </p>
              </div>
              <Button
                type="button"
                disabled={secondRecallMutation.isPending}
                onClick={() => secondRecallMutation.mutate()}
              >
                <RotateCcw className="h-4 w-4" />
                Launch 2nd Recall
              </Button>
            </CardContent>
          </Card>
        </div>
      ) : null}
    </div>
  );
}
