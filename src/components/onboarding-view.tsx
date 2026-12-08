import type { ReactNode } from "react";
import { CheckAll, DraftKeeper, ExampleButtons } from "@/components/onboarding-client";
import { Card, buttonClass, ghostButtonClass, inputClass, Notice, PageHeader, Pill } from "@/components/ui";
import { DISCARD_LABEL, GRANT_STATE, ORIGIN_LABEL, PRIVACY_GUIDANCE, PRIVACY_NOTICE_LINK, PRIVACY_NOTICE_PARAGRAPHS, PRIVACY_NOTICE_TITLE, REQUIRED_LABEL, SCOPE_LABEL, STATUS_LABEL, TONE_EXAMPLES } from "@/lib/onboarding-copy";
import type { ItemView, SessionView, View } from "@/lib/onboarding-service";
import { plural } from "@/lib/format";

// Onboarding Inteligente (F1): a tela. Componente de apresentação: recebe a visão pronta e as ações por props (a página passa as server actions), então não busca dado nenhum e
// dá para renderizá-lo em teste. Formulários comuns (sem JavaScript de cliente): cada ação devolve para esta mesma tela com um aviso. Nenhum menu leva aqui ainda.

export type FormAction = (form: FormData) => void | Promise<void>;
export type Actions = { start: FormAction; acknowledge: FormAction; answer: FormAction; saveBlock: FormAction; generate: FormAction; decide: FormAction; decideBulk: FormAction; apply: FormAction; grant: FormAction; revoke: FormAction };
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
        ? <form action={action} className="flex flex-wrap items-center gap-2">{hidden(slug)}<button className={buttonClass}>Iniciar o onboarding</button><a href={`/c/${slug}`} className={ghostButtonClass}>Fazer depois</a></form>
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
        ? <form action={action} className="flex flex-wrap items-center gap-2">{hidden(slug)}<button className={buttonClass}>Li o aviso e quero continuar</button><a href={`/c/${slug}`} className={ghostButtonClass}>Fazer depois</a></form>
        : <p className="text-sm text-muted">Quem vai preencher precisa ler este aviso antes de começar.</p>}
    </Card>
  );
}

function Interview({ slug, s, actions }: { slug: string; s: SessionView; actions: Actions }) {
  const p = s.progress, pg = s.page;
  const pct = p.total ? Math.round((p.done / p.total) * 100) : 0;
  const href = (key: string) => `/c/${slug}/onboarding?pagina=${encodeURIComponent(key)}`;
  return (
    <Card title="Entrevista" note={`${p.done} de ${p.total} perguntas respondidas · ${p.essentialsDone} de ${p.essentialsTotal} essenciais`}>
      <div className="h-2 overflow-hidden rounded-full bg-ground" aria-hidden><div className="h-full bg-accent" style={{ width: `${pct}%` }} /></div>
      <nav aria-label="Etapas do questionário" className="flex flex-wrap gap-1.5 text-xs">
        {s.pages.map((n, i) => {
          const label = `${i + 1}. ${n.title}${n.total ? ` (${n.done}/${n.total})` : ""}`;
          const tone = n.current ? "border-accent bg-accent/10 font-medium" : "border-line";
          return n.open
            ? <a key={n.key} href={href(n.key)} aria-current={n.current ? "page" : undefined} className={`rounded-full border px-2.5 py-1 ${tone}`}>{label}{n.missing > 0 && !n.current ? " •" : ""}</a>
            : <span key={n.key} className="rounded-full border border-line px-2.5 py-1 text-muted opacity-60" title="Responda as perguntas obrigatórias da etapa anterior para liberar">{label}</span>;
        })}
      </nav>
      {pg.clamped && <Notice tone="warn">Termine as perguntas obrigatórias desta etapa antes de seguir para as próximas.</Notice>}
      {s.proposal && <Notice tone="warn">Já existe uma proposta. Se você mudar alguma resposta, a proposta e a revisão serão descartadas (nada é apagado do Cérebro); você confirma isso ao salvar.</Notice>}
      <div className="flex flex-col gap-1"><h3 className="text-base font-semibold">{pg.title}</h3><p className="text-sm text-muted">{pg.intro}</p></div>
      {pg.kind === "generate" ? <Generate slug={slug} s={s} actions={actions} href={href} /> : <PageForm slug={slug} s={s} action={actions.saveBlock} href={href} />}
      {pg.kind !== "generate" && pg.key !== "triagem" && pg.faqs !== undefined && (
        <details open={pg.questions?.length === 0} className="rounded-lg border border-line p-3">
          <summary className="cursor-pointer text-sm font-medium">Adicionar uma pergunta frequente</summary>
          {pg.faqs.length > 0 && <ul className="mt-2 list-disc pl-5 text-sm text-muted">{pg.faqs.map((f) => <li key={f.question}>{f.question}</li>)}</ul>}
          <form action={actions.answer} className="mt-3 flex flex-col gap-2">
            {hidden(slug, { kind: "faq" })}
            <p className={small}>{PRIVACY_GUIDANCE}</p>
            <input name="question" required minLength={5} maxLength={300} placeholder="A pergunta que os clientes fazem" className={inputClass} />
            <textarea name="answer" required minLength={3} maxLength={3000} rows={3} placeholder="A resposta oficial" className={inputClass} />
            <div><button className={ghostButtonClass}>Adicionar</button></div>
          </form>
        </details>
      )}
      <div className="flex flex-wrap items-center gap-3 border-t border-line pt-3">
        <a href={`/c/${slug}`} className={ghostButtonClass}>Fazer depois</a>
        <span className={small}>O que você já salvou fica guardado. Você volta aqui quando quiser; nada é aplicado sem a sua revisão.</span>
      </div>
    </Card>
  );
}

