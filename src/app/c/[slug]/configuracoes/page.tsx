import { saveCompany } from "./actions";
import { Card, Field, Notice, buttonClass, inputClass } from "@/components/ui";
import { getClientBySlug } from "@/lib/data";
import { SEGMENTS } from "@/lib/profiles";

const ZONES = [
  ["America/Sao_Paulo", "Brasília (SP, RJ, MG, Sul, GO, DF...)"], ["America/Bahia", "Bahia"], ["America/Fortaleza", "Nordeste (CE, RN, PB, PI, MA)"],
  ["America/Recife", "Pernambuco e Alagoas/Sergipe"], ["America/Belem", "Pará e Amapá"], ["America/Manaus", "Amazonas e Roraima"],
  ["America/Cuiaba", "Mato Grosso e MS"], ["America/Rio_Branco", "Acre"], ["America/Noronha", "Fernando de Noronha"],
];

export default async function CompanySettings({ params, searchParams }: PageProps<"/c/[slug]/configuracoes">) {
  const { slug } = await params;
  const { aviso } = await searchParams;
  const client = await getClientBySlug(slug);
  return (
    <div className="flex flex-col gap-5">
      <Notice message={aviso} />
      <Card title="Dados da empresa" note="aparecem no painel, no resumo diário e nas mensagens">
        <form action={saveCompany} className="grid grid-cols-1 gap-3 sm:grid-cols-2">
          <input type="hidden" name="slug" value={slug} />
          <Field label="Nome da empresa"><input name="name" defaultValue={client.name} required maxLength={80} className={inputClass} /></Field>
          <Field label="Segmento">
            <select name="segment" defaultValue={client.segment} className={inputClass}>{SEGMENTS.map((s) => <option key={s.key} value={s.key}>{s.label}</option>)}</select>
          </Field>
          <Field label="Cidade (ex.: São Paulo, SP), usada na previsão do tempo"><input name="city" defaultValue={client.city ?? ""} maxLength={80} placeholder="Cidade, UF" className={inputClass} /></Field>
          <Field label="Fuso horário">
            <select name="timezone" defaultValue={client.timezone} className={inputClass}>{ZONES.map(([k, l]) => <option key={k} value={k}>{l}</option>)}</select>
          </Field>
          <div className="sm:col-span-2"><button className={buttonClass}>Salvar</button></div>
        </form>
      </Card>
    </div>
  );
}
