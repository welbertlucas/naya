-- NPS + Pesquisas: extensão aditiva do módulo NPS, pedida para permitir pesquisas personalizadas
-- (qualquer pergunta, qualquer tipo, link público/QR, identificada ou anônima) sem tocar em nada do NPS
-- tradicional. As tabelas nps_* (nps_responses, nps_touchpoints, nps_answers, nps_invites), o relatório
-- /c/[slug]/nps e as automações existentes continuam exatamente como estão — nada aqui é lido, escrito ou
-- alterado por elas. Pontos de contato são reaproveitados como estão (nps_touchpoints), usados aqui só como
-- referência opcional de uma pergunta (dimensão da avaliação, nunca uma pergunta em si).

create table public.surveys (
  id uuid primary key default gen_random_uuid(),
  client_id uuid not null references public.clients (id) on delete cascade,
  name text not null check (length(trim(name)) between 1 and 120),
  description text,
  mode text not null default 'identificada' check (mode in ('identificada', 'anonima')),
  -- Nasce em rascunho: só vira ativa quando o usuário publica de propósito (ação "Publicar pesquisa"). Enquanto
  -- rascunho, não aceita resposta nem pode ser enviada/divulgada — mesma regra de "não aceita resposta" que já
  -- vale pra encerrada/arquivada (acceptsResponses em survey-rules.ts trata qualquer status <> 'ativa' igual).
  status text not null default 'rascunho' check (status in ('rascunho', 'ativa', 'encerrada', 'arquivada')),
  thank_you_text text not null default 'Obrigado por responder! Suas respostas ajudam a gente a melhorar.' check (length(trim(thank_you_text)) between 1 and 300),
  expires_at timestamptz,
  max_responses int check (max_responses is null or max_responses > 0),
  -- Link público fixo da pesquisa: usado no modo anônimo (QR/link físico) e no preview "ver como cliente"
  -- do modo identificado (nesse modo ele nunca aceita resposta de verdade, só pré-visualização).
  token text not null unique default replace(gen_random_uuid()::text || gen_random_uuid()::text, '-', ''),
  created_by_name text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create table public.survey_questions (
  id uuid primary key default gen_random_uuid(),
  survey_id uuid not null references public.surveys (id) on delete cascade,
  client_id uuid not null references public.clients (id) on delete cascade,
  type text not null check (type in ('nps', 'escala_1_5', 'escolha_unica', 'multipla_escolha', 'texto_aberto', 'sim_nao')),
  text text not null check (length(trim(text)) between 1 and 300),
  description text,
  options jsonb, -- só escolha_unica/multipla_escolha: array de strings
  touchpoint_id uuid references public.nps_touchpoints (id) on delete set null, -- dimensão opcional (reaproveita o ponto de contato do NPS), nunca é a pergunta em si
  required boolean not null default false,
  sort int not null default 0,
  created_at timestamptz not null default now()
);
create index survey_questions_survey_idx on public.survey_questions (survey_id, sort);

-- Convite individual: só existe no modo identificado, um token por contato (mesmo padrão de nps_invites).
create table public.survey_invites (
  id uuid primary key default gen_random_uuid(),
  survey_id uuid not null references public.surveys (id) on delete cascade,
  client_id uuid not null references public.clients (id) on delete cascade,
  token text not null unique default replace(gen_random_uuid()::text || gen_random_uuid()::text, '-', ''),
  contact_id uuid references public.contacts (id) on delete cascade,
  channel text,
  created_by_name text,
  created_at timestamptz not null default now(),
  answered_at timestamptz,
  response_id uuid -- FK pra survey_responses adicionada depois (referência circular na criação das tabelas)
);
create index survey_invites_survey_idx on public.survey_invites (survey_id);

create table public.survey_responses (
  id uuid primary key default gen_random_uuid(),
  survey_id uuid not null references public.surveys (id) on delete cascade,
  client_id uuid not null references public.clients (id) on delete cascade,
  invite_id uuid references public.survey_invites (id) on delete set null,
  -- Só em respostas anônimas: hash de um cookie de vida curta (gerado na hora do envio, não na visita),
  -- pra impedir reenvio pela mesma pessoa sem bloquear outras pessoas no mesmo Wi-Fi/IP (ver survey-rules.ts).
  dedupe_key text,
  -- Preparação arquitetural pedida para uma evolução futura (fechar o loop: resposta -> atendimento dentro
  -- da Naya -> resposta pela API do WhatsApp). Nenhuma lógica usa estas duas colunas no V1.
  conversation_id uuid references public.conversations (id) on delete set null,
  task_id uuid references public.crm_tasks (id) on delete set null,
  created_at timestamptz not null default now()
);
create index survey_responses_survey_idx on public.survey_responses (survey_id, created_at desc);
-- Uma pessoa anônima (mesmo dedupe_key) não responde a mesma pesquisa duas vezes; não afeta nenhuma outra pesquisa.
create unique index survey_responses_dedupe_idx on public.survey_responses (survey_id, dedupe_key) where dedupe_key is not null;

alter table public.survey_invites add constraint survey_invites_response_id_fkey foreign key (response_id) references public.survey_responses (id) on delete set null;

create table public.survey_answers (
  id uuid primary key default gen_random_uuid(),
  response_id uuid not null references public.survey_responses (id) on delete cascade,
  question_id uuid not null references public.survey_questions (id) on delete cascade,
  client_id uuid not null references public.clients (id) on delete cascade,
  value jsonb not null, -- {"score":n} | {"option":"..."} | {"options":["...","..."]} | {"text":"..."} | {"bool":true|false}
  created_at timestamptz not null default now(),
  unique (response_id, question_id)
);
create index survey_answers_response_idx on public.survey_answers (response_id);

-- Isolamento: mesma regra do resto do projeto, e mesmo padrão já usado em nps_responses (uma única policy
-- "for all" com has_perm — quem pode ver os resultados também é quem pode administrar a pesquisa). A página
-- pública (/p/[token]) sempre lê e grava pelo client admin (sem sessão), como /pesquisa/[token] já faz hoje;
-- não precisa de policy própria para o acesso público.
alter table public.surveys enable row level security;
alter table public.survey_questions enable row level security;
alter table public.survey_invites enable row level security;
alter table public.survey_responses enable row level security;
alter table public.survey_answers enable row level security;
create policy "alterar" on public.surveys for all using (public.has_perm(client_id, 'nps')) with check (public.has_perm(client_id, 'nps'));
create policy "alterar" on public.survey_questions for all using (public.has_perm(client_id, 'nps')) with check (public.has_perm(client_id, 'nps'));
create policy "alterar" on public.survey_invites for all using (public.has_perm(client_id, 'nps')) with check (public.has_perm(client_id, 'nps'));
create policy "alterar" on public.survey_responses for all using (public.has_perm(client_id, 'nps')) with check (public.has_perm(client_id, 'nps'));
create policy "alterar" on public.survey_answers for all using (public.has_perm(client_id, 'nps')) with check (public.has_perm(client_id, 'nps'));
select public.add_tenant_keys();

-- Resultados por pergunta (métrica calculada só aqui, como o resto do projeto): contagem, distribuição e,
-- pra perguntas tipo nps, o próprio NPS. security invoker (padrão): depende da RLS de quem chama, igual nps_report.
create or replace function public.survey_results(p_survey_id uuid)
returns jsonb language sql stable set search_path = public as $$
  select jsonb_build_object(
    'responses', (select count(*) from survey_responses where survey_id = p_survey_id),
    'questions', coalesce((
      select jsonb_agg(jsonb_build_object(
        'id', q.id, 'type', q.type, 'text', q.text, 'answered', s.answered,
        'avg_score', s.avg_score, 'nps', s.nps, 'option_counts', s.option_counts, 'texts', s.texts
      ) order by q.sort)
      from survey_questions q
      cross join lateral (
        select
          count(a.id) as answered,
          case when q.type in ('nps', 'escala_1_5') then round(avg((a.value->>'score')::numeric), 2) end as avg_score,
          case when q.type = 'nps' and count(a.id) > 0 then
            (count(*) filter (where (a.value->>'score')::int >= 9) - count(*) filter (where (a.value->>'score')::int <= 6)) * 100 / count(a.id)
          end as nps,
          case
            when q.type in ('escolha_unica', 'sim_nao') then (
              select jsonb_object_agg(k, v) from (
                select coalesce(a2.value->>'option', a2.value->>'bool') as k, count(*) as v
                from survey_answers a2 where a2.question_id = q.id group by 1
              ) x)
            when q.type = 'multipla_escolha' then (
              select jsonb_object_agg(k, v) from (
                select opt as k, count(*) as v
                from survey_answers a3, jsonb_array_elements_text(a3.value->'options') as opt
                where a3.question_id = q.id group by 1
              ) x)
          end as option_counts,
          case when q.type = 'texto_aberto' then coalesce((
            select jsonb_agg(a4.value->>'text' order by a4.created_at desc)
            from survey_answers a4 where a4.question_id = q.id and coalesce(a4.value->>'text', '') <> ''
          ), '[]'::jsonb) else '[]'::jsonb end as texts
        from survey_answers a where a.question_id = q.id
      ) s
      where q.survey_id = p_survey_id
    ), '[]'::jsonb)
  );
$$;
