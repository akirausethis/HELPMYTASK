import { notFound, redirect } from "next/navigation";
import { getOptionalSession, requireWorkspaceAccess } from "@/lib/api-handler";
import { AppShell } from "@/components/layout/app-shell";
import { AssignmentWriterView } from "@/features/assignments/assignment-writer-view";

export default async function AssignmentPage({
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
      <AssignmentWriterView workspaceId={workspaceId} assignmentId={id} />
    </AppShell>
  );
}
