import type { ReactNode } from "react";
import { Card, buttonClass, ghostButtonClass, inputClass, Notice, PageHeader, Pill } from "@/components/ui";
import type { Step } from "@/lib/onboarding-engine";
import { DISCARD_LABEL, GRANT_STATE, ORIGIN_LABEL, PRIVACY_GUIDANCE, PRIVACY_NOTICE_LINK, PRIVACY_NOTICE_PARAGRAPHS, PRIVACY_NOTICE_TITLE, REQUIRED_LABEL, SCOPE_LABEL, STATUS_LABEL } from "@/lib/onboarding-copy";
import type { ItemView, SessionView, View } from "@/lib/onboarding-service";

// Onboarding Inteligente (F1): a tela. Componente de apresentação: recebe a visão pronta e as ações por props (a página passa as server actions), então não busca dado nenhum e
// dá para renderizá-lo em teste. Formulários comuns (sem JavaScript de cliente): cada ação devolve para esta mesma tela com um aviso. Nenhum menu leva aqui ainda.

export type FormAction = (form: FormData) => void | Promise<void>;
export type Actions = { start: FormAction; acknowledge: FormAction; answer: FormAction; generate: FormAction; decide: FormAction; apply: FormAction; grant: FormAction; revoke: FormAction };
type Props = { slug: string; clientName: string; view: View; aviso?: string; actions: Actions; now?: Date };

const hidden = (slug: string, extra: Record<string, string> = {}) => (
  <>
    <input type="hidden" name="slug" value={slug} />
    {Object.entries(extra).map(([k, v]) => <input key={k} type="hidden" name={k} value={v} />)}
  </>
);
const small = "text-xs text-muted";

export function OnboardingView({ slug, clientName, view, aviso, actions, now = new Date() }: Props) {
  return (
    <div className="flex flex-col gap-5">
      <PageHeader eyebrow={clientName} title="Onboarding inteligente" subtitle="Responda sobre a sua academia e a Naya prepara o conhecimento dela. Nada é aplicado sem a sua aprovação." />
      <Notice message={aviso} />
      {!view.available ? <Card><p className="text-sm text-muted">{view.reason}</p></Card>
        : !view.session ? <Start slug={slug} canStart={view.canStart} lastApplied={view.lastApplied} action={actions.start} />
        : <Session slug={slug} s={view.session} actions={actions} now={now} />}
    </div>
  );
}

function Start({ slug, canStart, lastApplied, action }: { slug: string; canStart: boolean; lastApplied: { at: string; by_kind: string } | null; action: FormAction }) {
  return (
    <Card title="Vamos começar?" note="leva poucos minutos e dá para continuar depois">
      {lastApplied && <Notice tone="ok">O último onboarding foi aplicado ao Cérebro em {new Date(lastApplied.at).toLocaleDateString("pt-BR")}. Você pode iniciar outro para atualizar as informações.</Notice>}
      <p className="text-sm text-muted">A Naya faz algumas perguntas sobre a academia (planos, regras, horários, jeito de falar). Você revisa tudo antes de qualquer coisa ir para o Cérebro dela.</p>
      {canStart
        ? <form action={action}>{hidden(slug)}<button className={buttonClass}>Iniciar o onboarding</button></form>
        : <p className="text-sm text-muted">Só o dono da empresa inicia o onboarding. Peça a ele para iniciar e, se quiser que alguém ajude a preencher, para autorizar essa pessoa.</p>}
    </Card>
  );
}

function Session({ slug, s, actions, now }: { slug: string; s: SessionView; actions: Actions; now: Date }) {
  const roleText = s.role.isOwner ? "Você é o dono" : s.role.canFill ? "Você está autorizado a ajudar" : "Somente leitura";
  return (
    <>
      <div className="flex flex-wrap items-center gap-2 text-sm">
        <Pill tone="brand">{STATUS_LABEL[s.status] ?? s.status}</Pill>
        <Pill tone={s.role.canFill ? "ok" : "muted"}>{roleText}</Pill>
      </div>
      {s.privacy.needsAck ? <Privacy slug={slug} s={s} action={actions.acknowledge} /> : (
        <>
          {s.role.canFill ? <Interview slug={slug} s={s} actions={actions} /> : <Card><p className="text-sm text-muted">Você pode acompanhar, mas o preenchimento é do dono ou de quem ele autorizar.</p></Card>}
          {s.proposal && <Review slug={slug} s={s} actions={actions} />}
        </>
      )}
      {s.grants && <Grants slug={slug} s={s} actions={actions} now={now} />}
    </>
  );
}

