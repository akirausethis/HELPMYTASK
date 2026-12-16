import { redirect } from "next/navigation";
import { getOptionalSession } from "@/lib/api-handler";
import { AppShell } from "@/components/layout/app-shell";
import { SettingsView } from "@/features/settings/settings-view";

export default async function SettingsPage() {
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
      <SettingsView />
    </AppShell>
  );
}
