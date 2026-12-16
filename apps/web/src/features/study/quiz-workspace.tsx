"use client";

import Link from "next/link";
import { useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { ArrowLeft, CheckCircle2, RotateCcw, XCircle } from "lucide-react";
import { formatRelativeDate } from "@/lib/utils";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { GenerationFailureNotice } from "@/components/ui/generation-failure-notice";
import { Textarea } from "@/components/ui/input";

interface QuizQuestionItem {
  id: string;
  questionType: "mcq" | "true_false" | "short_answer" | "essay" | "scenario";
  prompt: string;
  options: string[] | null;
  difficulty: string;
  topic: string;
  learningObjective: string;
  sourceDocumentId: string | null;
  sourcePage: number | null;
}

interface GradedQuestionResult {
  questionId: string;
  userAnswer: string;
  isCorrect: boolean;
  score: number;
  feedback: string;
  correctAnswer: string;
  explanation: string;
  sourceDocumentId: string | null;
  sourcePage: number | null;
}

interface QuizResponse {
  quiz: {
    id: string;
    workspaceId: string;
    generatedContentId?: string | null;
    title: string;
    language: string;
    status: string;
    questionCount: number;
    timeLimitSec: number | null;
  };
  questions: QuizQuestionItem[];
  attempts: Array<{
    id: string;
    scorePct: number | null;
    completedAt: string | null;
  }>;
}

export function QuizWorkspace({
  workspaceId,
  quizId,
}: {
  workspaceId: string;
  quizId: string;
}) {
  const queryClient = useQueryClient();
  const [answers, setAnswers] = useState<Record<string, string>>({});
  const [gradedResult, setGradedResult] = useState<{
    attempt: { id: string; scorePct: number };
    results: GradedQuestionResult[];
  } | null>(null);

  const { data, isLoading, isError, error } = useQuery<QuizResponse>({
    queryKey: ["quiz", quizId],
    queryFn: async () => {
      const res = await fetch(`/api/quizzes?quizId=${quizId}`);
      if (!res.ok) {
        const body = await res.json().catch(() => null);
        throw new Error(body?.error?.message || "Failed loading quiz");
      }
      return res.json();
    },
    refetchInterval: (query) =>
      query.state.data?.quiz.status === "generating" ? 2500 : false,
  });

  const submitMutation = useMutation({
    mutationFn: async () => {
      if (!data) return null;
      const res = await fetch("/api/quizzes", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          quizId,
          answers: data.questions.map((q) => ({
            questionId: q.id,
            userAnswer: answers[q.id] ?? "",
          })),
        }),
      });
      const body = await res.json().catch(() => null);
      if (!res.ok) {
        throw new Error(body?.error?.message || "Failed grading quiz");
      }
      return body;
    },
    onSuccess: (res) => {
      if (res) {
        setGradedResult(res);
        queryClient.invalidateQueries({ queryKey: ["quiz", quizId] });
      }
    },
  });

  if (isLoading) {
    return <Card className="h-80 animate-pulse bg-subtle/40" />;
  }

  if (isError || !data) {
    return (
      <Card className="border-red-200 bg-red-50">
        <CardContent className="p-6 text-sm text-danger">
          {(error as Error)?.message || "Unable to load quiz."}
        </CardContent>
      </Card>
    );
  }

  const { quiz, questions, attempts } = data;
  const resultMap = new Map(
    (gradedResult?.results ?? []).map((r) => [r.questionId, r])
  );

  return (
    <div className="space-y-8">
      <div className="flex flex-col justify-between gap-4 border-b border-border-editorial pb-5 sm:flex-row sm:items-start">
        <div>
          <Link
            href={`/workspaces/${workspaceId}`}
            className="inline-flex items-center gap-1.5 text-sm text-ink-muted hover:text-ink"
          >
            <ArrowLeft className="h-4 w-4" />
            Back to workspace
          </Link>
          <div className="mt-3 flex flex-wrap items-center gap-2">
            <Badge tone={quiz.status === "ready" ? "success" : "accent"}>
              {quiz.status}
            </Badge>
            <Badge tone="neutral">{quiz.questionCount} questions</Badge>
            {quiz.timeLimitSec ? (
              <Badge tone="warning">
                {Math.round(quiz.timeLimitSec / 60)} min limit
              </Badge>
            ) : null}
          </div>
          <h1 className="mt-2 font-serif text-3xl font-semibold text-ink">
            {quiz.title}
          </h1>
        </div>

        {gradedResult ? (
          <div className="flex items-center gap-3">
            <div className="rounded-xl border border-border-editorial bg-surface px-4 py-2 text-right">
              <p className="font-mono text-xs text-ink-muted">Score</p>
              <p className="font-serif text-2xl font-semibold text-accent">
                {gradedResult.attempt.scorePct}%
              </p>
            </div>
            <Button
              type="button"
              variant="secondary"
              onClick={() => {
                setGradedResult(null);
                setAnswers({});
              }}
            >
              <RotateCcw className="h-4 w-4" />
              Retake quiz
            </Button>
          </div>
        ) : null}
      </div>

      <GenerationFailureNotice
        workspaceId={workspaceId}
        generatedContentId={quiz.generatedContentId}
        status={quiz.status}
        title="Quiz generation failed"
      />

      {quiz.status === "generating" ? (
        <Card>
          <CardContent className="py-16 text-center text-sm text-ink-muted">
            Generating source-grounded quiz questions in the background...
          </CardContent>
        </Card>
      ) : (
        <div className="space-y-5">
          {questions.map((q, idx) => {
            const result = resultMap.get(q.id);
            const selected = answers[q.id] ?? "";

            return (
              <Card key={q.id}>
                <CardHeader className="pb-3">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <span className="font-mono text-xs text-ink-muted">
                      Question {idx + 1} · {q.questionType} · {q.difficulty}
                    </span>
                    {q.sourceDocumentId && q.sourcePage ? (
                      <Link
                        href={`/workspaces/${workspaceId}/documents/${q.sourceDocumentId}?page=${q.sourcePage}`}
                        className="rounded bg-accent-soft px-2 py-0.5 font-mono text-xs text-accent hover:underline"
                      >
                        Source p.{q.sourcePage}
                      </Link>
                    ) : null}
                  </div>
                  <CardTitle className="mt-2 text-lg leading-snug">
                    {q.prompt}
                  </CardTitle>
                </CardHeader>

                <CardContent className="space-y-4">
                  {q.options && q.options.length > 0 ? (
                    <div className="space-y-2">
                      {q.options.map((opt) => (
                        <label
                          key={opt}
                          className={`flex cursor-pointer items-center gap-3 rounded-lg border p-3 text-sm transition-colors ${
                            selected === opt
                              ? "border-accent bg-accent-soft/30"
                              : "border-border-editorial hover:bg-subtle/40"
                          }`}
                        >
                          <input
                            type="radio"
                            name={`q-${q.id}`}
                            disabled={Boolean(gradedResult)}
                            checked={selected === opt}
                            onChange={() =>
                              setAnswers((prev) => ({ ...prev, [q.id]: opt }))
                            }
                            className="h-4 w-4 accent-accent"
                          />
                          <span>{opt}</span>
                        </label>
                      ))}
                    </div>
                  ) : (
                    <Textarea
                      disabled={Boolean(gradedResult)}
                      value={selected}
                      onChange={(e) =>
                        setAnswers((prev) => ({
                          ...prev,
                          [q.id]: e.target.value,
                        }))
                      }
                      placeholder="Write your answer based on the course material..."
                    />
                  )}

                  {result ? (
                    <div
                      className={`rounded-lg border p-4 text-sm ${
                        result.isCorrect
                          ? "border-emerald-200 bg-emerald-50"
                          : "border-red-200 bg-red-50"
                      }`}
                    >
                      <div className="flex items-center gap-2 font-semibold">
                        {result.isCorrect ? (
                          <>
                            <CheckCircle2 className="h-4 w-4 text-success" />
                            <span className="text-success">
                              Correct ({Math.round(result.score * 100)}%)
                            </span>
                          </>
                        ) : (
                          <>
                            <XCircle className="h-4 w-4 text-danger" />
                            <span className="text-danger">
                              Needs review ({Math.round(result.score * 100)}%)
                            </span>
                          </>
                        )}
                      </div>
                      <p className="mt-1.5 text-ink">{result.feedback}</p>
                      <p className="mt-2 text-xs text-ink-muted">
                        <strong>Model Answer:</strong> {result.correctAnswer}
                      </p>
                      <p className="mt-1 text-xs text-ink-muted">
                        <strong>Explanation:</strong> {result.explanation}
                      </p>
                    </div>
                  ) : null}
                </CardContent>
              </Card>
            );
          })}

          {!gradedResult && questions.length > 0 ? (
            <div className="flex justify-end">
              <Button
                type="button"
                size="lg"
                disabled={submitMutation.isPending}
                onClick={() => submitMutation.mutate()}
              >
                {submitMutation.isPending ? "Grading..." : "Submit quiz"}
              </Button>
            </div>
          ) : null}
        </div>
      )}

      {attempts.length > 0 ? (
        <Card>
          <CardHeader>
            <CardTitle className="text-lg">Previous Attempts</CardTitle>
          </CardHeader>
          <CardContent>
            <ul className="space-y-2 text-sm">
              {attempts.map((a) => (
                <li
                  key={a.id}
                  className="flex justify-between border-b border-border-editorial/60 py-1.5 font-mono text-xs"
                >
                  <span>
                    {a.completedAt ? formatRelativeDate(a.completedAt) : "In progress"}
                  </span>
                  <span className="font-semibold text-accent">
                    {a.scorePct !== null ? `${a.scorePct}%` : "—"}
                  </span>
                </li>
              ))}
            </ul>
          </CardContent>
        </Card>
      ) : null}
    </div>
  );
}