function Privacy({ slug, s, action }: { slug: string; s: SessionView; action: FormAction }) {
  return (
    <Card title={PRIVACY_NOTICE_TITLE} note="leia antes de responder">
      <div className="flex flex-col gap-2 text-sm">{PRIVACY_NOTICE_PARAGRAPHS.map((p) => <p key={p}>{p}</p>)}</div>
      <a href={PRIVACY_NOTICE_LINK.href} target="_blank" rel="noreferrer" className="text-sm text-accent hover:underline">{PRIVACY_NOTICE_LINK.label}</a>
      {s.role.canFill
        ? <form action={action}>{hidden(slug)}<button className={buttonClass}>Li o aviso e quero continuar</button></form>
        : <p className="text-sm text-muted">Quem vai preencher precisa ler este aviso antes de começar.</p>}
    </Card>
  );
}

function Interview({ slug, s, actions }: { slug: string; s: SessionView; actions: Actions }) {
  const p = s.progress;
  return (
    <Card title="Entrevista" note={`${p.essentialsDone} de ${p.essentialsTotal} essenciais respondidas`}>
      <div className="h-2 overflow-hidden rounded-full bg-ground" aria-hidden><div className="h-full bg-accent" style={{ width: `${p.essentialsTotal ? Math.round((p.essentialsDone / p.essentialsTotal) * 100) : 0}%` }} /></div>
      {s.step ? <StepForm slug={slug} step={s.step} action={actions.answer} /> : <Notice tone="ok">Você respondeu tudo o que era necessário. Gere a proposta quando quiser.</Notice>}
      <details className="rounded-lg border border-line p-3">
        <summary className="cursor-pointer text-sm font-medium">Adicionar uma pergunta frequente</summary>
        <form action={actions.answer} className="mt-3 flex flex-col gap-2">
          {hidden(slug, { kind: "faq" })}
          <p className={small}>{PRIVACY_GUIDANCE}</p>
          <input name="question" required minLength={5} maxLength={300} placeholder="A pergunta que os clientes fazem" className={inputClass} />
          <textarea name="answer" required minLength={3} maxLength={3000} rows={3} placeholder="A resposta oficial" className={inputClass} />
          <div><button className={ghostButtonClass}>Adicionar</button></div>
        </form>
      </details>
      <form action={actions.generate} className="flex flex-col gap-2 border-t border-line pt-4">
        {hidden(slug)}
        <p className={small}>A IA configurada para a sua empresa organiza o texto e sugere perguntas frequentes. Respostas com possível dado pessoal não são enviadas a ela, e nada vai para o Cérebro sem a sua revisão.</p>
        <div><button className={buttonClass} disabled={s.answeredCount === 0}>{s.proposal ? "Gerar a proposta de novo" : "Gerar a proposta"}</button></div>
      </form>
    </Card>
  );
}

function StepForm({ slug, step, action }: { slug: string; step: Step; action: FormAction }) {
  if (step.kind === "triage") {
    return (
      <form action={action} className="flex flex-col gap-3">
        {hidden(slug, { kind: "triage", id: step.triage.id })}
        <b>{step.triage.label}</b>
        <div className="flex flex-col gap-1.5">
          {step.triage.options.map((o, i) => <label key={o.value} className="flex items-center gap-2 text-sm"><input type="radio" name="value" value={o.value} required={i === 0} />{o.label}</label>)}
        </div>
        <div><button className={buttonClass}>Continuar</button></div>
      </form>
    );
  }
  const q = step.question;
  return (
    <form action={action} className="flex flex-col gap-2">
      {hidden(slug, { id: q.id })}
      <div className="flex flex-wrap items-center gap-2"><b>{q.label}</b><Pill tone={q.required === "essencial" ? "brand" : "muted"}>{REQUIRED_LABEL[q.required]}</Pill>{q.confirmation === "reforcada" && <Pill tone="warn">Confirmação do dono</Pill>}</div>
      <p className="text-sm text-muted">{q.hint}</p>
      <p className={small}>{PRIVACY_GUIDANCE}</p>
      <textarea name="text" required minLength={3} maxLength={3000} rows={4} className={inputClass} aria-label={q.label} />
      <div className="flex flex-wrap gap-2">
        <button name="kind" value="question" className={buttonClass}>Salvar e continuar</button>
        <button name="kind" value="skip" formNoValidate className={ghostButtonClass}>Pular por enquanto</button>
        {q.required !== "essencial" && <button name="kind" value="na" formNoValidate className={ghostButtonClass}>Não se aplica</button>}
      </div>
    </form>
  );
}