function PageForm({ slug, s, action, href }: { slug: string; s: SessionView; action: FormAction; href: (key: string) => string }) {
  const pg = s.page;
  // Etapa sem campo de resposta (só perguntas frequentes): nada a salvar aqui, só navegar.
  if (pg.questions && pg.questions.length === 0) {
    return (
      <div className="flex flex-wrap items-center gap-2">
        {pg.prev && <a href={href(pg.prev)} className={ghostButtonClass}>Voltar</a>}
        {pg.next && <a href={href(pg.next)} className={buttonClass}>Continuar</a>}
        <span className={small}>Esta etapa é opcional: adicione perguntas frequentes abaixo, se quiser, e continue.</span>
      </div>
    );
  }
  return (
    <form id="onb-page-form" action={action} className="flex flex-col gap-4">
      {pg.questions && pg.questions.length > 0 && <DraftKeeper formId="onb-page-form" storageKey={`onb-draft:${slug}:${pg.key}`} />}
      {hidden(slug, { page: pg.key })}
      {pg.questions && <p className={`${small} rounded-md bg-ground p-2`}>{PRIVACY_GUIDANCE}</p>}
      {pg.triage?.map((t, i) => (
        <fieldset key={t.id} className="flex flex-col gap-1.5 rounded-lg border border-line p-3">
          <legend className="px-1 text-sm font-medium">{i + 1}. {t.label} <Pill tone="brand">Obrigatória</Pill></legend>
          {t.options.map((o) => <label key={o.value} className="flex items-center gap-2 text-sm"><input type="radio" name={`triage_${t.id}`} value={o.value} defaultChecked={t.value === o.value} />{o.label}</label>)}
        </fieldset>
      ))}
      {pg.questions?.map((q, i) => (
        <div key={q.id} className="flex flex-col gap-1.5 rounded-lg border border-line p-3">
          <label htmlFor={`text_${q.id}`} className="flex flex-wrap items-center gap-2"><b>{i + 1}. {q.label}</b>
            <Pill tone={q.essential ? "brand" : "muted"}>{q.essential ? "Obrigatória" : REQUIRED_LABEL[q.required]}</Pill>
            {q.confirmation === "reforcada" && <Pill tone="warn">Confirmação do dono</Pill>}
            {q.text ? <Pill tone="ok">Respondida</Pill> : q.inBrain ? <Pill tone="muted">Já está no Cérebro</Pill> : q.na ? <Pill tone="muted">Não se aplica</Pill> : null}</label>
          <p className="text-sm text-muted">{q.hint}</p>
          <input type="hidden" name={`base_${q.id}`} value={q.base} />
          <textarea id={`text_${q.id}`} name={`text_${q.id}`} rows={q.id === "V01" ? 5 : 3} maxLength={3000} defaultValue={q.text} className={inputClass} placeholder={q.na ? "Marcada como \"não se aplica\". Escreva aqui para responder." : q.inBrain ? "Já existe no Cérebro (veja abaixo). Escreva aqui só para propor uma mudança." : undefined} />
          <p className={small}>Sem dados pessoais de alunos, clientes ou colaboradores.</p>
          {q.id === "V01" && <ExampleButtons target="text_V01" examples={TONE_EXAMPLES} />}
          {q.brainText && (
            <details className="rounded-md border border-line p-2 text-sm">
              <summary className="cursor-pointer text-muted">Ver o que já está no Cérebro</summary>
              <p className="mt-2 whitespace-pre-wrap">{q.brainText}</p>
              <div className="mt-2"><ExampleButtons target={`text_${q.id}`} examples={[{ label: "Usar como ponto de partida", text: q.brainText }]} label="Para atualizar:" /></div>
            </details>
          )}
          {!q.essential && !q.text && <label className="flex items-center gap-2 text-sm"><input type="checkbox" name={`na_${q.id}`} value="1" defaultChecked={q.na} />Não se aplica à minha academia</label>}
        </div>
      ))}
      {s.proposal && <label className="flex items-center gap-2 text-sm"><input type="checkbox" name="discard_proposal" value="1" />Estou de acordo: mudar respostas descarta a proposta atual e a revisão</label>}
      <div className="flex flex-wrap items-center gap-2">
        {pg.prev ? <a href={href(pg.prev)} className={ghostButtonClass}>Voltar</a> : null}
        <button name="go" value="salvar" formNoValidate className={ghostButtonClass}>Salvar</button>
        <button name="go" value="continuar" className={buttonClass}>Salvar e continuar</button>
        {pg.missing.length > 0 && <span className="text-sm text-muted">Falta responder: {pg.missing.map((m) => m.label).join("; ")}.</span>}
      </div>
    </form>
  );
}

