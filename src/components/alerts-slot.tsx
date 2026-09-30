import { AlertsBell } from "@/components/alerts-bell";
import { getAlerts } from "@/lib/alerts";

export async function AlertsSlot({ clientId, slug, perms }: { clientId: string; slug: string; perms: string[] }) {
  return <AlertsBell alerts={await getAlerts(clientId, slug, perms)} />;
}
