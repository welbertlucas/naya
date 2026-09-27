"use client";

import { useRouter } from "next/navigation";
import { useActionState, useState } from "react";
import { registerBrainDocument, testBrain, type TestState } from "@/app/c/[slug]/cerebro/actions";
import { buttonClass } from "@/components/ui";
import { createClient } from "@/lib/supabase/browser";

// Envio de documentos para o Cérebro: vai direto para a pasta privada e o sistema extrai o texto.
export function BrainDocUpload({ slug, clientId }: { slug: string; clientId: string }) {
  const router = useRouter();
  const [state, setState] = useState<{ busy: boolean; message?: string; bad?: boolean }>({ busy: false });

  async function upload(files: FileList | null) {
    if (!files?.length) return;
    const supabase = createClient();
    for (const file of Array.from(files)) {
      if (file.size > 10 * 1024 * 1024) { setState({ busy: false, message: `${file.name}: máximo de 10 MB.`, bad: true }); continue; }
      setState({ busy: true, message: `Lendo ${file.name}…` });
      const safe = file.name.normalize("NFD").replace(/[̀-ͯ]/g, "").replace(/[^\w.-]+/g, "-").slice(-80);
      const path = `${clientId}/${crypto.randomUUID()}-${safe}`;
      const type = file.type || (safe.endsWith(".md") ? "text/markdown" : safe.endsWith(".txt") ? "text/plain" : undefined);
      const { error } = await supabase.storage.from("cerebro").upload(path, file, { contentType: type });
      if (error) { setState({ busy: false, message: `${file.name}: tipo não aceito. Use PDF, Word (.docx) ou texto.`, bad: true }); continue; }
      const result = await registerBrainDocument({ slug, path, name: file.name, size: file.size });
      setState("error" in result
        ? { busy: false, message: `${file.name}: ${result.error}`, bad: true }
        : { busy: false, message: `${file.name}: ${result.chars!.toLocaleString("pt-BR")} caracteres aprendidos.` });
    }
    router.refresh();
  }

  return (
    <label className={`flex cursor-pointer flex-col items-center gap-2 rounded-xl border-2 border-dashed border-accent/40 bg-accent-soft/40 p-6 text-center hover:bg-accent-soft ${state.busy ? "pointer-events-none opacity-70" : ""}`}>
      <span className="text-2xl" aria-hidden>📄</span>
      <span className="font-medium text-accent">{state.busy ? "Enviando e lendo…" : "Enviar PDF, Word ou texto"}</span>
      <span className="text-xs text-muted">Tabela de preços, regulamento, apresentação, roteiro de atendimento… até 10 MB</span>
      <input type="file" multiple accept=".pdf,.docx,.txt,.md,.csv" className="sr-only" disabled={state.busy} onChange={(e) => { upload(e.target.files); e.target.value = ""; }} />
      {state.message && <span className={`text-sm ${state.bad ? "text-bad" : "text-ok"}`} role="status">{state.message}</span>}
    </label>
  );
}

// "Pergunte como se fosse um cliente": mostra como a IA responderia com o que está no Cérebro.
export function BrainTest({ slug, hasAI }: { slug: string; hasAI: boolean }) {
  const [state, action, pending] = useActionState<TestState, FormData>(testBrain, null);
  return (
    <div className="flex flex-col gap-3">
      <form action={action} className="flex flex-col gap-2 sm:flex-row">
        <input type="hidden" name="slug" value={slug} />
        <input name="question" required placeholder="Ex.: Vocês atendem sábado? Aceitam Pix?" className="min-w-0 flex-1 rounded-lg border border-line bg-ground px-3 py-2 text-sm" />
        <button disabled={pending} className={buttonClass}>{pending ? "Pensando…" : "Perguntar"}</button>
      </form>
      {state && (
        <div className="flex flex-col gap-2">
          <span className="self-end rounded-xl rounded-br-sm bg-accent-soft px-3 py-2 text-sm">{state.question}</span>
          <div className="self-start rounded-xl rounded-bl-sm border border-line bg-ground px-3 py-2 text-sm">
            <span className="mb-1 block text-xs font-semibold text-muted">{state.mode === "ia" ? "Resposta da IA (com o Cérebro)" : "Trechos que a IA usaria"}</span>
            <p className="whitespace-pre-wrap">{state.answer}</p>
            {state.sources.length > 0 && <p className="mt-2 text-xs text-muted">Baseado em: {state.sources.join(" · ")}</p>}
          </div>
        </div>
      )}
      {!hasAI && <p className="text-xs text-muted">Sem IA ligada, o teste mostra os trechos do Cérebro que a Naya usaria. Com a IA ligada em Configurações → Inteligência artificial, a resposta sai pronta.</p>}
    </div>
  );
}
