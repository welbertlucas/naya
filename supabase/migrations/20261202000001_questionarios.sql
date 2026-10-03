-- QUESTIONÁRIOS (coleta estruturada de informações: PAR-Q, anamnese, ficha cadastral, termos...). Módulo próprio, separado de
-- Pesquisas (opinião/NPS). Pode guardar dados de SAÚDE: por isso o acesso às respostas é uma permissão à parte
-- ('questionarios_respostas'), nada daqui entra no Cérebro, no aprendizado ou em qualquer contexto de IA, e não há exclusão automática.
--
-- Desenho:
--  * questionnaires              o modelo reutilizável (nome, ativo, obrigatório, sensibilidade). Não há link público genérico.
--  * questionnaire_versions      cada versão é CONGELADA ao publicar (perguntas + texto de aceite). Editar = nova versão. Nunca muda depois.
--  * questionnaire_assignments   a ATRIBUIÇÃO: qual questionário (e qual versão) foi dado a qual contato EXISTENTE. É o único caminho de
--                                resposta: link individual por contato, de uso único. Estados: pendente (nunca enviado) → enviado → respondido
--  * questionnaire_responses     a resposta, ligada à versão EXATA que a pessoa viu
--  * questionnaire_answers       valores por pergunta (a chave aponta para a pergunta dentro da versão congelada)
--  * questionnaire_acceptances   o registro de aceite, SEPARADO da resposta: texto exato, data/hora, IP, dispositivo, versão.
--                                Não é assinatura qualificada; signature_provider/signature_ref ficam nulos até existir um provedor.
-- Questionário NUNCA cria contato nem guarda a identidade da pessoa: a identidade é do cadastro (que poderá vir de integrações, importações etc.);
-- a resposta só aponta para o contato. Por isso, POR ENQUANTO, um contato com resposta/aceite não é apagado (o banco recusa): é uma proteção de
-- integridade da aplicação, não uma regra jurídica definitiva. Exclusão, anonimização e demais medidas serão tratadas, de forma controlada e
-- auditada, por uma central de retenção e direitos do titular, ainda não construída.
-- Retenção: nada apaga sozinho. retention_days (nulo = sem prazo) só prepara uma política futura por empresa/tipo de questionário.

