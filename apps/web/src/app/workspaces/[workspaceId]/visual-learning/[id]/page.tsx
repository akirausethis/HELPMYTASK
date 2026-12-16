import { notFound, redirect } from "next/navigation";
import { getOptionalSession, requireWorkspaceAccess } from "@/lib/api-handler";
import { AppShell } from "@/components/layout/app-shell";
import { VisualWorkspaceView } from "@/features/visual-learning/visual-workspace-view";

export default async function VisualLearningDetailPage({
  params,
}: {
  params: Promise<{ workspaceId: string; id: string }>;
}) {
  const session = await getOptionalSession();
  if (!session) redirect("/sign-in");

  const { workspaceId, id } = await params;

  try {
    await requireWorkspaceAccess(workspaceId, session.user.id, "viewer");
  } catch {
    notFound();
  }

  return (
    <AppShell user={{ name: session.user.name, email: session.user.email }}>
      <VisualWorkspaceView workspaceId={workspaceId} storyboardId={id} />
    </AppShell>
  );
}
