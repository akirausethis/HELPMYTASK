"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useCallback, useEffect, useRef, useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import {
  AlertTriangle,
  ArrowLeft,
  BookOpen,
  Lock,
  Mic,
  Pause,
  Play,
  ShieldCheck,
  Square,
  Unlock,
} from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";

interface ReadingDocSection {
  documentId: string;
  title: string;
  pages: Array<{
    pageNumber: number;
    normalizedText: string;
    extractionMethod: string;
    warningsJson: string[] | null;
  }>;
}

interface SessionDetailResponse {
  studySession: {
    id: string;
    workspaceId: string;
    title: string;
    language: "en" | "id";
    readingDurationSec: number;
    recallDurationSec: number;
    hideMaterialDuringRecall: boolean;
    status: string;
    readingStartedAt: string | null;
    readingEndsAt: string | null;
  };
  recallSession: {
    id: string;
    attemptNumber: number;
    consentConfirmedAt: string | null;
    status: string;
  } | null;
  materialHidden: boolean;
  readingMaterials: ReadingDocSection[];
}

function formatClock(totalSeconds: number): string {
  const safe = Math.max(0, Math.floor(totalSeconds));
  const mins = Math.floor(safe / 60);
  const secs = safe % 60;
  return `${String(mins).padStart(2, "0")}:${String(secs).padStart(2, "0")}`;
}

