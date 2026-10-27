import "server-only";
import { decrypt } from "@/lib/secrets";
import type { createAdminClient } from "@/lib/supabase/admin";
import type { Endpoint, EventRow, Store } from "@/lib/integration-receive";

type Db = ReturnType<typeof createAdminClient>;

// O `Store` do servidor: lê e grava com a conexão do servidor (service_role). Quem confere a assinatura e as regras é receiveEvent; a RLS não deixa ninguém mais gravar avisos.
export function supabaseStore(db: Db): Store {
  return {
    async endpoint(id) {
      const { data } = await db.from("integration_endpoints").select("id, client_id, status, per_minute, link_domains").eq("id", id).maybeSingle();
      return (data as Endpoint | null) ?? null;
    },
    async signingKey(e) {
      const { data } = await db.from("secrets").select("value_enc").eq("client_id", e.client_id).eq("owner_kind", "integration").eq("owner_id", e.id).eq("name", "signing_key").maybeSingle();
      try { return decrypt((data as { value_enc: string } | null)?.value_enc) ?? null; } catch { return null; } // ilegível = ausente
    },
    async recentCount(endpointId, sinceIso, upTo) {
      const { data } = await db.from("integration_events").select("id").eq("endpoint_id", endpointId).gte("received_at", sinceIso).limit(upTo + 1);
      return (data ?? []).length;
    },
    async findContact(clientId, by) {
      if (by.phone) {
        const { data } = await db.from("contacts").select("id, opted_out_at").eq("client_id", clientId).eq("phone", by.phone).maybeSingle();
        if (data) return data as { id: string; opted_out_at: string | null };
      }
      if (by.email) {
        const { data } = await db.from("contacts").select("id, opted_out_at").eq("client_id", clientId).ilike("email", by.email).maybeSingle();
        if (data) return data as { id: string; opted_out_at: string | null };
      }
      return null;
    },
    async insertEvent(row: EventRow) {
      const { data, error } = await db.from("integration_events").insert(row).select("id").single();
      if (error) return error.code === "23505" ? { ok: false as const, duplicate: true as const } : { ok: false as const, error: error.code ?? "erro" };
      return { ok: true as const, id: (data as { id: string }).id };
    },
    async touch(endpointId, iso) { await db.from("integration_endpoints").update({ last_event_at: iso }).eq("id", endpointId); },
    async applyToList(eventId) {
      const { error } = await db.rpc("cobranca_aplicar_aviso", { p_event: eventId });
      // Função ainda não existe neste ambiente (migration da parte 2a não aplicada): nada a fazer. PGRST202 é como o PostgREST diz isso; 42883, o Postgres.
      if (error && error.code !== "PGRST202" && error.code !== "42883") throw new Error(error.message);
    },
  };
}