function Generate({ slug, s, actions, href }: { slug: string; s: SessionView; actions: Actions; href: (key: string) => string }) {
  const missing = s.progress.gaps;
  return (
    <form action={actions.generate} className="flex flex-col gap-3">
      {hidden(slug)}
      {missing.length === 0 ? <Notice tone="ok">Você respondeu tudo o que é obrigatório. Gere a proposta quando quiser.</Notice> : <Notice tone="warn">Ainda faltam perguntas obrigatórias: {missing.join(", ")}. Volte às etapas marcadas com • para responder.</Notice>}
      <p className={small}>A IA configurada para a sua empresa organiza o texto e sugere perguntas frequentes. Respostas com possível dado pessoal não são enviadas a ela, e nada vai para o Cérebro sem a sua revisão.</p>
      <div className="flex flex-wrap items-center gap-2">
        {s.page.prev && <a href={href(s.page.prev)} className={ghostButtonClass}>Voltar e revisar respostas</a>}
        <button className={buttonClass} disabled={s.answeredCount === 0}>{s.proposal ? "Gerar a proposta de novo" : "Gerar a proposta"}</button>
      </div>
    </form>
  );
}

function Review({ slug, s, actions }: { slug: string; s: SessionView; actions: Actions }) {
  const p = s.proposal!;
  const why = !s.role.canApply ? "Você não tem autorização para aplicar." : !p.summary.allDecided ? `Falta decidir ${p.summary.total - p.summary.decided} ${plural(p.summary.total - p.summary.decided, "item", "itens")}.` : p.summary.blocked ? `${p.summary.blocked} ${plural(p.summary.blocked, "item bloqueado", "itens bloqueados")}: resolva ou recuse.` : p.summary.canApply ? "" : "Nada para aplicar.";
  return (
    <Card title="Revisão da proposta" note={p.level === "ia" ? "organizada pela IA da sua empresa" : "com as respostas como você escreveu"}>
      {p.notes.length > 0 && <ul className="flex flex-col gap-1 text-sm text-muted">{p.notes.map((n) => <li key={n}>{n}</li>)}</ul>}
      {p.items.length === 0 && <p className="text-sm text-muted">Não há itens na proposta. Responda mais perguntas e gere de novo.</p>}
      {p.items.some((i) => !i.bulk.decided) && (
        <form id="bulk-form" action={actions.decideBulk} className="flex flex-col gap-2 rounded-lg bg-ground p-3">
          {hidden(slug)}
          <p className="text-sm">Marque os itens e decida de uma vez. Itens com confirmação do dono, alerta, divergência com o Cérebro ou valor fora do catálogo continuam exigindo a sua decisão individual e ficam de fora da aprovação em lote.</p>
          <div className="flex flex-wrap items-center gap-2">
            <CheckAll formId="bulk-form" />
            <button name="action" value="aprovar" className={buttonClass}>Aprovar marcados</button>
            <button name="action" value="recusar" className={ghostButtonClass}>Recusar marcados</button>
            <button name="action" value="aprovar_livres" className={ghostButtonClass}>Aprovar todos os que podem ser aprovados em lote ({p.items.filter((i) => i.bulk.ok).length})</button>
          </div>
        </form>
      )}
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
      <div className="flex flex-wrap items-center gap-2">
        {!i.bulk.decided ? <label className="flex items-center gap-1.5 text-sm"><input type="checkbox" form="bulk-form" name="ids" value={i.id} aria-label={`Marcar ${i.label}`} />Marcar</label> : <Pill tone="muted">Decidido</Pill>}
        {!i.bulk.decided && !i.bulk.ok && <Pill tone="warn" >Decisão individual</Pill>}
        <b>{i.label}</b><Pill tone={st.tone}>{st.text}</Pill><Pill tone="muted">{ORIGIN_LABEL[i.origin] ?? i.origin}</Pill>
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