create table public.questionnaires (
  id uuid primary key default gen_random_uuid(),
  client_id uuid not null references public.clients (id) on delete cascade,
  name text not null check (length(trim(name)) between 1 and 120),
  description text check (description is null or length(description) <= 500),
  status text not null default 'ativo' check (status in ('ativo', 'arquivado')),
  required boolean not null default false,                       -- obrigatório: pode gerar pendência no contato
  sensitivity text not null default 'padrao' check (sensitivity in ('padrao', 'saude')), -- 'saude' = dado sensível (recomendação de revisão jurídica; base para níveis de acesso)
  retention_days int check (retention_days is null or retention_days > 0), -- futuro: nada usa isto para apagar
  current_version_id uuid,                                       -- última versão publicada (FK abaixo)
  created_by_name text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create table public.questionnaire_versions (
  id uuid primary key default gen_random_uuid(),
  questionnaire_id uuid not null references public.questionnaires (id) on delete cascade,
  client_id uuid not null references public.clients (id) on delete cascade,
  version int,                                                    -- nulo enquanto é rascunho; numerada ao publicar (1, 2, 3...)
  status text not null default 'rascunho' check (status in ('rascunho', 'publicada')),
  title text not null default '' check (length(title) <= 160),    -- título que a pessoa vê
  intro text check (intro is null or length(intro) <= 1000),
  thank_you_text text not null default 'Obrigado! Recebemos as suas respostas.' check (length(thank_you_text) <= 300),
  questions jsonb not null default '[]',                          -- [{ key, type, text, description, options, required }]
  acceptance_required boolean not null default false,
  acceptance_text text check (acceptance_text is null or length(acceptance_text) <= 3000), -- texto exato que será apresentado
  published_at timestamptz,
  created_by_name text,
  created_at timestamptz not null default now(),
  check ((status = 'rascunho' and version is null and published_at is null) or (status = 'publicada' and version is not null and published_at is not null)),
  check (not acceptance_required or length(trim(coalesce(acceptance_text, ''))) > 0)
);
create unique index questionnaire_versions_number_idx on public.questionnaire_versions (questionnaire_id, version) where version is not null;
create unique index questionnaire_versions_one_draft_idx on public.questionnaire_versions (questionnaire_id) where status = 'rascunho';
alter table public.questionnaires add constraint questionnaires_current_version_fkey foreign key (current_version_id) references public.questionnaire_versions (id) on delete set null;

create table public.questionnaire_assignments (
  id uuid primary key default gen_random_uuid(),
  client_id uuid not null references public.clients (id) on delete cascade,
  questionnaire_id uuid not null references public.questionnaires (id) on delete cascade,
  version_id uuid not null references public.questionnaire_versions (id), -- a versão que o contato vai ver: contato + questionário + versão
  contact_id uuid not null references public.contacts (id) on delete cascade,
  status text not null default 'pendente' check (status in ('pendente', 'enviado', 'respondido', 'cancelado', 'expirado')), -- 'expirado' reservado (nada o usa ainda)
  origin text not null default 'manual' check (origin in ('manual', 'obrigatorio')),
  token text not null unique default replace(gen_random_uuid()::text || gen_random_uuid()::text, '-', ''), -- link individual, uso único
  sent_at timestamptz,
  sent_channel text check (sent_channel is null or sent_channel in ('whatsapp', 'email')), -- só envio de verdade; copiar o link NÃO conta como enviado
  link_copied_at timestamptz,                                     -- histórico: o link foi copiado (não muda o estado)
  superseded_by uuid references public.questionnaire_assignments (id) on delete set null, -- este envio foi substituído por um envio de versão mais nova
  expires_at timestamptz,                                         -- nulo = não expira. Reservado para uma validação extra de identidade/prazo no futuro
  answered_at timestamptz,
  response_id uuid,                                               -- FK abaixo
  created_by_name text,
  created_at timestamptz not null default now()
);
-- Uma pendência aberta por contato e questionário.
create unique index questionnaire_assignments_open_idx on public.questionnaire_assignments (questionnaire_id, contact_id) where status in ('pendente', 'enviado');
create index questionnaire_assignments_contact_idx on public.questionnaire_assignments (contact_id);

-- A versão que foi ENVIADA ao contato é imutável para aquele envio: depois de enviada, ter o link copiado ou respondida, a atribuição não muda
-- de versão (nem de contato ou questionário). Para mandar a versão nova, abre-se um novo envio e o anterior fica no histórico.
create function public.questionnaire_assignment_guard() returns trigger language plpgsql as $$
begin
  if new.contact_id <> old.contact_id or new.questionnaire_id <> old.questionnaire_id or new.client_id <> old.client_id then
    raise exception 'Um envio não muda de contato nem de questionário.' using errcode = 'P0001';
  end if;
  if new.version_id <> old.version_id and (old.status <> 'pendente' or old.sent_at is not null or old.link_copied_at is not null or old.response_id is not null) then
    raise exception 'A versão enviada ao contato não muda: crie um novo envio para a versão nova.' using errcode = 'P0001';
  end if;
  return new;
end $$;
create trigger questionnaire_assignments_guard before update on public.questionnaire_assignments for each row execute function public.questionnaire_assignment_guard();

create table public.questionnaire_responses (
  id uuid primary key default gen_random_uuid(),
  client_id uuid not null references public.clients (id) on delete cascade,
  questionnaire_id uuid not null references public.questionnaires (id),
  version_id uuid not null references public.questionnaire_versions (id), -- a versão exata que a pessoa viu
  assignment_id uuid references public.questionnaire_assignments (id) on delete set null,
  contact_id uuid not null references public.contacts (id),       -- de quem é a resposta (identidade fica no cadastro do contato; contato com resposta não é apagado)
  created_at timestamptz not null default now()
);
create index questionnaire_responses_q_idx on public.questionnaire_responses (questionnaire_id, created_at desc);
create index questionnaire_responses_contact_idx on public.questionnaire_responses (contact_id);
alter table public.questionnaire_assignments add constraint questionnaire_assignments_response_fkey foreign key (response_id) references public.questionnaire_responses (id) on delete set null;

create table public.questionnaire_answers (
  id uuid primary key default gen_random_uuid(),
  response_id uuid not null references public.questionnaire_responses (id) on delete cascade,
  client_id uuid not null references public.clients (id) on delete cascade,
  question_key text not null,                                     -- chave da pergunta dentro da versão congelada
  value jsonb not null,                                           -- {"text":..} | {"option":..} | {"options":[..]} | {"bool":..} | {"number":..} | {"date":..} | {"score":..}
  created_at timestamptz not null default now(),
  unique (response_id, question_key)
);

create table public.questionnaire_acceptances (
  id uuid primary key default gen_random_uuid(),
  client_id uuid not null references public.clients (id) on delete cascade,
  response_id uuid not null unique references public.questionnaire_responses (id) on delete cascade,
  contact_id uuid not null references public.contacts (id),
  questionnaire_id uuid not null references public.questionnaires (id),
  version_id uuid not null references public.questionnaire_versions (id),
  acceptance_text text not null,                                  -- o texto EXATO apresentado (cópia, não referência)
  acceptance_text_sha256 text not null check (acceptance_text_sha256 ~ '^[0-9a-f]{64}$'),
  accepted_at timestamptz not null default now(),
  ip text,
  user_agent text,
  method text not null default 'checkbox' check (method in ('checkbox')), -- registro de aceite simples; NÃO é assinatura qualificada
  signature_provider text,                                        -- futuro: provedor de assinatura eletrônica
  signature_ref text,                                             -- futuro: identificador da assinatura no provedor
  evidence jsonb not null default '{}'
);
create index questionnaire_acceptances_ip_idx on public.questionnaire_acceptances (ip, accepted_at desc);

-- ---------------------------------------------------------------------------------------------------------------
-- Imutabilidade: versão publicada, resposta, valor de resposta e aceite nunca mudam (nem para o servidor).
-- ---------------------------------------------------------------------------------------------------------------
create function public.questionnaire_immutable() returns trigger language plpgsql as $$
declare n jsonb := to_jsonb(new); o jsonb := to_jsonb(old);
begin
  -- Única mudança permitida em respostas: o banco zerar assignment_id quando o envio (atribuição) é apagado. Nada mais.
  if tg_table_name = 'questionnaire_responses'
     and (n - 'assignment_id') = (o - 'assignment_id')
     and (n -> 'assignment_id' is not distinct from o -> 'assignment_id' or n -> 'assignment_id' = 'null'::jsonb) then
    return new;
  end if;
  raise exception 'Registro imutável: % não pode ser alterado depois de gravado.', tg_table_name using errcode = 'P0001';
end $$;
create trigger questionnaire_responses_immutable before update on public.questionnaire_responses for each row execute function public.questionnaire_immutable();
create trigger questionnaire_answers_immutable before update on public.questionnaire_answers for each row execute function public.questionnaire_immutable();
create trigger questionnaire_acceptances_immutable before update on public.questionnaire_acceptances for each row execute function public.questionnaire_immutable();

create function public.questionnaire_version_guard() returns trigger language plpgsql as $$
begin
  if old.status = 'publicada' then
    raise exception 'Versão publicada não pode ser alterada: crie uma nova versão.' using errcode = 'P0001';
  end if;
  -- rascunho: nunca muda de empresa nem de questionário
  if new.client_id <> old.client_id or new.questionnaire_id <> old.questionnaire_id then
    raise exception 'Não é possível mover a versão.' using errcode = 'P0001';
  end if;
  return new;
end $$;
create trigger questionnaire_versions_guard before update on public.questionnaire_versions for each row execute function public.questionnaire_version_guard();

-- ---------------------------------------------------------------------------------------------------------------
-- Funções (security definer, sempre conferindo a permissão da empresa no começo)
-- ---------------------------------------------------------------------------------------------------------------
-- Publica o rascunho: numera, congela e passa a ser a versão atual. Devolve o número da versão.
create function public.publish_questionnaire_draft(q uuid) returns int language plpgsql security definer set search_path = public as $$
declare owner uuid; d questionnaire_versions; n int;
begin
  select client_id into owner from questionnaires where id = q;
  if owner is null or not public.has_perm(owner, 'questionarios') then raise exception 'sem acesso a este questionário' using errcode = '42501'; end if;
  select * into d from questionnaire_versions where questionnaire_id = q and status = 'rascunho' for update;
  if d.id is null then raise exception 'Não há alterações para publicar.' using errcode = 'P0001'; end if;
  if jsonb_typeof(d.questions) <> 'array' or jsonb_array_length(d.questions) = 0 then raise exception 'Adicione pelo menos uma pergunta antes de publicar.' using errcode = 'P0001'; end if;
  select coalesce(max(version), 0) + 1 into n from questionnaire_versions where questionnaire_id = q;
  update questionnaire_versions set status = 'publicada', version = n, published_at = now() where id = d.id;
  update questionnaires set current_version_id = d.id, updated_at = now() where id = q;
  return n;
end $$;

-- Cria a pendência (questionário obrigatório) para os contatos que ainda não responderam e não têm pendência aberta.
create function public.create_required_pendencies(q uuid, by_name text default null) returns int language plpgsql security definer set search_path = public as $$
declare owner uuid; qr questionnaires; n int;
begin
  select * into qr from questionnaires where id = q;
  if qr.id is null or not public.has_perm(qr.client_id, 'questionarios') then raise exception 'sem acesso a este questionário' using errcode = '42501'; end if;
  if not qr.required then raise exception 'Marque o questionário como obrigatório para gerar pendências.' using errcode = 'P0001'; end if;
  if qr.status <> 'ativo' or qr.current_version_id is null then raise exception 'Publique o questionário e deixe-o ativo antes de gerar pendências.' using errcode = 'P0001'; end if;
  insert into questionnaire_assignments (client_id, questionnaire_id, version_id, contact_id, status, origin, created_by_name)
    select qr.client_id, qr.id, qr.current_version_id, c.id, 'pendente', 'obrigatorio', by_name
    from contacts c
    where c.client_id = qr.client_id
      and not exists (select 1 from questionnaire_responses r where r.questionnaire_id = qr.id and r.contact_id = c.id)
      and not exists (select 1 from questionnaire_assignments a where a.questionnaire_id = qr.id and a.contact_id = c.id and a.status in ('pendente', 'enviado'))
    on conflict do nothing;
  get diagnostics n = row_count;
  return n;
end $$;
revoke execute on function public.publish_questionnaire_draft(uuid), public.create_required_pendencies(uuid, text) from public, anon;
grant execute on function public.publish_questionnaire_draft(uuid), public.create_required_pendencies(uuid, text) to authenticated;

-- Há histórico que protege o contato de ser apagado (hoje: respostas e aceites de questionário)? A fusão de cadastros duplicados consulta isto
-- ANTES de mexer em qualquer coisa: se houver, o cadastro antigo é preservado, com a evidência.
create function public.contact_has_protected_history(contact uuid) returns boolean language sql stable security definer set search_path = public as $$
  select exists (select 1 from questionnaire_responses where contact_id = contact) or exists (select 1 from questionnaire_acceptances where contact_id = contact);
$$;
revoke execute on function public.contact_has_protected_history(uuid) from public, anon, authenticated;
grant execute on function public.contact_has_protected_history(uuid) to service_role;

-- ---------------------------------------------------------------------------------------------------------------
-- Acesso (RLS, forma "barata": avaliada uma vez por consulta, como o resto do schema)
--   modelos, versões e envios  → permissão 'questionarios'
--   respostas, valores e aceites → permissão 'questionarios_respostas' (separada: menor acesso necessário). Só LEITURA para a sessão:
--   as respostas entram pela página pública, com o acesso do servidor; ninguém altera nem apaga pelo painel.
-- ---------------------------------------------------------------------------------------------------------------
alter table public.questionnaires enable row level security;
alter table public.questionnaire_versions enable row level security;
alter table public.questionnaire_assignments enable row level security;
alter table public.questionnaire_responses enable row level security;
alter table public.questionnaire_answers enable row level security;
alter table public.questionnaire_acceptances enable row level security;

create policy "modelos" on public.questionnaires for all
  using ((select public.is_staff()) or client_id = any (array(select public.perm_clients('questionarios'))))
  with check ((select public.is_staff()) or client_id = any (array(select public.perm_clients('questionarios'))));
create policy "ver" on public.questionnaire_versions for select
  using ((select public.is_staff()) or client_id = any (array(select public.perm_clients('questionarios'))));
create policy "criar rascunho" on public.questionnaire_versions for insert
  with check (status = 'rascunho' and ((select public.is_staff()) or client_id = any (array(select public.perm_clients('questionarios')))));
create policy "editar rascunho" on public.questionnaire_versions for update
  using (status = 'rascunho' and ((select public.is_staff()) or client_id = any (array(select public.perm_clients('questionarios')))))
  with check (status = 'rascunho' and ((select public.is_staff()) or client_id = any (array(select public.perm_clients('questionarios')))));
create policy "apagar rascunho" on public.questionnaire_versions for delete
  using (status = 'rascunho' and ((select public.is_staff()) or client_id = any (array(select public.perm_clients('questionarios')))));
create policy "envios" on public.questionnaire_assignments for all
  using ((select public.is_staff()) or client_id = any (array(select public.perm_clients('questionarios'))))
  with check ((select public.is_staff()) or client_id = any (array(select public.perm_clients('questionarios'))));
create policy "ver" on public.questionnaire_responses for select
  using ((select public.is_staff()) or client_id = any (array(select public.perm_clients('questionarios_respostas'))));
create policy "ver" on public.questionnaire_answers for select
  using ((select public.is_staff()) or client_id = any (array(select public.perm_clients('questionarios_respostas'))));
create policy "ver" on public.questionnaire_acceptances for select
  using ((select public.is_staff()) or client_id = any (array(select public.perm_clients('questionarios_respostas'))));

-- Uma empresa nunca aponta para dados de outra: as ligações destas tabelas também conferem o client_id.
select public.add_tenant_keys();