function Review({ slug, s, actions }: { slug: string; s: SessionView; actions: Actions }) {
  const p = s.proposal!;
  const why = !s.role.canApply ? "Você não tem autorização para aplicar." : !p.summary.allDecided ? `Falta decidir ${p.summary.total - p.summary.decided} item(ns).` : p.summary.blocked ? `${p.summary.blocked} item(ns) bloqueado(s): resolva ou recuse.` : p.summary.canApply ? "" : "Nada para aplicar.";
  return (
    <Card title="Revisão da proposta" note={p.level === "ia" ? "organizada pela IA da sua empresa" : "com as respostas como você escreveu"}>
      {p.notes.length > 0 && <ul className="flex flex-col gap-1 text-sm text-muted">{p.notes.map((n) => <li key={n}>{n}</li>)}</ul>}
      {p.items.length === 0 && <p className="text-sm text-muted">Não há itens na proposta. Responda mais perguntas e gere de novo.</p>}
      <div className="flex flex-col gap-3">{p.items.map((i) => <ItemForm key={i.id} slug={slug} item={i} canConfirm={s.role.canConfirm} action={actions.decide} />)}</div>
      {p.discarded.length > 0 && (
        <details className="rounded-lg border border-line p-3 text-sm"><summary className="cursor-pointer font-medium">Descartados ({p.discarded.length})</summary>
          <ul className="mt-2 flex flex-col gap-1 text-muted">{p.discarded.map((d) => <li key={`${d.id}-${d.reason}`}><b>{d.id}</b>: {DISCARD_LABEL[d.reason] ?? d.reason}. {d.note}</li>)}</ul></details>
      )}
      {p.gaps.length > 0 && <p className={small}>Perguntas essenciais ainda sem resposta: {p.gaps.join(", ")}.</p>}
      <form action={actions.apply} className="flex flex-col gap-2 border-t border-line pt-4">
        {hidden(slug)}
        <p className="text-sm text-muted">Ao aplicar, só o que você aprovou vai para o Cérebro. O que já existe lá e mudou depois da proposta não é sobrescrito.</p>
        <div className="flex flex-wrap items-center gap-3"><button className={buttonClass} disabled={!p.summary.canApply || !s.role.canApply}>Aplicar ao Cérebro</button>{why && <span className="text-sm text-muted">{why}</span>}</div>
      </form>
    </Card>
  );
}

