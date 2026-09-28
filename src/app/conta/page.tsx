import Link from "next/link";
import { redirect } from "next/navigation";
import { saveProfile } from "./actions";
import { AvatarEditor } from "@/components/avatar-editor";
import { createClient } from "@/lib/supabase/server";

// Minha conta: nome, foto e senha de quem está logado.
export default async function AccountPage({ searchParams }: PageProps<"/conta">) {
  const { aviso } = await searchParams;
  const supabase = await createClient();
  const { data } = await supabase.auth.getUser();
  if (!data.user) redirect("/login");
  const u = data.user;
  const { data: member } = await supabase.from("members").select("name").eq("user_id", u.id).not("name", "is", null).limit(1).maybeSingle();
  const name = (u.user_metadata?.full_name as string | undefined) ?? member?.name ?? "";
  const initials = String(name || u.email || "?").split(/\s+/).slice(0, 2).map((w: string) => w[0]).join("").toUpperCase();
  return (
    <main className="grid min-h-screen place-items-center px-4 py-10">
      <div className="flex w-full max-w-md flex-col gap-6">
        <Link href="/painel" className="text-sm text-muted hover:text-ink">← Voltar ao painel</Link>
        <div className="flex flex-col gap-5 rounded-xl border border-line bg-surface p-6">
          <h1 className="font-display text-xl font-semibold">Minha conta</h1>
          {typeof aviso === "string" && <p className="rounded-lg bg-ok-soft px-3 py-2 text-sm text-ok">{aviso}</p>}
          <form action={saveProfile} className="flex flex-col gap-4">
            <AvatarEditor userId={u.id} initial={(u.user_metadata?.avatar_url as string | undefined) ?? null} initials={initials} />
            <label className="flex flex-col gap-1 text-sm text-muted">Seu nome (aparece nos registros: quem agendou, respondeu, editou…)
              <input name="nome" defaultValue={name} maxLength={80} className="rounded-lg border border-line bg-ground px-3 py-2.5 text-base text-ink" />
            </label>
            <label className="flex flex-col gap-1 text-sm text-muted">Assinatura nas respostas aos clientes (vazio = seu nome)
              <input name="assinatura" defaultValue={(u.user_metadata?.signature as string | undefined) ?? ""} maxLength={60} placeholder={name || "Ex.: Juliana, recepção"} className="rounded-lg border border-line bg-ground px-3 py-2.5 text-base text-ink" />
            </label>
            <label className="flex items-center gap-2 text-sm"><input type="checkbox" name="assinar" defaultChecked={u.user_metadata?.sign_messages !== false} /> Assinar minhas respostas (o cliente vê quem respondeu)</label>
            <label className="flex flex-col gap-1 text-sm">
              <span className="font-medium">🔔 Som de alerta de mensagem nova (neste navegador)</span>
              <select name="som" defaultValue={(u.user_metadata?.alert_sound as string | undefined) ?? "equipe"} className="rounded-lg border border-line bg-ground px-3 py-2.5 text-base text-ink">
                <option value="equipe">Só quando precisar da equipe (conversas comigo ou sem ninguém)</option>
                <option value="todas">Todas as mensagens novas de clientes</option>
                <option value="desligado">Desligado</option>
              </select>
              <span className="text-xs text-muted">Só toca para quem tem acesso às Conversas. O navegador só libera o som depois do primeiro clique na página.</span>
            </label>
            <label className="flex flex-col gap-1 text-sm text-muted">E-mail de acesso
              <input value={u.email ?? ""} disabled className="rounded-lg border border-line bg-ground px-3 py-2.5 text-base text-muted" />
            </label>
            <button className="rounded-lg bg-accent px-4 py-2.5 font-medium text-white hover:bg-accent-ink">Salvar</button>
          </form>
          <Link href="/conta/senha" className="rounded-lg border border-line px-4 py-2.5 text-center text-sm hover:bg-ground">🔑 Alterar senha</Link>
        </div>
      </div>
    </main>
  );
}
