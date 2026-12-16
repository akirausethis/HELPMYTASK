import { notFound, redirect } from "next/navigation";
import { getOptionalSession, requireWorkspaceAccess } from "@/lib/api-handler";
import { AppShell } from "@/components/layout/app-shell";
import { MultiPdfUploader } from "@/features/documents/multi-pdf-uploader";

export default async function WorkspaceUploadPage({
  params,
  searchParams,
}: {
  params: Promise<{ workspaceId: string }>;
  searchParams: Promise<{ replace?: string }>;
}) {
  const session = await getOptionalSession();
  if (!session) redirect("/sign-in");

  const { workspaceId } = await params;
  const { replace } = await searchParams;

  let access;
  try {
    access = await requireWorkspaceAccess(
      workspaceId,
      session.user.id,
      "editor"
    );
  } catch {
    notFound();
  }

  return (
    <AppShell user={{ name: session.user.name, email: session.user.email }}>
      <MultiPdfUploader
        workspaceId={access.workspace.id}
        workspaceTitle={access.workspace.title}
        replaceDocumentId={replace}
      />
    </AppShell>
  );
}
