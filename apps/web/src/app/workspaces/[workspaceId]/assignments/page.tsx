import { notFound, redirect } from "next/navigation";
import { getOptionalSession, requireWorkspaceAccess } from "@/lib/api-handler";
import { AppShell } from "@/components/layout/app-shell";
import { AssignmentSetupView } from "@/features/assignments/assignment-setup-view";

export default async function AssignmentsHubPage({
  params,
}: {
  params: Promise<{ workspaceId: string }>;
}) {
  const session = await getOptionalSession();
  if (!session) redirect("/sign-in");

  const { workspaceId } = await params;

  let access;
  try {
    access = await requireWorkspaceAccess(
      workspaceId,
      session.user.id,
      "viewer"
    );
  } catch {
    notFound();
  }

  return (
    <AppShell user={{ name: session.user.name, email: session.user.email }}>
      <AssignmentSetupView
        workspaceId={access.workspace.id}
        workspaceTitle={access.workspace.title}
        defaultLanguage={access.workspace.defaultLanguage}
      />
    </AppShell>
  );
}