const STATE_PILL: Record<string, { tone: "ok" | "warn" | "muted" | "bad"; text: string }> = {
  aplicar: { tone: "ok", text: "Pronto para aplicar" }, igual: { tone: "muted", text: "Já está igual no Cérebro" }, ignorar: { tone: "muted", text: "Não será aplicado" }, bloqueado: { tone: "warn", text: "Pendente" },
};
function ItemForm({ slug, item: i, canConfirm, action }: { slug: string; item: ItemView; canConfirm: boolean; action: FormAction }) {
  const st = STATE_PILL[i.verdict.state];
  const reasons: ReactNode[] = [...new Set([...i.verdict.reasons, ...i.alerts.map((a) => a.note)])].map((r) => <li key={r}>{r}</li>);
  const professional = i.alerts.some((a) => a.kind === "email" || a.kind === "telefone") || i.verdict.reasons.some((r) => r.includes("contato profissional"));
  return (
    <form action={action} className="flex flex-col gap-2 rounded-lg border border-line p-3">
      {hidden(slug, { item: i.id })}
      <div className="flex flex-wrap items-center gap-2"><b>{i.label}</b><Pill tone={st.tone}>{st.text}</Pill><Pill tone="muted">{ORIGIN_LABEL[i.origin] ?? i.origin}</Pill>
        {i.confirmation === "reforcada" && <Pill tone="warn">Confirmação do dono</Pill>}{i.previsto && <Pill tone="muted">Previsto</Pill>}{i.organized_by_ai && <Pill tone="brand">Reescrito pela IA</Pill>}</div>
      {i.question && <p className="text-sm"><b>Pergunta:</b> {i.question}</p>}
      <textarea name="text" rows={3} maxLength={3000} defaultValue={i.text} className={inputClass} aria-label={`Texto de ${i.label}`} />
      {i.original && <p className={small}>Você escreveu: {i.original}</p>}
      {i.change === "diverge" && i.existing && (
        <div className="flex flex-col gap-1 rounded-md bg-ground p-2 text-sm"><span><b>Já no Cérebro:</b> {i.existing}</span>
          <label className="flex items-center gap-2"><input type="radio" name="resolution" value="manter" />Manter o que já está</label>
          <label className="flex items-center gap-2"><input type="radio" name="resolution" value="substituir" />Substituir pelo texto acima</label></div>
      )}
      {reasons.length > 0 && <ul className="list-disc pl-5 text-sm text-muted">{reasons}</ul>}
      {professional && <label className="flex items-center gap-2 text-sm"><input type="checkbox" name="ack_alerts" value="1" />É um contato profissional da academia</label>}
      {canConfirm && i.confirmation === "reforcada" && <label className="flex items-center gap-2 text-sm"><input type="checkbox" name="confirm" value="1" />Confirmo que este conteúdo está correto</label>}
      {canConfirm && i.verdict.conflict && <label className="flex items-center gap-2 text-sm"><input type="checkbox" name="ack_catalog" value="1" />O valor fora do catálogo está correto (R$ {i.verdict.conflict.join(", R$ ")})</label>}
      <div className="flex gap-2"><button name="action" value="aprovar" className={buttonClass}>Aprovar</button><button name="action" value="recusar" formNoValidate className={ghostButtonClass}>Recusar</button></div>
    </form>
  );
}

function Grants({ slug, s, actions, now }: { slug: string; s: SessionView; actions: Actions; now: Date }) {
  const grants = s.grants ?? [];
  return (
    <Card title="Quem pode ajudar" note="só o dono autoriza">
      <p className="text-sm text-muted">Preencher e confirmar é do dono. Você pode autorizar um gerente da empresa ou uma pessoa da equipe Naya a ajudar, por um tempo e só no que você escolher. Dá para revogar a qualquer momento.</p>
      {grants.length > 0 && (
        <ul className="flex flex-col gap-2 text-sm">{grants.map((g) => (
          <li key={g.id} className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-line p-2.5">
            <span><b>{g.label}</b> · {g.scopes.map((x) => SCOPE_LABEL[x] ?? x).join(", ")} · até {new Date(g.expires_at).toLocaleDateString("pt-BR")} · <Pill tone={GRANT_STATE(g, now) === "Ativa" ? "ok" : "muted"}>{GRANT_STATE(g, now)}</Pill></span>
            {GRANT_STATE(g, now) === "Ativa" && <form action={actions.revoke}>{hidden(slug, { grant: g.id })}<button className={ghostButtonClass}>Revogar</button></form>}
          </li>))}
        </ul>
      )}
      <form action={actions.grant} className="flex flex-col gap-2 border-t border-line pt-4">
        {hidden(slug)}
        <div className="flex flex-wrap gap-2">
          <select name="kind" className={inputClass} aria-label="Tipo de pessoa"><option value="gerente">Gerente da empresa</option><option value="equipe_naya">Equipe Naya</option></select>
          <input name="email" type="email" required placeholder="E-mail da pessoa" className={`${inputClass} min-w-64 flex-1`} />
          <select name="days" defaultValue="7" className={inputClass} aria-label="Validade">{[1, 3, 7, 14, 30].map((d) => <option key={d} value={d}>{d} {d === 1 ? "dia" : "dias"}</option>)}</select>
        </div>
        <fieldset className="flex flex-col gap-1 text-sm"><legend className={small}>O que a pessoa pode fazer</legend>
          {Object.entries(SCOPE_LABEL).map(([k, label]) => <label key={k} className="flex items-center gap-2"><input type="checkbox" name="scopes" value={k} defaultChecked={k === "preencher"} />{label}</label>)}</fieldset>
        <div><button className={ghostButtonClass}>Autorizar</button></div>
      </form>
    </Card>
  );
}
