import { addBankModalities, removeModality, saveModality } from "../actions";
import { BankPicker } from "@/components/modalidades-client";
import { Card, Field, Notice, Pill, buttonClass, ghostButtonClass, inputClass } from "@/components/ui";
import { getClientBySlug } from "@/lib/data";
import { MODALITY_BANK } from "@/lib/modalities";
import { type CompanyModality, loadModalities } from "@/lib/modalities-data";

const firstLine = (t: string) => (t.length > 90 ? `${t.slice(0, 87)}…` : t);

// Modalidades: o que a empresa oferece e o texto que a Naya usa para descrever cada uma. Começa das sugestões, mas todo campo é editável e a empresa cria as suas.
export default async function Modalities({ params, searchParams }: PageProps<"/c/[slug]/configuracoes/modalidades">) {
  const { slug } = await params;
  const { aviso } = await searchParams;
  const client = await getClientBySlug(slug);
  const { available, rows } = await loadModalities(client.id);
  const hidden = <input type="hidden" name="slug" value={slug} />;
  const have = new Set(rows.map((r) => r.bank_key).filter(Boolean));
  const names = new Set(rows.map((r) => r.name.trim().toLowerCase()));
  const items = MODALITY_BANK.filter((m) => !have.has(m.key) && !names.has(m.name.trim().toLowerCase())).map((m) => ({ key: m.key, name: m.name, aliases: m.aliases, hint: firstLine(m.what_is), care: !!m.care }));

  const fields = (m?: CompanyModality) => (
    <>
      <Field label="Nome" className="sm:col-span-2"><input name="name" required minLength={2} maxLength={80} defaultValue={m?.name} className={inputClass} /></Field>
      <Field label="O que é" className="sm:col-span-2"><textarea name="what_is" rows={2} maxLength={600} defaultValue={m?.what_is ?? ""} className={inputClass} /></Field>
      <Field label="Para que serve" className="sm:col-span-2"><textarea name="purpose" rows={2} maxLength={600} defaultValue={m?.purpose ?? ""} className={inputClass} /></Field>
      <Field label="Benefícios (sem prometer resultado)" className="sm:col-span-2"><textarea name="benefits" rows={2} maxLength={600} defaultValue={m?.benefits ?? ""} className={inputClass} /></Field>
      <Field label="Cuidado que a Naya segue (opcional)" className="sm:col-span-2"><textarea name="care_note" rows={2} maxLength={600} defaultValue={m?.care_note ?? ""} placeholder="Ex.: recomenda-se liberação de profissional de saúde; a Naya encaminha para a equipe." className={inputClass} /></Field>
      <Field label="Público ou nível (opcional)"><input name="audience" maxLength={200} defaultValue={m?.audience ?? ""} placeholder="Ex.: todos os níveis, a partir de 12 anos" className={inputClass} /></Field>
      {m && <Field label="Situação"><select name="active" defaultValue={m.active ? "on" : "off"} className={inputClass}><option value="on">Ativa (a Naya usa)</option><option value="off">Pausada (a Naya não usa)</option></select></Field>}
    </>
  );

  if (!available) {
    return <div className="flex flex-col gap-5"><Notice message={aviso} /><Card title="Modalidades"><p className="text-sm text-muted">As modalidades ainda não estão disponíveis neste ambiente. Elas aparecem aqui assim que forem liberadas.</p></Card></div>;
  }
  return (
    <div className="flex flex-col gap-5">
      <Notice message={aviso} />
      <Card title="Suas modalidades" note="a Naya usa estes textos para explicar cada aula ou atividade">
        {rows.length === 0 && <p className="text-sm text-muted">Você ainda não tem modalidades. Escolha entre as sugestões abaixo ou crie uma própria.</p>}
        <ul className="flex flex-col gap-2">
          {rows.map((m) => (
            <li key={m.id} className="rounded-lg border border-line">
              <details>
                <summary className="flex cursor-pointer flex-wrap items-center gap-2 px-3 py-2 text-sm">
                  <strong className="font-medium">{m.name}</strong>
                  {!m.active && <Pill tone="muted">Pausada</Pill>}
                  {m.care_note && <Pill tone="warn">Com cuidado</Pill>}
                  {!m.bank_key && <Pill tone="muted">Própria</Pill>}
                  <span className="text-xs text-muted">Editar</span>
                </summary>
                <div className="flex flex-col gap-3 border-t border-line p-3">
                  <form action={saveModality} className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                    {hidden}<input type="hidden" name="id" value={m.id} />
                    {fields(m)}
                    <div className="sm:col-span-2"><button className={buttonClass}>Salvar</button></div>
                  </form>
                  <form action={removeModality} className="border-t border-line pt-3">
                    {hidden}<input type="hidden" name="id" value={m.id} />
                    <button className={ghostButtonClass}>Remover esta modalidade</button>
                    <span className="ml-2 text-xs text-muted">Remove só da sua lista; dá para adicionar de novo pelas sugestões.</span>
                  </form>
                </div>
              </details>
            </li>
          ))}
        </ul>
      </Card>

      <Card title="Adicionar das sugestões" note="o texto é copiado para a sua empresa e você edita como quiser">
        {items.length === 0 ? <p className="text-sm text-muted">Você já adicionou todas as sugestões.</p> : (
          <>
            <BankPicker items={items} formId="form-banco" />
            <form id="form-banco" action={addBankModalities}>{hidden}<button className={buttonClass}>Adicionar as marcadas</button></form>
          </>
        )}
      </Card>

      <Card title="Criar uma modalidade própria" note="para o que não está nas sugestões">
        <form action={saveModality} className="grid grid-cols-1 gap-3 sm:grid-cols-2">
          {hidden}
          {fields()}
          <div className="sm:col-span-2"><button className={buttonClass}>Criar modalidade</button></div>
        </form>
      </Card>
    </div>
  );
}
