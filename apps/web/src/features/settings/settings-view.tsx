"use client";

import { useRouter } from "next/navigation";
import { useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useForm } from "react-hook-form";
import { zodResolver } from "@hookform/resolvers/zod";
import { z } from "zod";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from "@/components/ui/card";
import { Input, Label } from "@/components/ui/input";
import { Modal } from "@/components/ui/modal";

const settingsFormSchema = z.object({
  name: z.string().trim().min(2).max(80),
  preferredLanguage: z.enum(["en", "id"]),
  retentionDaysAudio: z.string(),
});

type SettingsFormValues = z.infer<typeof settingsFormSchema>;

interface SettingsResponse {
  profile: {
    id: string;
    name: string;
    email: string;
    preferredLanguage: "en" | "id";
    retentionDaysAudio: number | null;
  } | null;
  subscription: {
    planTier: string;
    status: string;
    monthlyTokenLimit: number;
    monthlyAudioMinutesLimit: number;
    monthlyVideoSecondsLimit: number;
  } | null;
  usage: Array<{ category: string; totalUnits: number }>;
}

export function SettingsView() {
  const router = useRouter();
  const queryClient = useQueryClient();
  const [statusMessage, setStatusMessage] = useState<string | null>(null);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);
  const [deleteModalOpen, setDeleteModalOpen] = useState(false);

  const { data, isLoading } = useQuery<SettingsResponse>({
    queryKey: ["settings"],
    queryFn: async () => {
      const res = await fetch("/api/settings");
      if (!res.ok) {
        throw new Error("Failed to load settings");
      }
      return res.json();
    },
  });

  const { register, handleSubmit } = useForm<SettingsFormValues>({
    resolver: zodResolver(settingsFormSchema),
    values: data?.profile
      ? {
          name: data.profile.name,
          preferredLanguage: data.profile.preferredLanguage,
          retentionDaysAudio:
            data.profile.retentionDaysAudio !== null
              ? String(data.profile.retentionDaysAudio)
              : "30",
        }
      : {
          name: "",
          preferredLanguage: "en",
          retentionDaysAudio: "30",
        },
  });

  const saveMutation = useMutation({
    mutationFn: async (values: SettingsFormValues) => {
      const retention =
        values.retentionDaysAudio === "never"
          ? null
          : Number(values.retentionDaysAudio);

      const res = await fetch("/api/settings", {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          name: values.name,
          preferredLanguage: values.preferredLanguage,
          retentionDaysAudio: retention,
        }),
      });
      const body = await res.json().catch(() => null);
      if (!res.ok) {
        throw new Error(body?.error?.message || "Unable to save settings");
      }
      return body;
    },
    onSuccess: () => {
      setErrorMessage(null);
      setStatusMessage("Preferences updated.");
      queryClient.invalidateQueries({ queryKey: ["settings"] });
    },
    onError: (err: Error) => {
      setStatusMessage(null);
      setErrorMessage(err.message);
    },
  });

  const deleteAccountMutation = useMutation({
    mutationFn: async () => {
      const res = await fetch("/api/settings", { method: "DELETE" });
      if (!res.ok) {
        const body = await res.json().catch(() => null);
        throw new Error(body?.error?.message || "Failed deleting account");
      }
    },
    onSuccess: () => {
      router.push("/");
      router.refresh();
    },
    onError: (err: Error) => {
      setDeleteModalOpen(false);
      setErrorMessage(err.message);
    },
  });

  if (isLoading) {
    return <Card className="h-64 animate-pulse bg-subtle/40" />;
  }

  return (
    <div className="space-y-8">
      <div className="border-b border-border-editorial pb-6">
        <p className="font-mono text-xs uppercase tracking-wider text-ink-muted">
          Account &amp; Quotas
        </p>
        <h1 className="mt-1 font-serif text-3xl font-semibold tracking-tight text-ink">
          Settings &amp; Usage
        </h1>
        <p className="mt-1 text-sm text-ink-muted">
          Manage your language defaults, Active Recall audio retention policy,
          and metered usage limits.
        </p>
      </div>

      <div className="grid gap-6 lg:grid-cols-3">
        <Card className="lg:col-span-2">
          <CardHeader>
            <CardTitle>Profile &amp; Privacy</CardTitle>
            <CardDescription>
              Uploaded PDFs and voice recordings stay inside private,
              user-isolated storage and follow your audio retention policy.
            </CardDescription>
          </CardHeader>
          <CardContent>
            <form
              onSubmit={handleSubmit((values) => saveMutation.mutate(values))}
              className="space-y-4"
            >
              {statusMessage ? (
                <div className="rounded-lg border border-emerald-200 bg-emerald-50 px-3.5 py-2.5 text-sm text-success">
                  {statusMessage}
                </div>
              ) : null}
              {errorMessage ? (
                <div
                  role="alert"
                  className="rounded-lg border border-red-200 bg-red-50 px-3.5 py-2.5 text-sm text-danger"
                >
                  {errorMessage}
                </div>
              ) : null}

              <div>
                <Label htmlFor="settings-name">Full name</Label>
                <Input
                  id="settings-name"
                  className="mt-1.5"
                  {...register("name")}
                />
              </div>

              <div>
                <Label htmlFor="settings-email">Email address</Label>
                <Input
                  id="settings-email"
                  value={data?.profile?.email ?? ""}
                  disabled
                  className="mt-1.5"
                />
              </div>

              <div className="grid gap-4 sm:grid-cols-2">
                <div>
                  <Label htmlFor="settings-lang">Default language</Label>
                  <select
                    id="settings-lang"
                    className="mt-1.5 flex h-10 w-full rounded-lg border border-border-editorial bg-surface px-3 text-sm text-ink"
                    {...register("preferredLanguage")}
                  >
                    <option value="en">English (EN)</option>
                    <option value="id">Bahasa Indonesia (ID)</option>
                  </select>
                </div>

                <div>
                  <Label htmlFor="settings-retention">
                    Active Recall audio retention
                  </Label>
                  <select
                    id="settings-retention"
                    className="mt-1.5 flex h-10 w-full rounded-lg border border-border-editorial bg-surface px-3 text-sm text-ink"
                    {...register("retentionDaysAudio")}
                  >
                    <option value="7">7 days</option>
                    <option value="30">30 days</option>
                    <option value="90">90 days</option>
                    <option value="365">365 days</option>
                    <option value="never">Keep until manually deleted</option>
                  </select>
                </div>
              </div>

              <div className="pt-2">
                <Button type="submit" disabled={saveMutation.isPending}>
                  {saveMutation.isPending ? "Saving..." : "Save preferences"}
                </Button>
              </div>
            </form>
          </CardContent>
        </Card>

        <Card>
          <CardHeader>
            <div className="flex items-center justify-between">
              <CardTitle>Plan &amp; Limits</CardTitle>
              <Badge tone="accent">
                {(data?.subscription?.planTier || "free").toUpperCase()}
              </Badge>
            </div>
            <CardDescription>
              Real metered usage recorded for your account.
            </CardDescription>
          </CardHeader>
          <CardContent className="space-y-4 text-sm">
            <div className="space-y-2 rounded-lg border border-border-editorial bg-subtle/40 p-3.5 font-mono text-xs">
              <div className="flex justify-between">
                <span className="text-ink-muted">Monthly tokens</span>
                <span className="text-ink">
                  {(
                    data?.subscription?.monthlyTokenLimit ?? 500000
                  ).toLocaleString()}
                </span>
              </div>
              <div className="flex justify-between">
                <span className="text-ink-muted">Audio minutes</span>
                <span className="text-ink">
                  {data?.subscription?.monthlyAudioMinutesLimit ?? 30} min
                </span>
              </div>
              <div className="flex justify-between">
                <span className="text-ink-muted">Video seconds</span>
                <span className="text-ink">
                  {data?.subscription?.monthlyVideoSecondsLimit ?? 60} sec
                </span>
              </div>
            </div>

            <div>
              <p className="text-xs font-medium uppercase tracking-wider text-ink-muted">
                Recorded Usage
              </p>
              {data?.usage && data.usage.length > 0 ? (
                <ul className="mt-2 space-y-1.5 font-mono text-xs">
                  {data.usage.map((item) => (
                    <li
                      key={item.category}
                      className="flex justify-between border-b border-border-editorial/60 py-1"
                    >
                      <span className="text-ink-muted">{item.category}</span>
                      <span className="text-ink">
                        {item.totalUnits.toLocaleString()}
                      </span>
                    </li>
                  ))}
                </ul>
              ) : (
                <p className="mt-2 text-xs text-ink-muted">
                  No metered AI or media usage recorded yet.
                </p>
              )}
            </div>
          </CardContent>
        </Card>
      </div>

      <Card className="border-red-200 bg-red-50/30">
        <CardHeader>
          <CardTitle className="text-lg text-danger">Danger Zone</CardTitle>
          <CardDescription>
            Permanently delete your account, all owned workspaces, uploaded PDFs,
            recordings, and generated assets.
          </CardDescription>
        </CardHeader>
        <CardContent>
          <Button
            type="button"
            variant="danger"
            size="sm"
            onClick={() => setDeleteModalOpen(true)}
          >
            Delete Account &amp; Data
          </Button>
        </CardContent>
      </Card>

      <Modal
        open={deleteModalOpen}
        onClose={() => setDeleteModalOpen(false)}
        title="Delete Account Permanently"
        description="This immediately removes your stored files and cascades deletion across all owned workspaces and study records."
      >
        <div className="flex justify-end gap-2 pt-2">
          <Button
            type="button"
            variant="secondary"
            onClick={() => setDeleteModalOpen(false)}
          >
            Cancel
          </Button>
          <Button
            type="button"
            variant="danger"
            disabled={deleteAccountMutation.isPending}
            onClick={() => deleteAccountMutation.mutate()}
          >
            {deleteAccountMutation.isPending
              ? "Deleting..."
              : "Confirm permanent deletion"}
          </Button>
        </div>
      </Modal>
    </div>
  );
}
