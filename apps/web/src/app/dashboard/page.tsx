import { redirect } from "next/navigation";
import { getOptionalSession } from "@/lib/api-handler";
import { AppShell } from "@/components/layout/app-shell";
import { DashboardView } from "@/features/workspaces/dashboard-view";

export default async function DashboardPage() {
  const session = await getOptionalSession();
  if (!session) {
    redirect("/sign-in");
  }

  return (
    <AppShell
      user={{
        name: session.user.name,
        email: session.user.email,
      }}
    >
      <DashboardView />
    </AppShell>
  );
}
