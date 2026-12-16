"use client";

import Link from "next/link";
import { useMemo, useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import {
  ArrowDown,
  ArrowLeft,
  ArrowUp,
  Download,
  Eye,
  Loader2,
  Plus,
  RefreshCw,
  Save,
  Sparkles,
  Trash2,
} from "lucide-react";
import {
  estimateAssignmentPages,
  type PageEstimationConfig,
  type PageEstimationResult,
} from "@helpmytask/core";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { GenerationFailureNotice } from "@/components/ui/generation-failure-notice";
import { Input, Textarea } from "@/components/ui/input";

interface SectionItem {
  id: string;
  heading: string;
  paragraphs: Array<{
    id: string;
    text: string;
    sourceRefs: Array<{ documentId: string; pageNumber: number }>;
  }>;
}

interface ReferenceItem {
  id: string;
  documentId?: string | null;
  citationText: string;
  sourcePages: number[];
}

interface AssignmentDetailResponse {
  assignment: {
    id: string;
    workspaceId: string;
    generatedContentId?: string | null;
    title: string;
    language: "en" | "id";
    minPages: number;
    maxPages: number;
    paperSize: PageEstimationConfig["paperSize"];
    folioLayout: PageEstimationConfig["folioLayout"];
    isDoubleSided: boolean;
    marginsJson: PageEstimationConfig["marginsCm"];
    handwritingSize: PageEstimationConfig["handwritingSize"];
    lineSpacing: PageEstimationConfig["lineSpacing"];
    writingDensity: PageEstimationConfig["writingDensity"];
    estimationConfigJson: PageEstimationConfig;
    status: string;
  };
  draft: {
    id: string;
    version: number;
    sections: SectionItem[];
    references: ReferenceItem[];
  } | null;
  estimation: PageEstimationResult;
  revisions: Array<{
    id: string;
    revisionNumber: number;
    actionType: string;
    diffSummary: string | null;
    estimatedPages: number;
    createdAt: string;
  }>;
}

export function AssignmentWriterView({
  workspaceId,
  assignmentId,
}: {
  workspaceId: string;
  assignmentId: string;
}) {
  const queryClient = useQueryClient();
  const [editedSections, setEditedSections] = useState<SectionItem[] | null>(
    null
  );
  const [editedRefs, setEditedRefs] = useState<ReferenceItem[] | null>(null);
  const [newRefText, setNewRefText] = useState("");
  const [statusMessage, setStatusMessage] = useState<string | null>(null);

  const { data, isLoading, isError, error } =
    useQuery<AssignmentDetailResponse>({
      queryKey: ["assignment", assignmentId],
      queryFn: async () => {
        const res = await fetch(
          `/api/assignments?assignmentId=${assignmentId}`
        );
        if (!res.ok) {
          const body = await res.json().catch(() => null);
          throw new Error(body?.error?.message || "Failed loading assignment");
        }
        return res.json();
      },
      refetchInterval: (query) =>
        query.state.data?.assignment.status === "generating" ? 2500 : false,
    });

  const sections = useMemo(
    () => editedSections ?? data?.draft?.sections ?? [],
    [editedSections, data?.draft?.sections]
  );

  const references = useMemo(
    () => editedRefs ?? data?.draft?.references ?? [],
    [editedRefs, data?.draft?.references]
  );

  const liveEstimation = useMemo(() => {
    if (!data) return null;
    return estimateAssignmentPages({
      title: data.assignment.title,
      sections,
      references,
      config: data.assignment.estimationConfigJson,
      minPages: data.assignment.minPages,
      maxPages: data.assignment.maxPages,
    });
  }, [data, sections, references]);

  const saveMutation = useMutation({
    mutationFn: async () => {
      const res = await fetch("/api/assignments", {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          action: "save-draft",
          assignmentId,
          sections,
          references,
        }),
      });
      if (!res.ok) throw new Error("Failed saving assignment draft");
      return res.json();
    },
    onSuccess: () => {
      setEditedSections(null);
      setEditedRefs(null);
      setStatusMessage("Draft saved & revision recorded.");
      queryClient.invalidateQueries({ queryKey: ["assignment", assignmentId] });
    },
  });

  const sectionAiMutation = useMutation({
    mutationFn: async (params: {
      sectionId: string;
      operation: "expand" | "shorten" | "regenerate";
    }) => {
      const res = await fetch("/api/assignments", {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          action: "section-ai",
          assignmentId,
          sectionId: params.sectionId,
          operation: params.operation,
        }),
      });
      const body = await res.json().catch(() => null);
      if (!res.ok) {
        throw new Error(body?.error?.message || "Section rewrite failed");
      }
      return body;
    },
    onSuccess: () => {
      setEditedSections(null);
      setStatusMessage("Section updated from source context.");
      queryClient.invalidateQueries({ queryKey: ["assignment", assignmentId] });
    },
  });

  const exportPdfMutation = useMutation({
    mutationFn: async () => {
      const res = await fetch("/api/exports", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          kind: "assignment_pdf",
          assignmentId,
        }),
      });
      const body = await res.json().catch(() => null);
      if (!res.ok) {
        throw new Error(body?.error?.message || "PDF export failed");
      }
      return body as { downloadUrl: string };
    },
    onSuccess: (res) => {
      window.open(res.downloadUrl, "_blank", "noopener,noreferrer");
    },
  });

  if (isLoading) {
    return <Card className="h-96 animate-pulse bg-subtle/40" />;
  }

  if (isError || !data) {
    return (
      <Card className="border-red-200 bg-red-50">
        <CardContent className="p-6 text-sm text-danger">
          {(error as Error)?.message || "Assignment could not be loaded."}
        </CardContent>
      </Card>
    );
  }

  const { assignment, revisions } = data;
  const est = liveEstimation ?? data.estimation;

  const updateParagraphText = (
    secIdx: number,
    paraIdx: number,
    nextText: string
  ) => {
    const next = sections.map((sec, sI) =>
      sI !== secIdx
        ? sec
        : {
            ...sec,
            paragraphs: sec.paragraphs.map((p, pI) =>
              pI !== paraIdx ? p : { ...p, text: nextText }
            ),
          }
    );
    setEditedSections(next);
  };

  const moveSection = (index: number, delta: -1 | 1) => {
    const target = index + delta;
    if (target < 0 || target >= sections.length) return;
    const copy = [...sections];
    [copy[index], copy[target]] = [copy[target]!, copy[index]!];
    setEditedSections(copy);
  };

  return (
    <div className="space-y-6">
      <div className="flex flex-col justify-between gap-4 border-b border-border-editorial pb-5 sm:flex-row sm:items-start">
        <div>
          <Link
            href={`/workspaces/${workspaceId}/assignments`}
            className="inline-flex items-center gap-1.5 text-sm text-ink-muted hover:text-ink"
          >
            <ArrowLeft className="h-4 w-4" />
            All assignments
          </Link>
          <div className="mt-3 flex flex-wrap items-center gap-2">
            <Badge tone={assignment.status === "ready" ? "success" : "accent"}>
              {assignment.status}
            </Badge>
            <Badge tone="neutral">{assignment.paperSize}</Badge>
            <Badge tone="neutral">
              {assignment.isDoubleSided ? "Double-sided" : "Single-sided"}
            </Badge>
          </div>
          <h1 className="mt-2 font-serif text-3xl font-semibold text-ink">
            {assignment.title}
          </h1>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <Link
            href={`/workspaces/${workspaceId}/assignments/${assignment.id}/preview`}
            className="inline-flex h-9 items-center gap-1.5 rounded-lg border border-border-editorial bg-surface px-3.5 text-sm font-medium text-ink hover:bg-subtle"
          >
            <Eye className="h-4 w-4" />
            Simulated Paper Preview
          </Link>
          <Button
            type="button"
            variant="secondary"
            size="sm"
            disabled={!data.draft || exportPdfMutation.isPending}
            onClick={() => exportPdfMutation.mutate()}
          >
            <Download className="h-4 w-4" />
            {exportPdfMutation.isPending ? "Exporting..." : "Export PDF"}
          </Button>
          <Button
            type="button"
            size="sm"
            disabled={
              (!editedSections && !editedRefs) || saveMutation.isPending
            }
            onClick={() => saveMutation.mutate()}
          >
            <Save className="h-4 w-4" />
            {saveMutation.isPending ? "Saving..." : "Save edits"}
          </Button>
        </div>
      </div>

      {/* Live Handwritten Page Estimation Telemetry */}
      <Card className="bg-surface">
        <CardContent className="p-4">
          <div className="grid gap-4 sm:grid-cols-5">
            <div>
              <p className="font-mono text-xs text-ink-muted">Est. Pages</p>
              <p className="mt-0.5 font-serif text-2xl font-semibold text-accent">
                {est.estimatedPages}{" "}
                <span className="font-mono text-xs font-normal text-ink-muted">
                  / {est.minPages}–{est.maxPages}
                </span>
              </p>
            </div>
            <div>
              <p className="font-mono text-xs text-ink-muted">Word Count</p>
              <p className="mt-0.5 font-mono text-xl font-semibold text-ink">
                {est.wordCount}
              </p>
            </div>
            <div>
              <p className="font-mono text-xs text-ink-muted">Est. Words/Page</p>
              <p className="mt-0.5 font-mono text-xl font-semibold text-ink">
                ~{est.estimatedWordsPerPage}
              </p>
            </div>
            <div>
              <p className="font-mono text-xs text-ink-muted">
                Words Needed (Min)
              </p>
              <p className="mt-0.5 font-mono text-xl font-semibold text-ink">
                {est.remainingWordsNeeded}
              </p>
            </div>
            <div>
              <p className="font-mono text-xs text-ink-muted">Folio Sheets</p>
              <p className="mt-0.5 font-mono text-xl font-semibold text-ink">
                {est.physicalSheetsNeeded}
              </p>
            </div>
          </div>
          <p className="mt-3 border-t border-border-editorial/60 pt-2 text-xs text-ink-muted">
            {est.isEstimateDisclaimer}
          </p>
        </CardContent>
      </Card>

      {statusMessage ? (
        <div className="rounded-lg border border-emerald-200 bg-emerald-50 px-4 py-2.5 text-sm text-success">
          {statusMessage}
        </div>
      ) : null}

      <GenerationFailureNotice
        workspaceId={workspaceId}
        generatedContentId={assignment.generatedContentId}
        status={assignment.status}
        title="Assignment draft generation failed"
      />

      {assignment.status === "generating" ? (
        <Card>
          <CardContent className="flex items-center justify-center gap-3 py-16 text-sm text-ink-muted">
            <Loader2 className="h-5 w-5 animate-spin text-accent" />
            Drafting source-grounded assignment sections...
          </CardContent>
        </Card>
      ) : (
        <div className="space-y-5">
          {sections.map((section, secIdx) => (
            <Card key={section.id}>
              <CardHeader className="border-b border-border-editorial py-3.5">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <CardTitle className="text-xl">{section.heading}</CardTitle>
                  <div className="flex flex-wrap items-center gap-1.5">
                    <Button
                      type="button"
                      variant="ghost"
                      size="icon"
                      aria-label="Move section up"
                      disabled={secIdx === 0}
                      onClick={() => moveSection(secIdx, -1)}
                    >
                      <ArrowUp className="h-4 w-4" />
                    </Button>
                    <Button
                      type="button"
                      variant="ghost"
                      size="icon"
                      aria-label="Move section down"
                      disabled={secIdx === sections.length - 1}
                      onClick={() => moveSection(secIdx, 1)}
                    >
                      <ArrowDown className="h-4 w-4" />
                    </Button>
                    <Button
                      type="button"
                      variant="secondary"
                      size="sm"
                      disabled={sectionAiMutation.isPending}
                      onClick={() =>
                        sectionAiMutation.mutate({
                          sectionId: section.id,
                          operation: "expand",
                        })
                      }
                    >
                      <Sparkles className="h-3.5 w-3.5" />
                      Expand
                    </Button>
                    <Button
                      type="button"
                      variant="secondary"
                      size="sm"
                      disabled={sectionAiMutation.isPending}
                      onClick={() =>
                        sectionAiMutation.mutate({
                          sectionId: section.id,
                          operation: "shorten",
                        })
                      }
                    >
                      Shorten
                    </Button>
                    <Button
                      type="button"
                      variant="secondary"
                      size="sm"
                      disabled={sectionAiMutation.isPending}
                      onClick={() =>
                        sectionAiMutation.mutate({
                          sectionId: section.id,
                          operation: "regenerate",
                        })
                      }
                    >
                      <RefreshCw className="h-3.5 w-3.5" />
                      Regenerate
                    </Button>
                  </div>
                </div>
              </CardHeader>

              <CardContent className="space-y-4 p-5">
                {section.paragraphs.map((para, paraIdx) => (
                  <div key={para.id} className="space-y-1.5">
                    <Textarea
                      value={para.text}
                      onChange={(e) =>
                        updateParagraphText(secIdx, paraIdx, e.target.value)
                      }
                      className="min-h-28 leading-relaxed"
                    />
                    {para.sourceRefs.length > 0 ? (
                      <div className="flex flex-wrap gap-1.5">
                        {para.sourceRefs.map((ref, idx) => (
                          <Link
                            key={idx}
                            href={`/workspaces/${workspaceId}/documents/${ref.documentId}?page=${ref.pageNumber}`}
                            className="rounded bg-accent-soft px-1.5 py-0.5 font-mono text-[11px] text-accent hover:underline"
                          >
                            Source p.{ref.pageNumber}
                          </Link>
                        ))}
                      </div>
                    ) : null}
                  </div>
                ))}
              </CardContent>
            </Card>
          ))}

          {/* Verified References */}
          <Card>
            <CardHeader>
              <CardTitle className="text-lg">Verified References</CardTitle>
            </CardHeader>
            <CardContent className="space-y-3">
              {references.map((ref) => (
                <div
                  key={ref.id}
                  className="flex items-center justify-between gap-2 rounded-lg border border-border-editorial p-3 text-sm"
                >
                  <span>{ref.citationText}</span>
                  <Button
                    type="button"
                    variant="ghost"
                    size="icon"
                    aria-label="Remove reference"
                    onClick={() =>
                      setEditedRefs(references.filter((r) => r.id !== ref.id))
                    }
                  >
                    <Trash2 className="h-4 w-4 text-danger" />
                  </Button>
                </div>
              ))}

              <div className="flex gap-2">
                <Input
                  value={newRefText}
                  onChange={(e) => setNewRefText(e.target.value)}
                  placeholder="Add verified bibliographic reference..."
                />
                <Button
                  type="button"
                  variant="secondary"
                  disabled={!newRefText.trim()}
                  onClick={() => {
                    setEditedRefs([
                      ...references,
                      {
                        id: crypto.randomUUID(),
                        citationText: newRefText.trim(),
                        sourcePages: [],
                      },
                    ]);
                    setNewRefText("");
                  }}
                >
                  <Plus className="h-4 w-4" />
                  Add
                </Button>
              </div>
            </CardContent>
          </Card>

          {revisions.length > 0 ? (
            <Card>
              <CardHeader>
                <CardTitle className="text-lg">Revision History</CardTitle>
              </CardHeader>
              <CardContent>
                <ul className="space-y-1.5 font-mono text-xs text-ink-muted">
                  {revisions.map((r) => (
                    <li
                      key={r.id}
                      className="flex justify-between border-b border-border-editorial/60 py-1"
                    >
                      <span>
                        v{r.revisionNumber} · {r.actionType} —{" "}
                        {r.diffSummary ?? ""}
                      </span>
                      <span>{r.estimatedPages} pages</span>
                    </li>
                  ))}
                </ul>
              </CardContent>
            </Card>
          ) : null}
        </div>
      )}
    </div>
  );
}
