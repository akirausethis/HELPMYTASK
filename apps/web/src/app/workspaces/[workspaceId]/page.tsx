import { notFound, redirect } from "next/navigation";
import { and, documents, eq, getDb, isNull, sql } from "@helpmytask/db";
import { getOptionalSession, requireWorkspaceAccess } from "@/lib/api-handler";
import { AppShell } from "@/components/layout/app-shell";
import { WorkspaceOverview } from "@/features/workspaces/workspace-overview";

export default async function WorkspacePage({
  params,
}: {
  params: Promise<{ workspaceId: string }>;
}) {
  const session = await getOptionalSession();
  if (!session) {
    redirect("/sign-in");
  }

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

  const db = getDb();
  const docCountRows = await db
    .select({ count: sql<number>`count(*)::int` })
    .from(documents)
    .where(
      and(
        eq(documents.workspaceId, access.workspace.id),
        isNull(documents.deletedAt)
      )
    );

  return (
    <AppShell
      user={{
        name: session.user.name,
        email: session.user.email,
      }}
    >
      <WorkspaceOverview
        initialWorkspace={{
          id: access.workspace.id,
          ownerId: access.workspace.ownerId,
          title: access.workspace.title,
          description: access.workspace.description,
          defaultLanguage: access.workspace.defaultLanguage,
          role: access.role,
          documentCount: docCountRows[0]?.count ?? 0,
          archivedAt: access.workspace.archivedAt
            ? access.workspace.archivedAt.toISOString()
            : null,
          createdAt: access.workspace.createdAt.toISOString(),
          updatedAt: access.workspace.updatedAt.toISOString(),
        }}
      />
    </AppShell>
  );
}
