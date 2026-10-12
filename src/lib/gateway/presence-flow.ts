import type { PresenceResult } from "@/lib/gateway/presence-setting";

// Estado da opção "Mostrar digitando/gravando antes de responder", sem React nem rede (testável). O valor só muda depois que o servidor confirma o que gravou:
// durante o salvamento o controle fica travado (um pedido de cada vez) e, se falhar, a tela mostra o erro e fica no valor que o banco tem.
export type PresenceView = { enabled: boolean; saving: boolean; error: string | null };

const GENERIC = "Não foi possível salvar. Tente de novo.";

export function createPresenceFlow(i: {
  channelId: string; enabled: boolean;
  save: (form: FormData) => Promise<PresenceResult>;
  onChange: (v: PresenceView) => void;
  onDone: () => void; // reconcilia com o banco (router.refresh), em sucesso ou falha
}) {
  let view: PresenceView = { enabled: i.enabled, saving: false, error: null };
  const set = (patch: Partial<PresenceView>) => { view = { ...view, ...patch }; i.onChange(view); };
  return {
    view: () => view,
    // A página recarregou com o valor do banco: ele manda (não mexe no salvamento em andamento).
    sync(enabled: boolean) { if (!view.saving && view.enabled !== enabled) set({ enabled }); },
    async toggle() {
      if (view.saving) return; // clique duplo: um pedido só
      set({ saving: true, error: null });
      try {
        const form = new FormData();
        form.set("channel_id", i.channelId);
        form.set("enabled", String(!view.enabled));
        const r = await i.save(form);
        if (r.ok) set({ enabled: r.enabled, saving: false });
        else set({ error: r.error, saving: false, ...(r.enabled === undefined ? {} : { enabled: r.enabled }) });
      } catch {
        set({ error: GENERIC, saving: false });
      }
      i.onDone();
    },
  };
}
