"use client";

import Link from "next/link";
import { useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useForm } from "react-hook-form";
import { zodResolver } from "@hookform/resolvers/zod";
import { z } from "zod";
import {
  Archive,
  ArrowUpRight,
  BookOpen,
  FileText,
  FolderPlus,
  Layers,
  Search,
} from "lucide-react";
import type { WorkspaceDto } from "@helpmytask/core";
import { useWorkspaceUiStore } from "@/stores/workspace-ui";
import { formatRelativeDate } from "@/lib/utils";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from "@/components/ui/card";
import { EmptyState } from "@/components/ui/empty-state";
import { Input, Label, Textarea } from "@/components/ui/input";
import { Modal } from "@/components/ui/modal";

const workspaceFormSchema = z.object({
  title: z
    .string()
    .trim()
    .min(2, "Title must be at least 2 characters")
    .max(100, "Title must be at most 100 characters"),
  description: z
    .string()
    .trim()
    .max(500, "Description must be at most 500 characters"),
  defaultLanguage: z.enum(["en", "id"]),
});

type WorkspaceFormValues = z.infer<typeof workspaceFormSchema>;

interface WorkspacesApiResponse {
  items: WorkspaceDto[];
  pagination: {
    page: number;
    pageSize: number;
    total: number;
    totalPages: number;
  };
}

