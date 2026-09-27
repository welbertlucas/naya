import { saveCompany } from "./actions";
import { AddressFields } from "@/components/address-fields";
import { Card, Field, Notice, buttonClass, inputClass } from "@/components/ui";
import { formatCep, formatCnpj, formatPhone, TIMEZONES } from "@/lib/cnpj";
import { getClientBySlug } from "@/lib/data";
import { SEGMENTS } from "@/lib/profiles";

export default async function CompanySettings({ params, searchParams }: PageProps<"/c/[slug]/configuracoes">) {
  const { slug } = await params;
  const { aviso } = await searchParams;
  const client = await getClientBySlug(slug);
  return (
    <div className="flex flex-col gap-5">
      <Notice message={aviso} />
      <form action={saveCompany} className="flex flex-col gap-5">
        <input type="hidden" name="slug" value={slug} />
        <Card title="Dados da empresa" note="aparecem no painel, no resumo diário e no que a Naya responde">
          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
            <Field label="Nome da empresa"><input name="name" defaultValue={client.name} required maxLength={80} className={inputClass} /></Field>
            <Field label="Segmento">
              <select name="segment" defaultValue={client.segment} className={inputClass}>{SEGMENTS.map((s) => <option key={s.key} value={s.key}>{s.label}</option>)}</select>
            </Field>
            <Field label="CNPJ"><input name="cnpj" defaultValue={formatCnpj(client.cnpj)} inputMode="numeric" placeholder="00.000.000/0000-00" maxLength={18} className={inputClass} /></Field>
            <Field label="Data de inauguração"><input name="opened_on" type="date" defaultValue={client.opened_on ?? ""} className={inputClass} /></Field>
            <Field label="Telefone"><input name="phone" type="tel" defaultValue={formatPhone(client.phone)} placeholder="(11) 3456-7890" className={inputClass} /></Field>
            <Field label="E-mail"><input name="email" type="email" defaultValue={client.email ?? ""} placeholder="contato@suaempresa.com.br" className={inputClass} /></Field>
            <Field label="Fuso horário" className="sm:col-span-2">
              <select name="timezone" defaultValue={client.timezone} className={inputClass}>{TIMEZONES.map(([k, l]) => <option key={k} value={k}>{l}</option>)}</select>
            </Field>
          </div>
        </Card>
        <Card title="Endereço" note="digite o CEP e o resto é preenchido sozinho">
          <AddressFields initial={{
            cep: formatCep(client.cep), street: client.street ?? "", street_number: client.street_number ?? "", complement: client.complement ?? "",
            neighborhood: client.neighborhood ?? "", city: client.city ?? "",
          }} />
        </Card>
        <div><button className={buttonClass}>Salvar dados da empresa</button></div>
      </form>
    </div>
  );
}
