import { notFound, redirect } from "next/navigation";
import { getOptionalSession, requireWorkspaceAccess } from "@/lib/api-handler";
import { AppShell } from "@/components/layout/app-shell";
import { DocumentViewer } from "@/features/documents/document-viewer";

export default async function DocumentViewerPage({
  params,
  searchParams,
}: {
  params: Promise<{ workspaceId: string; docId: string }>;
  searchParams: Promise<{ page?: string }>;
}) {
  const session = await getOptionalSession();
  if (!session) redirect("/sign-in");

  const { workspaceId, docId } = await params;
  const { page } = await searchParams;

  try {
    await requireWorkspaceAccess(workspaceId, session.user.id, "viewer");
  } catch {
    notFound();
  }

  const parsedPage = page ? Math.max(1, Number(page) || 1) : 1;

  return (
    <AppShell user={{ name: session.user.name, email: session.user.email }}>
      <DocumentViewer
        workspaceId={workspaceId}
        documentId={docId}
        initialPage={parsedPage}
      />
    </AppShell>
  );
}