export function DashboardView() {
  const queryClient = useQueryClient();
  const {
    isCreateModalOpen,
    setCreateModalOpen,
    searchQuery,
    setSearchQuery,
    includeArchived,
    setIncludeArchived,
  } = useWorkspaceUiStore();

  const [page, setPage] = useState(1);
  const [createError, setCreateError] = useState<string | null>(null);

  const { data, isLoading, isError, error } = useQuery<WorkspacesApiResponse>({
    queryKey: ["workspaces", { page, searchQuery, includeArchived }],
    queryFn: async () => {
      const params = new URLSearchParams({
        page: String(page),
        pageSize: "12",
        includeArchived: String(includeArchived),
      });
      if (searchQuery.trim()) {
        params.set("search", searchQuery.trim());
      }
      const res = await fetch(`/api/workspaces?${params.toString()}`);
      if (!res.ok) {
        const body = await res.json().catch(() => null);
        throw new Error(body?.error?.message || "Failed to load workspaces");
      }
      return res.json();
    },
  });

  const {
    register,
    handleSubmit,
    reset,
    formState: { errors },
  } = useForm<WorkspaceFormValues>({
    resolver: zodResolver(workspaceFormSchema),
    defaultValues: {
      title: "",
      description: "",
      defaultLanguage: "id",
    },
  });

  const createMutation = useMutation({
    mutationFn: async (values: WorkspaceFormValues) => {
      const res = await fetch("/api/workspaces", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(values),
      });
      const body = await res.json().catch(() => null);
      if (!res.ok) {
        throw new Error(body?.error?.message || "Failed to create workspace");
      }
      return body;
    },
    onSuccess: () => {
      setCreateError(null);
      reset();
      setCreateModalOpen(false);
      queryClient.invalidateQueries({ queryKey: ["workspaces"] });
    },
    onError: (err: Error) => {
      setCreateError(err.message);
    },
  });

  const items = data?.items ?? [];
  const pagination = data?.pagination;
  const totalWorkspaces = pagination?.total ?? items.length;
  const totalDocsOnPage = items.reduce((sum, w) => sum + w.documentCount, 0);

  return (
    <div className="space-y-8">
      {/* Editorial Study Desk Hero Card */}
      <section className="bg-editorial-dots relative overflow-hidden rounded-3xl border border-border-editorial bg-surface p-6 shadow-editorial sm:p-8">
        <div className="flex flex-col justify-between gap-6 lg:flex-row lg:items-end">
          <div className="max-w-2xl">
            <p className="font-mono text-xs font-semibold tracking-widest text-accent uppercase">
              Study Desk
            </p>
            <h1 className="heading-section mt-2 font-serif font-semibold text-ink">
              Your Learning Workspaces
            </h1>
            <p className="mt-2 text-sm leading-relaxed text-ink-muted sm:text-base">
              Organize each course, research paper, or exam into its own
              source-grounded workspace. Upload PDFs once and use all five study
              studios seamlessly.
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-3">
            <div className="flex items-center gap-4 rounded-2xl border border-border-editorial bg-canvas/90 px-4 py-2.5 text-xs">
              <div>
                <p className="font-mono text-[10px] tracking-wider text-ink-muted uppercase">
                  Workspaces
                </p>
                <p className="mt-0.5 font-serif text-lg font-semibold text-ink">
                  {totalWorkspaces}
                </p>
              </div>
              <span className="h-7 w-px bg-border-editorial" aria-hidden="true" />
              <div>
                <p className="font-mono text-[10px] tracking-wider text-ink-muted uppercase">
                  PDFs Loaded
                </p>
                <p className="mt-0.5 font-serif text-lg font-semibold text-ink">
                  {totalDocsOnPage}
                </p>
              </div>
            </div>

            <Button
              type="button"
              size="lg"
              onClick={() => {
                setCreateError(null);
                setCreateModalOpen(true);
              }}
            >
              <FolderPlus className="h-4.5 w-4.5" aria-hidden="true" />
              New workspace
            </Button>
          </div>
        </div>
      </section>

      {/* Search & Filter Toolbar */}
      <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
        <div className="relative max-w-md flex-1">
          <Search
            className="pointer-events-none absolute top-1/2 left-3.5 h-4 w-4 -translate-y-1/2 text-ink-muted"
            aria-hidden="true"
          />
          <Input
            type="search"
            value={searchQuery}
            onChange={(e) => {
              setPage(1);
              setSearchQuery(e.target.value);
            }}
            placeholder="Filter workspaces by title or course..."
            aria-label="Search workspaces"
            className="pl-10"
          />
        </div>

        <label className="inline-flex cursor-pointer items-center gap-2.5 rounded-xl border border-border-editorial bg-surface px-3.5 py-2.5 text-sm font-medium text-ink-muted transition-colors hover:bg-subtle/60 hover:text-ink">
          <input
            type="checkbox"
            checked={includeArchived}
            onChange={(e) => {
              setPage(1);
              setIncludeArchived(e.target.checked);
            }}
            className="h-4 w-4 rounded border-border-editorial accent-accent"
          />
          <Archive className="h-4 w-4" aria-hidden="true" />
          Show archived
        </label>
      </div>

      {/* Workspace Grid */}
      {isLoading ? (
        <div className="grid gap-5 sm:grid-cols-2 lg:grid-cols-3">
          {[1, 2, 3].map((slot) => (
            <Card key={slot} className="h-52 animate-pulse bg-subtle/45" />
          ))}
        </div>
      ) : isError ? (
        <Card className="border-red-200 bg-red-50/75">
          <CardContent className="p-6 text-sm font-medium text-danger">
            {(error as Error)?.message || "Unable to load workspaces."}
          </CardContent>
        </Card>
      ) : items.length === 0 ? (
        <EmptyState
          icon={<Layers className="h-5 w-5" />}
          title={
            searchQuery
              ? "No matching workspaces"
              : "Create your first study workspace"
          }
          description={
            searchQuery
              ? "Try a different search term or clear your filter."
              : "Group course slides, textbooks, and notes into a workspace to start uploading PDFs and studying."
          }
          action={
            !searchQuery ? (
              <Button
                type="button"
                size="lg"
                onClick={() => {
                  setCreateError(null);
                  setCreateModalOpen(true);
                }}
              >
                <FolderPlus className="h-4 w-4" aria-hidden="true" />
                Create workspace
              </Button>
            ) : undefined
          }
        />
      ) : (
        <>
          <div className="grid gap-5 sm:grid-cols-2 lg:grid-cols-3">
            {items.map((ws) => (
              <Link
                key={ws.id}
                href={`/workspaces/${ws.id}`}
                className="group block focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent"
              >
                <Card className="relative flex h-full flex-col justify-between overflow-hidden transition-all duration-200 group-hover:-translate-y-0.5 group-hover:border-accent/55 group-hover:shadow-editorial-lg">
                  <span
                    aria-hidden="true"
                    className={`block h-1.5 w-full ${
                      ws.archivedAt
                        ? "bg-amber-400/75"
                        : ws.defaultLanguage === "id"
                        ? "bg-terracotta/80"
                        : "bg-accent"
                    }`}
                  />
                  <CardHeader className="pt-5">
                    <div className="flex items-start justify-between gap-2">
                      <div className="flex flex-wrap items-center gap-1.5">
                        <Badge
                          tone={
                            ws.archivedAt
                              ? "warning"
                              : ws.defaultLanguage === "id"
                              ? "terracotta"
                              : "accent"
                          }
                        >
                          {ws.defaultLanguage === "id" ? "ID · Bahasa" : "EN · English"}
                        </Badge>
                        {ws.archivedAt ? (
                          <Badge tone="warning">Archived</Badge>
                        ) : null}
                      </div>
                      <span className="inline-flex h-8 w-8 items-center justify-center rounded-xl bg-subtle/80 text-ink-muted transition-colors group-hover:bg-accent-soft group-hover:text-accent">
                        <ArrowUpRight
                          className="h-4 w-4 transition-transform group-hover:translate-x-0.5 group-hover:-translate-y-0.5"
                          aria-hidden="true"
                        />
                      </span>
                    </div>
                    <CardTitle className="mt-4 line-clamp-1 text-2xl group-hover:text-accent">
                      {ws.title}
                    </CardTitle>
                    <CardDescription className="line-clamp-2 min-h-11">
                      {ws.description || "Open workspace to upload PDFs and launch study sessions."}
                    </CardDescription>
                  </CardHeader>

                  <CardContent className="flex items-center justify-between border-t border-border-editorial/75 bg-canvas/55 py-3.5 text-xs text-ink-muted">
                    <span className="inline-flex items-center gap-1.5 font-mono font-medium text-ink">
                      <FileText
                        className="h-3.5 w-3.5 text-accent"
                        aria-hidden="true"
                      />
                      {ws.documentCount}{" "}
                      {ws.documentCount === 1 ? "PDF" : "PDFs"}
                    </span>
                    <span className="inline-flex items-center gap-1">
                      <BookOpen className="h-3 w-3" aria-hidden="true" />
                      {formatRelativeDate(ws.updatedAt)}
                    </span>
                  </CardContent>
                </Card>
              </Link>
            ))}
          </div>

          {pagination && pagination.totalPages > 1 ? (
            <div className="flex items-center justify-between border-t border-border-editorial pt-5 text-sm text-ink-muted">
              <span>
                Page {pagination.page} of {pagination.totalPages} (
                {pagination.total} total)
              </span>
              <div className="flex items-center gap-2">
                <Button
                  type="button"
                  variant="secondary"
                  size="sm"
                  disabled={page <= 1}
                  onClick={() => setPage((p) => Math.max(1, p - 1))}
                >
                  Previous
                </Button>
                <Button
                  type="button"
                  variant="secondary"
                  size="sm"
                  disabled={page >= pagination.totalPages}
                  onClick={() => setPage((p) => p + 1)}
                >
                  Next
                </Button>
              </div>
            </div>
          ) : null}
        </>
      )}

      {/* Native <dialog> Create Workspace Modal */}
      <Modal
        open={isCreateModalOpen}
        onClose={() => setCreateModalOpen(false)}
        title="New Study Workspace"
        description="Create a focused container for your PDFs, flashcards, active recall practice, and assignments."
      >
        <form
          onSubmit={handleSubmit((values) => createMutation.mutate(values))}
          className="space-y-4"
          noValidate
        >
          {createError ? (
            <div
              role="alert"
              className="rounded-xl border border-red-200 bg-red-50 px-3.5 py-2.5 text-sm font-medium text-danger"
            >
              {createError}
            </div>
          ) : null}

          <div>
            <Label htmlFor="ws-title">Workspace title</Label>
            <Input
              id="ws-title"
              placeholder="e.g., Hukum Tata Negara — Semester 4"
              aria-invalid={Boolean(errors.title)}
              className="mt-1.5"
              {...register("title")}
            />
            {errors.title ? (
              <p className="mt-1.5 text-xs font-medium text-danger">
                {errors.title.message}
              </p>
            ) : null}
          </div>

          <div>
            <Label htmlFor="ws-description">Description (optional)</Label>
            <Textarea
              id="ws-description"
              placeholder="Course syllabus, textbook chapters, or exam notes..."
              aria-invalid={Boolean(errors.description)}
              className="mt-1.5"
              {...register("description")}
            />
            {errors.description ? (
              <p className="mt-1.5 text-xs font-medium text-danger">
                {errors.description.message}
              </p>
            ) : null}
          </div>

          <div>
            <Label htmlFor="ws-language">Primary study language</Label>
            <select
              id="ws-language"
              className="mt-1.5 flex min-h-11 w-full rounded-xl border border-border-editorial bg-surface px-3.5 text-sm text-ink transition-colors hover:border-ink/25 focus-visible:border-accent focus-visible:outline-2 focus-visible:outline-accent/25"
              {...register("defaultLanguage")}
            >
              <option value="id">Bahasa Indonesia (ID)</option>
              <option value="en">English (EN)</option>
            </select>
          </div>

          <div className="flex justify-end gap-2.5 pt-3">
            <Button
              type="button"
              variant="secondary"
              onClick={() => setCreateModalOpen(false)}
            >
              Cancel
            </Button>
            <Button type="submit" disabled={createMutation.isPending}>
              {createMutation.isPending ? "Creating..." : "Create workspace"}
            </Button>
          </div>
        </form>
      </Modal>
    </div>
  );
}