export function RecallSessionView({
  workspaceId,
  sessionId,
}: {
  workspaceId: string;
  sessionId: string;
}) {
  const router = useRouter();
  const queryClient = useQueryClient();

  const [mobileTab, setMobileTab] = useState<"material" | "controls">(
    "material"
  );
  const [activeDocIdx, setActiveDocIdx] = useState(0);
  const [activePageIdx, setActivePageIdx] = useState(0);
  const [timerLocked, setTimerLocked] = useState(true);
  const [readingRemainingSec, setReadingRemainingSec] = useState<number | null>(
    null
  );

  // Recording state
  const [recordingState, setRecordingState] = useState<
    "idle" | "recording" | "paused" | "uploading"
  >("idle");
  const [recordedSec, setRecordedSec] = useState(0);
  const [micLevel, setMicLevel] = useState(0);
  const [recorderError, setRecorderError] = useState<string | null>(null);

  const mediaRecorderRef = useRef<MediaRecorder | null>(null);
  const mediaStreamRef = useRef<MediaStream | null>(null);
  const audioChunksRef = useRef<Blob[]>([]);
  const rafRef = useRef<number | null>(null);
  const recordedSecRef = useRef(0);

  const { data, isLoading, isError, error } = useQuery<SessionDetailResponse>({
    queryKey: ["active-recall-session", sessionId],
    queryFn: async () => {
      const res = await fetch(`/api/active-recall?sessionId=${sessionId}`);
      if (!res.ok) {
        const body = await res.json().catch(() => null);
        throw new Error(body?.error?.message || "Failed loading session");
      }
      return res.json();
    },
  });

  const actionMutation = useMutation({
    mutationFn: async (payload: Record<string, unknown>) => {
      const res = await fetch("/api/active-recall", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(payload),
      });
      const body = await res.json().catch(() => null);
      if (!res.ok) {
        throw new Error(body?.error?.message || "Action failed");
      }
      return body;
    },
    onSuccess: () => {
      queryClient.invalidateQueries({
        queryKey: ["active-recall-session", sessionId],
      });
    },
  });

  const transitionToRecall = useCallback(() => {
    actionMutation.mutate({
      action: "enter-recall",
      studySessionId: sessionId,
    });
  }, [actionMutation, sessionId]);

  // Warn before accidental close/reload during active reading or recording
  useEffect(() => {
    const status = data?.studySession.status;
    const isActive =
      status === "reading" ||
      recordingState === "recording" ||
      recordingState === "paused";
    if (!isActive) return;

    const handler = (e: BeforeUnloadEvent) => {
      e.preventDefault();
      e.returnValue = "";
    };
    window.addEventListener("beforeunload", handler);
    return () => window.removeEventListener("beforeunload", handler);
  }, [data?.studySession.status, recordingState]);

  // Persistent reading countdown synced to server readingEndsAt
  useEffect(() => {
    const study = data?.studySession;
    if (!study || study.status !== "reading" || !study.readingEndsAt) {
      return;
    }

    const endMs = new Date(study.readingEndsAt).getTime();
    let transitioned = false;

    const tick = () => {
      const remaining = Math.max(0, Math.ceil((endMs - Date.now()) / 1000));
      setReadingRemainingSec(remaining);
      if (remaining === 0 && !transitioned) {
        transitioned = true;
        transitionToRecall();
      }
    };

    tick();
    const timer = window.setInterval(tick, 1000);
    return () => window.clearInterval(timer);
  }, [data?.studySession, transitionToRecall]);

  // Recording elapsed timer
  useEffect(() => {
    if (recordingState !== "recording") return;
    const timer = window.setInterval(() => {
      setRecordedSec((prev) => {
        const next = prev + 1;
        recordedSecRef.current = next;
        return next;
      });
    }, 1000);
    return () => window.clearInterval(timer);
  }, [recordingState]);

  const stopStreamCleanup = () => {
    if (rafRef.current) cancelAnimationFrame(rafRef.current);
    mediaStreamRef.current?.getTracks().forEach((t) => t.stop());
    mediaStreamRef.current = null;
  };

  useEffect(() => () => stopStreamCleanup(), []);

  const startConsentedRecording = async () => {
    if (!data?.recallSession) return;
    setRecorderError(null);

    try {
      await actionMutation.mutateAsync({
        action: "confirm-consent",
        recallSessionId: data.recallSession.id,
      });

      const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
      mediaStreamRef.current = stream;

      // Audio level meter
      const AudioCtx = window.AudioContext;
      const audioCtx = new AudioCtx();
      const source = audioCtx.createMediaStreamSource(stream);
      const analyser = audioCtx.createAnalyser();
      analyser.fftSize = 256;
      source.connect(analyser);
      const buffer = new Uint8Array(analyser.frequencyBinCount);

      const updateLevel = () => {
        analyser.getByteFrequencyData(buffer);
        const avg = buffer.reduce((a, b) => a + b, 0) / buffer.length;
        setMicLevel(Math.min(100, Math.round((avg / 128) * 100)));
        rafRef.current = requestAnimationFrame(updateLevel);
      };
      updateLevel();

      const preferredMime = MediaRecorder.isTypeSupported(
        "audio/webm;codecs=opus"
      )
        ? "audio/webm;codecs=opus"
        : "audio/mp4";

      const recorder = new MediaRecorder(stream, { mimeType: preferredMime });
      audioChunksRef.current = [];
      recordedSecRef.current = 0;
      setRecordedSec(0);

      recorder.ondataavailable = (evt) => {
        if (evt.data.size > 0) {
          audioChunksRef.current.push(evt.data);
        }
      };

      recorder.onstop = async () => {
        stopStreamCleanup();
        void audioCtx.close();

        const blob = new Blob(audioChunksRef.current, { type: preferredMime });
        if (blob.size === 0) {
          setRecordingState("idle");
          setRecorderError("Captured audio was empty. Please record again.");
          return;
        }

        setRecordingState("uploading");
        try {
          const initRes = await actionMutation.mutateAsync({
            action: "init-recording-upload",
            recallSessionId: data.recallSession!.id,
            mimeType: preferredMime,
            fileSizeBytes: blob.size,
          });

          const putRes = await fetch(initRes.presignedUrl as string, {
            method: "PUT",
            headers: { "Content-Type": preferredMime },
            body: blob,
          });

          if (!putRes.ok) {
            throw new Error(`R2 audio upload failed (${putRes.status})`);
          }

          await actionMutation.mutateAsync({
            action: "complete-recording",
            recallSessionId: data.recallSession!.id,
            recordingId: initRes.recordingId as string,
            durationSec: Math.max(1, recordedSecRef.current),
          });

          router.push(
            `/workspaces/${workspaceId}/active-recall/${sessionId}/report`
          );
        } catch (err) {
          setRecordingState("idle");
          setRecorderError(
            err instanceof Error ? err.message : "Failed uploading audio"
          );
        }
      };

      mediaRecorderRef.current = recorder;
      recorder.start(1000);
      setRecordingState("recording");
    } catch (err) {
      stopStreamCleanup();
      setRecorderError(
        err instanceof Error
          ? err.message
          : "Microphone permission was denied or unavailable."
      );
    }
  };

  if (isLoading) {
    return <Card className="h-96 animate-pulse bg-subtle/40" />;
  }

  if (isError || !data) {
    return (
      <Card className="border-red-200 bg-red-50">
        <CardContent className="p-6 text-sm text-danger">
          {(error as Error)?.message || "Active recall session unavailable."}
        </CardContent>
      </Card>
    );
  }

  const { studySession, recallSession, materialHidden, readingMaterials } = data;
  const activeDoc = readingMaterials[activeDocIdx] ?? readingMaterials[0];
  const activePage = activeDoc?.pages[activePageIdx] ?? activeDoc?.pages[0];

  const showTwoMinWarning =
    readingRemainingSec !== null &&
    readingRemainingSec <= 120 &&
    readingRemainingSec > 30;
  const showThirtySecWarning =
    readingRemainingSec !== null &&
    readingRemainingSec <= 30 &&
    readingRemainingSec > 0;

  return (
    <div className="space-y-5">
      <div className="flex flex-col justify-between gap-3 border-b border-border-editorial pb-4 sm:flex-row sm:items-center">
        <div>
          <Link
            href={`/workspaces/${workspaceId}/active-recall`}
            className="inline-flex items-center gap-1.5 text-sm text-ink-muted hover:text-ink"
          >
            <ArrowLeft className="h-4 w-4" />
            All recall sessions
          </Link>
          <h1 className="mt-2 font-serif text-2xl font-semibold text-ink">
            {studySession.title}
          </h1>
        </div>

        <div className="flex items-center gap-2">
          <Badge tone="accent">{studySession.status}</Badge>
          {["transcribing", "evaluating", "completed"].includes(
            studySession.status
          ) ? (
            <Link
              href={`/workspaces/${workspaceId}/active-recall/${sessionId}/report`}
              className="inline-flex h-8 items-center rounded-lg bg-accent px-3 text-xs font-medium text-white hover:bg-accent-hover"
            >
              View Evaluation Report
            </Link>
          ) : null}
        </div>
      </div>

      {/* Responsive Mobile Tab Switcher */}
      <div className="flex rounded-lg border border-border-editorial bg-subtle p-1 lg:hidden">
        <button
          type="button"
          onClick={() => setMobileTab("material")}
          className={`flex-1 rounded-md py-1.5 text-xs font-medium ${
            mobileTab === "material"
              ? "bg-surface text-ink shadow-xs"
              : "text-ink-muted"
          }`}
        >
          Reading Material
        </button>
        <button
          type="button"
          onClick={() => setMobileTab("controls")}
          className={`flex-1 rounded-md py-1.5 text-xs font-medium ${
            mobileTab === "controls"
              ? "bg-surface text-ink shadow-xs"
              : "text-ink-muted"
          }`}
        >
          Timer &amp; Recall
        </button>
      </div>

      {/* Split-Screen Layout */}
      <div className="grid gap-6 lg:grid-cols-12">
        {/* Left: Reading Panel */}
        <div
          className={`lg:col-span-7 ${
            mobileTab === "material" ? "block" : "hidden lg:block"
          }`}
        >
          {materialHidden ? (
            <Card className="border-dashed bg-subtle/40">
              <CardContent className="flex flex-col items-center justify-center py-20 text-center">
                <Lock className="h-8 w-8 text-accent" />
                <h2 className="mt-4 font-serif text-2xl font-semibold text-ink">
                  Source Material Locked for Recall
                </h2>
                <p className="mt-2 max-w-md text-sm text-ink-muted">
                  Your reading material is hidden during verbal recall so you
                  can test genuine retrieval. Explain everything you remember in
                  your own words.
                </p>
              </CardContent>
            </Card>
          ) : (
            <Card>
              <CardHeader className="border-b border-border-editorial py-3">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="flex items-center gap-2">
                    <BookOpen className="h-4 w-4 text-accent" />
                    <select
                      aria-label="Select document"
                      value={activeDocIdx}
                      onChange={(e) => {
                        setActiveDocIdx(Number(e.target.value));
                        setActivePageIdx(0);
                      }}
                      className="h-8 rounded-lg border border-border-editorial bg-surface px-2 text-xs font-medium text-ink"
                    >
                      {readingMaterials.map((doc, idx) => (
                        <option key={doc.documentId} value={idx}>
                          {doc.title}
                        </option>
                      ))}
                    </select>
                  </div>

                  {activeDoc ? (
                    <div className="flex items-center gap-1.5 font-mono text-xs">
                      <Button
                        type="button"
                        variant="secondary"
                        size="sm"
                        disabled={activePageIdx <= 0}
                        onClick={() =>
                          setActivePageIdx((p) => Math.max(0, p - 1))
                        }
                      >
                        Prev
                      </Button>
                      <span>
                        p.{activePage?.pageNumber ?? 1} (
                        {activePageIdx + 1}/{activeDoc.pages.length})
                      </span>
                      <Button
                        type="button"
                        variant="secondary"
                        size="sm"
                        disabled={activePageIdx >= activeDoc.pages.length - 1}
                        onClick={() =>
                          setActivePageIdx((p) =>
                            Math.min(activeDoc.pages.length - 1, p + 1)
                          )
                        }
                      >
                        Next
                      </Button>
                    </div>
                  ) : null}
                </div>
              </CardHeader>
              <CardContent className="p-5">
                <pre className="max-h-[620px] overflow-auto whitespace-pre-wrap font-sans text-sm leading-relaxed text-ink">
                  {activePage?.normalizedText ||
                    "No extracted text found on the selected pages."}
                </pre>
              </CardContent>
            </Card>
          )}
        </div>

        {/* Right: Countdown & Consented Recording Panel */}
        <div
          className={`space-y-4 lg:col-span-5 ${
            mobileTab === "controls" ? "block" : "hidden lg:block"
          }`}
        >
          {studySession.status === "planned" ? (
            <Card>
              <CardHeader>
                <CardTitle>Ready to Begin Reading</CardTitle>
              </CardHeader>
              <CardContent className="space-y-4 text-sm text-ink-muted">
                <p>
                  You have{" "}
                  <strong className="font-mono text-ink">
                    {formatClock(studySession.readingDurationSec)}
                  </strong>{" "}
                  to study the selected pages, followed by{" "}
                  <strong className="font-mono text-ink">
                    {formatClock(studySession.recallDurationSec)}
                  </strong>{" "}
                  for verbal recall.
                </p>
                <Button
                  type="button"
                  className="w-full"
                  disabled={actionMutation.isPending}
                  onClick={() =>
                    actionMutation.mutate({
                      action: "start-reading",
                      studySessionId: studySession.id,
                    })
                  }
                >
                  <Play className="h-4 w-4" />
                  Start Reading Timer
                </Button>
              </CardContent>
            </Card>
          ) : null}

          {studySession.status === "reading" ? (
            <Card>
              <CardHeader>
                <div className="flex items-center justify-between">
                  <CardTitle className="text-lg">Reading Countdown</CardTitle>
                  <button
                    type="button"
                    onClick={() => setTimerLocked((l) => !l)}
                    className="inline-flex items-center gap-1 rounded border border-border-editorial px-2 py-1 font-mono text-xs text-ink-muted hover:text-ink"
                  >
                    {timerLocked ? (
                      <>
                        <Lock className="h-3 w-3" /> Locked
                      </>
                    ) : (
                      <>
                        <Unlock className="h-3 w-3" /> Unlocked
                      </>
                    )}
                  </button>
                </div>
              </CardHeader>
              <CardContent className="space-y-4">
                <div
                  aria-live="polite"
                  className="rounded-xl border border-border-editorial bg-canvas py-6 text-center font-mono text-5xl font-semibold tracking-tight text-ink tabular-nums"
                >
                  {formatClock(
                    readingRemainingSec ?? studySession.readingDurationSec
                  )}
                </div>

                {showTwoMinWarning ? (
                  <div className="flex items-center gap-2 rounded-lg border border-amber-200 bg-amber-50 p-3 text-xs text-warning">
                    <AlertTriangle className="h-4 w-4 shrink-0" />
                    Under 2 minutes remaining. Consolidate key concepts before
                    recall begins.
                  </div>
                ) : null}

                {showThirtySecWarning ? (
                  <div className="flex items-center gap-2 rounded-lg border border-red-200 bg-red-50 p-3 text-xs text-danger">
                    <AlertTriangle className="h-4 w-4 shrink-0" />
                    30 seconds remaining! Preparing transition to recall mode.
                  </div>
                ) : null}

                <Button
                  type="button"
                  variant="secondary"
                  className="w-full"
                  disabled={timerLocked || actionMutation.isPending}
                  onClick={transitionToRecall}
                >
                  {timerLocked
                    ? "Unlock controls to end reading early"
                    : "End reading early & start recall"}
                </Button>
              </CardContent>
            </Card>
          ) : null}

          {["recall_ready", "recording"].includes(studySession.status) &&
          recallSession ? (
            <Card>
              <CardHeader>
                <CardTitle className="text-lg">
                  Verbal Recall (Attempt #{recallSession.attemptNumber})
                </CardTitle>
              </CardHeader>
              <CardContent className="space-y-4">
                {recorderError ? (
                  <div
                    role="alert"
                    className="rounded-lg border border-red-200 bg-red-50 p-3 text-xs text-danger"
                  >
                    {recorderError}
                  </div>
                ) : null}

                {recordingState === "idle" ? (
                  <div className="space-y-4">
                    <div className="rounded-lg border border-border-editorial bg-subtle/50 p-4 text-xs leading-relaxed text-ink-muted">
                      <p className="flex items-center gap-1.5 font-semibold text-ink">
                        <ShieldCheck className="h-4 w-4 text-accent" />
                        Microphone &amp; Audio Privacy Disclosure
                      </p>
                      <p className="mt-1.5">
                        Recording starts only when you click below and grant
                        browser microphone access. Audio is stored privately in
                        Cloudflare R2 per your retention settings and processed
                        by speech-to-text and AI evaluation against your source
                        PDFs.
                      </p>
                    </div>

                    <Button
                      type="button"
                      className="w-full"
                      disabled={actionMutation.isPending}
                      onClick={startConsentedRecording}
                    >
                      <Mic className="h-4 w-4" />
                      Grant Microphone &amp; Start Recording
                    </Button>
                  </div>
                ) : recordingState === "uploading" ? (
                  <div className="py-8 text-center text-sm text-ink-muted">
                    Uploading recording securely to private storage and
                    queuing verbatim transcription...
                  </div>
                ) : (
                  <div className="space-y-4">
                    <div className="rounded-xl border border-border-editorial bg-canvas py-5 text-center">
                      <Badge
                        tone={
                          recordingState === "recording" ? "danger" : "warning"
                        }
                      >
                        {recordingState === "recording"
                          ? "Recording live"
                          : "Paused"}
                      </Badge>
                      <p className="mt-2 font-mono text-4xl font-semibold tabular-nums text-ink">
                        {formatClock(recordedSec)}
                      </p>
                      <p className="mt-1 font-mono text-xs text-ink-muted">
                        Target: {formatClock(studySession.recallDurationSec)}
                      </p>
                      <div className="mx-auto mt-3 h-2 w-48 overflow-hidden rounded-full bg-subtle">
                        <div
                          className="h-full bg-accent transition-all"
                          style={{ width: `${micLevel}%` }}
                        />
                      </div>
                    </div>

                    <div className="grid grid-cols-2 gap-2">
                      {recordingState === "recording" ? (
                        <Button
                          type="button"
                          variant="secondary"
                          onClick={() => {
                            mediaRecorderRef.current?.pause();
                            setRecordingState("paused");
                          }}
                        >
                          <Pause className="h-4 w-4" />
                          Pause
                        </Button>
                      ) : (
                        <Button
                          type="button"
                          variant="secondary"
                          onClick={() => {
                            mediaRecorderRef.current?.resume();
                            setRecordingState("recording");
                          }}
                        >
                          <Play className="h-4 w-4" />
                          Resume
                        </Button>
                      )}

                      <Button
                        type="button"
                        variant="danger"
                        onClick={() => mediaRecorderRef.current?.stop()}
                      >
                        <Square className="h-4 w-4" />
                        Finish &amp; Evaluate
                      </Button>
                    </div>
                  </div>
                )}
              </CardContent>
            </Card>
          ) : null}
        </div>
      </div>
    </div>
  );
}
