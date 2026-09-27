import { AlertsBell } from "@/components/alerts-bell";
import { getAlerts } from "@/lib/alerts";

export async function AlertsSlot({ clientId, slug, perms, dark }: { clientId: string; slug: string; perms: string[]; dark?: boolean }) {
  return <AlertsBell alerts={await getAlerts(clientId, slug, perms)} dark={dark} />;
}
