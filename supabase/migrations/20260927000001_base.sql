-- Naya.ia: base do sistema.
-- Toda tabela tem client_id (a empresa) e regra de acesso (RLS) por empresa.
-- Leitura: quem é da empresa. Escrita pelo painel: quem tem a permissão do módulo.
-- Mensagens, contatos e conversas que chegam pelos canais são gravados pelo servidor (chave secreta, sem RLS).

create extension if not exists vector with schema extensions;
create extension if not exists btree_gist with schema extensions;

-- ============ Empresas, equipe e permissões ============

create table public.clients (
  id uuid primary key default gen_random_uuid(),
  slug text not null unique check (slug ~ '^[a-z0-9]+(-[a-z0-9]+)*$'),
  name text not null,
  segment text not null default 'outro',
  timezone text not null default 'America/Sao_Paulo',
  plan text not null default 'teste' check (plan in ('teste', 'essencial', 'completo')),
  daily_ai_budget_cents int not null default 200 check (daily_ai_budget_cents >= 0),
  demo boolean not null default false,
  created_at timestamptz not null default now()
);

-- Equipe Naya (implantação e suporte): enxerga todas as empresas.
create table public.naya_staff (
  user_id uuid primary key references auth.users (id) on delete cascade,
  created_at timestamptz not null default now()
);

create table public.roles (
  id uuid primary key default gen_random_uuid(),
  client_id uuid not null references public.clients (id) on delete cascade,
  name text not null,
  perms text[] not null default '{}',
  is_owner boolean not null default false,
  created_at timestamptz not null default now(),
  unique (client_id, name)
);

create table public.members (
  id uuid primary key default gen_random_uuid(),
  client_id uuid not null references public.clients (id) on delete cascade,
  user_id uuid not null references auth.users (id) on delete cascade,
  role_id uuid references public.roles (id) on delete set null,
  name text,
  created_at timestamptz not null default now(),
  unique (client_id, user_id)
);

create table public.invites (
  id uuid primary key default gen_random_uuid(),
  client_id uuid not null references public.clients (id) on delete cascade,
  role_id uuid references public.roles (id) on delete cascade,
  token text not null unique default replace(gen_random_uuid()::text, '-', ''),
  expires_at timestamptz not null default now() + interval '7 days',
  used_at timestamptz,
  created_by uuid references auth.users (id) on delete set null,
  created_at timestamptz not null default now()
);

create or replace function public.is_staff()
returns boolean language sql stable security definer set search_path = public as $$
  select exists (select 1 from naya_staff where user_id = auth.uid());
$$;

create or replace function public.can_access(target uuid)
returns boolean language sql stable security definer set search_path = public as $$
  select public.is_staff()
      or exists (select 1 from members where user_id = auth.uid() and client_id = target);
$$;

-- Permissões por módulo: conversas, clientes, agenda, cerebro, catalogo, automacoes, relatorios, equipe, configuracoes.
create or replace function public.has_perm(target uuid, perm text)
returns boolean language sql stable security definer set search_path = public as $$
  select public.is_staff()
      or exists (
        select 1 from members m join roles r on r.id = m.role_id
        where m.user_id = auth.uid() and m.client_id = target and (r.is_owner or perm = any (r.perms))
      );
$$;

create or replace function public.my_perms(target uuid)
returns text[] language sql stable security definer set search_path = public as $$
  select case
    when public.is_staff() then array['*']
    else coalesce((
      select case when r.is_owner then array['*'] else r.perms end
      from members m join roles r on r.id = m.role_id
      where m.user_id = auth.uid() and m.client_id = target
    ), '{}')
  end;
$$;

-- ============ Canais e segredos ============

create table public.channels (
  id uuid primary key default gen_random_uuid(),
  client_id uuid not null references public.clients (id) on delete cascade,
  kind text not null check (kind in ('whatsapp', 'instagram', 'messenger', 'site', 'telegram', 'discord', 'simulado')),
  name text not null,
  external_id text, -- nº do WhatsApp (phone number id), id do Instagram, nome do bot do Telegram...
  status text not null default 'desconectado' check (status in ('conectado', 'desconectado', 'erro')),
  settings jsonb not null default '{}', -- cor e logo do chat do site, sites autorizados etc.
  active boolean not null default true,
  created_at timestamptz not null default now(),
  unique (kind, external_id)
);

-- Tokens e chaves, sempre criptografados (AES-256-GCM, NAYA_SECRET). Só o servidor lê: sem regra de acesso para o painel.
create table public.secrets (
  id uuid primary key default gen_random_uuid(),
  client_id uuid not null references public.clients (id) on delete cascade,
  owner_kind text not null check (owner_kind in ('channel', 'ai', 'integration')),
  owner_id uuid,
  name text not null,
  value_enc text not null,
  updated_at timestamptz not null default now(),
  unique nulls not distinct (client_id, owner_kind, owner_id, name)
);

-- ============ IA ============

create table public.ai_settings (
  client_id uuid primary key references public.clients (id) on delete cascade,
  chat_provider text not null default 'sistema' check (chat_provider in ('sistema', 'anthropic', 'openai', 'google')),
  chat_model text,
  classify_provider text,
  classify_model text,
  transcribe_provider text,
  transcribe_model text,
  fallback text[] not null default '{}', -- ordem do plano B
  own_key boolean not null default false,
  suggestion_mode boolean not null default true, -- nas primeiras semanas a IA sugere e o dono aprova
  updated_at timestamptz not null default now()
);

create table public.ai_usage (
  id bigint generated always as identity primary key,
  client_id uuid not null references public.clients (id) on delete cascade,
  conversation_id uuid,
  task text not null check (task in ('chat', 'classify', 'transcribe', 'embed', 'summary', 'interview')),
  provider text not null,
  model text not null,
  input_tokens int not null default 0,
  output_tokens int not null default 0,
  cost_micros bigint not null default 0, -- milionésimos de dólar
  ms int,
  ok boolean not null default true,
  created_at timestamptz not null default now()
);
create index ai_usage_client_time_idx on public.ai_usage (client_id, created_at desc);

-- ============ Operação: configurações, profissionais, serviços, integrações ============

create table public.client_settings (
  client_id uuid primary key references public.clients (id) on delete cascade,
  assistant_name text not null default 'Naya',
  booking_days int[] not null default '{1,2,3,4,5,6}',
  booking_open time not null default '09:00',
  booking_close time not null default '18:00',
  booking_step int not null default 30 check (booking_step between 5 and 240),
  booking_notice_hours int not null default 2 check (booking_notice_hours >= 0),
  booking_max_days int not null default 30 check (booking_max_days between 1 and 365),
  cancel_notice_hours int not null default 24 check (cancel_notice_hours >= 0),
  quiet_start time not null default '21:00',
  quiet_end time not null default '08:00',
  summary_hour int not null default 8 check (summary_hour between 0 and 23),
  deposit_enabled boolean not null default false,
  deposit_type text not null default 'pct' check (deposit_type in ('pct', 'valor')),
  deposit_value numeric(10, 2) not null default 0,
  pix_key text,
  pix_name text,
  pix_city text,
  google_review_url text,
  updated_at timestamptz not null default now()
);

create table public.professionals (
  id uuid primary key default gen_random_uuid(),
  client_id uuid not null references public.clients (id) on delete cascade,
  name text not null,
  role text,
  calendar_id text, -- agenda do Google desta pessoa (opcional)
  active boolean not null default true,
  created_at timestamptz not null default now()
);

create table public.offerings (
  id uuid primary key default gen_random_uuid(),
  client_id uuid not null references public.clients (id) on delete cascade,
  name text not null,
  kind text not null default 'servico' check (kind in ('servico', 'consulta', 'procedimento', 'aula', 'plano', 'pacote', 'produto', 'outro')),
  description text,
  duration_min int check (duration_min between 5 and 1440),
  price numeric(10, 2) check (price >= 0),
  promo_price numeric(10, 2) check (promo_price >= 0),
  promo_until date,
  bookable boolean not null default true,
  active boolean not null default true,
  sort int not null default 0,
  created_at timestamptz not null default now()
);

create table public.professional_offerings (
  client_id uuid not null references public.clients (id) on delete cascade,
  professional_id uuid not null references public.professionals (id) on delete cascade,
  offering_id uuid not null references public.offerings (id) on delete cascade,
  primary key (professional_id, offering_id)
);

create table public.integrations (
  id uuid primary key default gen_random_uuid(),
  client_id uuid not null references public.clients (id) on delete cascade,
  kind text not null check (kind in ('google_calendar', 'evo', 'outro')),
  config jsonb not null default '{}',
  status text not null default 'desconectado' check (status in ('conectado', 'desconectado', 'erro')),
  created_at timestamptz not null default now(),
  unique (client_id, kind)
);

-- ============ Cérebro ============

create table public.brain_items (
  id uuid primary key default gen_random_uuid(),
  client_id uuid not null references public.clients (id) on delete cascade,
  layer text not null check (layer in ('identity', 'voice', 'operations', 'policy', 'limit', 'faq')),
  key text, -- pergunta do questionário (ex.: 'horarios'); nulo para FAQ
  question text,
  answer text not null default '',
  approved boolean not null default true,
  source text not null default 'manual' check (source in ('interview', 'manual', 'suggested', 'document')),
  version int not null default 1,
  updated_by uuid references auth.users (id) on delete set null,
  updated_at timestamptz not null default now(),
  created_at timestamptz not null default now()
);
create unique index brain_items_key_idx on public.brain_items (client_id, key) where key is not null;

create table public.brain_documents (
  id uuid primary key default gen_random_uuid(),
  client_id uuid not null references public.clients (id) on delete cascade,
  name text not null,
  kind text not null check (kind in ('pdf', 'link', 'texto', 'planilha', 'documento')),
  source_url text,
  path text,
  status text not null default 'pendente' check (status in ('pendente', 'pronto', 'erro')),
  error text,
  active boolean not null default true,
  created_by uuid references auth.users (id) on delete set null,
  created_at timestamptz not null default now()
);

-- Trechos para a busca: por significado (vetor de tamanho fixo para todo o sistema) e por palavras (português).
create table public.brain_chunks (
  id bigint generated always as identity primary key,
  client_id uuid not null references public.clients (id) on delete cascade,
  item_id uuid references public.brain_items (id) on delete cascade,
  document_id uuid references public.brain_documents (id) on delete cascade,
  content text not null,
  embedding extensions.vector(1536),
  fts tsvector generated always as (to_tsvector('portuguese', content)) stored,
  created_at timestamptz not null default now(),
  check ((item_id is null) <> (document_id is null))
);
create index brain_chunks_client_idx on public.brain_chunks (client_id);
create index brain_chunks_fts_idx on public.brain_chunks using gin (fts);
create index brain_chunks_embedding_idx on public.brain_chunks using hnsw (embedding extensions.vector_cosine_ops);

create table public.brain_pending (
  id uuid primary key default gen_random_uuid(),
  client_id uuid not null references public.clients (id) on delete cascade,
  kind text not null check (kind in ('sem_resposta', 'sugestao_faq')),
  question text not null,
  suggested_answer text,
  conversation_id uuid,
  status text not null default 'aberta' check (status in ('aberta', 'resolvida', 'descartada')),
  created_at timestamptz not null default now()
);

create table public.brain_history (
  id bigint generated always as identity primary key,
  client_id uuid not null references public.clients (id) on delete cascade,
  item_id uuid references public.brain_items (id) on delete set null,
  action text not null check (action in ('criou', 'alterou', 'apagou', 'desfez')),
  before jsonb,
  after jsonb,
  user_id uuid references auth.users (id) on delete set null,
  created_at timestamptz not null default now()
);

-- ============ Contatos ============

create table public.ads (
  id uuid primary key default gen_random_uuid(),
  client_id uuid not null references public.clients (id) on delete cascade,
  external_id text not null, -- id do anúncio que a Meta envia
  name text,
  created_at timestamptz not null default now(),
  unique (client_id, external_id)
);

create table public.contacts (
  id uuid primary key default gen_random_uuid(),
  client_id uuid not null references public.clients (id) on delete cascade,
  name text,
  phone text check (phone ~ '^55[1-9][0-9]{9,10}$'), -- padronizado (55 + DDD + número, com o 9)
  email text,
  source text not null default 'organico' check (source in ('anuncio', 'organico', 'indicacao', 'site', 'importado', 'outro')),
  ad_id uuid references public.ads (id) on delete set null,
  tags text[] not null default '{}',
  consent_at timestamptz, -- aceitou ser contatado
  consent_channel text,
  opted_out_at timestamptz, -- pediu para não receber mais mensagens automáticas
  last_message_at timestamptz,
  created_at timestamptz not null default now()
);
create unique index contacts_phone_idx on public.contacts (client_id, phone) where phone is not null;
create unique index contacts_email_idx on public.contacts (client_id, lower(email)) where email is not null;

-- O mesmo cliente em vários canais.
create table public.contact_identities (
  id uuid primary key default gen_random_uuid(),
  client_id uuid not null references public.clients (id) on delete cascade,
  contact_id uuid not null references public.contacts (id) on delete cascade,
  channel_kind text not null,
  external_id text not null,
  created_at timestamptz not null default now(),
  unique (client_id, channel_kind, external_id)
);

-- Fatos úteis sobre o cliente (preferências, histórico). Nunca dados de saúde. Apagáveis.
create table public.contact_memory (
  id uuid primary key default gen_random_uuid(),
  client_id uuid not null references public.clients (id) on delete cascade,
  contact_id uuid not null references public.contacts (id) on delete cascade,
  fact text not null,
  created_at timestamptz not null default now()
);

-- ============ Conversas e mensagens ============

create table public.conversations (
  id uuid primary key default gen_random_uuid(),
  client_id uuid not null references public.clients (id) on delete cascade,
  contact_id uuid not null references public.contacts (id) on delete cascade,
  channel_id uuid not null references public.channels (id) on delete cascade,
  status text not null default 'ia' check (status in ('ia', 'humano', 'encerrada')),
  assignee uuid references auth.users (id) on delete set null,
  handoff_at timestamptz, -- quando foi pedida a transferência
  summary text,
  window_expires_at timestamptz, -- janela de 24h da Meta
  human_window_expires_at timestamptz, -- janela de 7 dias para humano (Instagram/Messenger)
  last_message_at timestamptz not null default now(),
  created_at timestamptz not null default now()
);
create index conversations_client_last_idx on public.conversations (client_id, last_message_at desc);

create table public.messages (
  id bigint generated always as identity primary key,
  client_id uuid not null references public.clients (id) on delete cascade,
  conversation_id uuid not null references public.conversations (id) on delete cascade,
  channel_id uuid not null references public.channels (id) on delete cascade,
  direction text not null check (direction in ('in', 'out')),
  author text not null check (author in ('contato', 'ia', 'equipe', 'sistema')),
  author_user uuid references auth.users (id) on delete set null,
  kind text not null default 'texto' check (kind in ('texto', 'audio', 'imagem', 'botoes', 'modelo', 'arquivo')),
  body text not null default '',
  transcript text,
  media_path text,
  payload jsonb, -- botões, modelo usado etc.
  external_id text, -- id da mensagem no canal: evita gravar a mesma duas vezes
  delivery_status text not null default 'enviada' check (delivery_status in ('pendente', 'enviada', 'entregue', 'lida', 'falhou')),
  cost_micros bigint not null default 0,
  created_at timestamptz not null default now(),
  unique (channel_id, external_id)
);
create index messages_conversation_idx on public.messages (conversation_id, created_at);
create index messages_client_time_idx on public.messages (client_id, created_at desc);

-- O status de entrega nunca volta para trás (às vezes "lida" chega antes de "entregue").
create or replace function public.messages_keep_status()
returns trigger language plpgsql as $$
declare rank_of jsonb := '{"pendente":0,"enviada":1,"entregue":2,"lida":3,"falhou":4}';
begin
  if (rank_of ->> new.delivery_status)::int < (rank_of ->> old.delivery_status)::int then
    new.delivery_status := old.delivery_status;
  end if;
  return new;
end $$;
create trigger messages_keep_status before update of delivery_status on public.messages
  for each row execute function public.messages_keep_status();

-- ============ Agenda e vendas ============

create table public.appointments (
  id uuid primary key default gen_random_uuid(),
  client_id uuid not null references public.clients (id) on delete cascade,
  contact_id uuid not null references public.contacts (id) on delete cascade,
  offering_id uuid references public.offerings (id) on delete set null,
  professional_id uuid references public.professionals (id) on delete set null,
  starts_at timestamptz not null,
  ends_at timestamptz not null,
  status text not null default 'marcado' check (status in ('marcado', 'confirmado', 'compareceu', 'faltou', 'cancelado')),
  source text not null default 'ia' check (source in ('ia', 'equipe', 'online', 'importado')),
  conversation_id uuid references public.conversations (id) on delete set null,
  google_event_id text,
  notes text,
  created_at timestamptz not null default now(),
  check (ends_at > starts_at),
  -- Nunca dois atendimentos ao mesmo tempo com o mesmo profissional.
  exclude using gist (professional_id with =, tstzrange(starts_at, ends_at) with &&)
    where (status <> 'cancelado' and professional_id is not null)
);
create index appointments_client_time_idx on public.appointments (client_id, starts_at);

create table public.sales (
  id uuid primary key default gen_random_uuid(),
  client_id uuid not null references public.clients (id) on delete cascade,
  contact_id uuid references public.contacts (id) on delete set null,
  offering_id uuid references public.offerings (id) on delete set null,
  conversation_id uuid references public.conversations (id) on delete set null,
  appointment_id uuid references public.appointments (id) on delete set null,
  ad_id uuid references public.ads (id) on delete set null,
  amount numeric(12, 2) not null check (amount >= 0),
  sold_at timestamptz not null default now(),
  source text not null default 'ia' check (source in ('ia', 'equipe', 'importado')),
  created_at timestamptz not null default now()
);
create index sales_client_time_idx on public.sales (client_id, sold_at);

-- ============ Modelos, automações, NPS, avisos ============

create table public.message_templates (
  id uuid primary key default gen_random_uuid(),
  client_id uuid not null references public.clients (id) on delete cascade,
  name text not null,
  category text not null default 'utilidade' check (category in ('utilidade', 'marketing', 'autenticacao')),
  language text not null default 'pt_BR',
  body text not null,
  status text not null default 'rascunho' check (status in ('rascunho', 'em_analise', 'aprovado', 'recusado')),
  external_id text,
  created_at timestamptz not null default now(),
  unique (client_id, name)
);

create table public.automations (
  id uuid primary key default gen_random_uuid(),
  client_id uuid not null references public.clients (id) on delete cascade,
  kind text not null check (kind in ('lead_sem_agendamento', 'confirmacao', 'lembrete', 'falta', 'reativacao', 'aniversario', 'nps')),
  name text not null,
  active boolean not null default false,
  steps jsonb not null default '[]', -- [{ "after_hours": 24, "text": "...", "template_id": "..." }]
  created_at timestamptz not null default now()
);

-- Cada envio fica registrado uma vez só (o agendador pode rodar de novo sem repetir mensagem).
create table public.automation_runs (
  id uuid primary key default gen_random_uuid(),
  client_id uuid not null references public.clients (id) on delete cascade,
  automation_id uuid not null references public.automations (id) on delete cascade,
  contact_id uuid not null references public.contacts (id) on delete cascade,
  appointment_id uuid references public.appointments (id) on delete cascade,
  step int not null default 0,
  due_at timestamptz not null,
  status text not null default 'agendado' check (status in ('agendado', 'enviado', 'pulado', 'cancelado', 'falhou')),
  sent_at timestamptz,
  reason text,
  created_at timestamptz not null default now(),
  unique nulls not distinct (automation_id, contact_id, appointment_id, step)
);
create index automation_runs_due_idx on public.automation_runs (due_at) where status = 'agendado';

create table public.nps_responses (
  id uuid primary key default gen_random_uuid(),
  client_id uuid not null references public.clients (id) on delete cascade,
  contact_id uuid references public.contacts (id) on delete set null,
  conversation_id uuid references public.conversations (id) on delete set null,
  score int not null check (score between 0 and 10),
  comment text,
  created_at timestamptz not null default now()
);

-- Para onde vão o resumo das 8h e os avisos urgentes.
create table public.notification_targets (
  id uuid primary key default gen_random_uuid(),
  client_id uuid not null references public.clients (id) on delete cascade,
  user_id uuid references auth.users (id) on delete cascade,
  kind text not null check (kind in ('email', 'push')),
  address text, -- e-mail
  push_subscription jsonb, -- aparelho que recebe notificação
  daily_summary boolean not null default true,
  urgent boolean not null default true,
  created_at timestamptz not null default now(),
  check ((kind = 'email' and address is not null) or (kind = 'push' and push_subscription is not null))
);

-- ============ Uma empresa nunca aponta para dados de outra ============
-- Toda ligação entre tabelas da empresa também confere o client_id (ex.: o agendamento da empresa A
-- não pode usar um cliente da empresa B). Feito automaticamente para todas as ligações existentes;
-- o teste de isolamento falha se uma tabela nova esquecer disso.

create or replace function public.add_tenant_keys()
returns void language plpgsql as $$
declare r record;
begin
  for r in
    select distinct pc.relname as parent
    from pg_constraint c
    join pg_class pc on pc.oid = c.confrelid
    where c.contype = 'f' and c.connamespace = 'public'::regnamespace and array_length(c.conkey, 1) = 1
      and exists (select 1 from pg_attribute where attrelid = c.conrelid and attname = 'client_id' and not attisdropped)
      and exists (select 1 from pg_attribute where attrelid = c.confrelid and attname = 'client_id' and not attisdropped)
      and not exists (select 1 from pg_constraint u where u.conrelid = c.confrelid and u.conname = pc.relname || '_tenant_key')
  loop
    execute format('alter table public.%I add constraint %I unique (client_id, id)', r.parent, r.parent || '_tenant_key');
  end loop;
  for r in
    select cc.relname as child, pc.relname as parent, att.attname as col, c.conname
    from pg_constraint c
    join pg_class cc on cc.oid = c.conrelid
    join pg_class pc on pc.oid = c.confrelid
    join pg_attribute att on att.attrelid = c.conrelid and att.attnum = c.conkey[1]
    where c.contype = 'f' and c.connamespace = 'public'::regnamespace and array_length(c.conkey, 1) = 1
      and att.attname <> 'client_id'
      and exists (select 1 from pg_attribute where attrelid = c.conrelid and attname = 'client_id' and not attisdropped)
      and exists (select 1 from pg_attribute where attrelid = c.confrelid and attname = 'client_id' and not attisdropped)
      and not exists (select 1 from pg_constraint t where t.conrelid = c.conrelid and t.conname = c.conname || '_tenant')
  loop
    execute format('alter table public.%I add constraint %I foreign key (client_id, %I) references public.%I (client_id, id)',
      r.child, r.conname || '_tenant', r.col, r.parent);
  end loop;
end $$;
select public.add_tenant_keys();

-- ============ Regras de acesso ============

alter table public.clients enable row level security;
alter table public.naya_staff enable row level security;
alter table public.roles enable row level security;
alter table public.members enable row level security;
alter table public.invites enable row level security;
alter table public.channels enable row level security;
alter table public.secrets enable row level security;
alter table public.ai_settings enable row level security;
alter table public.ai_usage enable row level security;
alter table public.client_settings enable row level security;
alter table public.professionals enable row level security;
alter table public.offerings enable row level security;
alter table public.professional_offerings enable row level security;
alter table public.integrations enable row level security;
alter table public.brain_items enable row level security;
alter table public.brain_documents enable row level security;
alter table public.brain_chunks enable row level security;
alter table public.brain_pending enable row level security;
alter table public.brain_history enable row level security;
alter table public.ads enable row level security;
alter table public.contacts enable row level security;
alter table public.contact_identities enable row level security;
alter table public.contact_memory enable row level security;
alter table public.conversations enable row level security;
alter table public.messages enable row level security;
alter table public.appointments enable row level security;
alter table public.sales enable row level security;
alter table public.message_templates enable row level security;
alter table public.automations enable row level security;
alter table public.automation_runs enable row level security;
alter table public.nps_responses enable row level security;
alter table public.notification_targets enable row level security;

-- Segredos: nenhuma regra = ninguém do painel lê (só o servidor, com a chave secreta).
revoke all on public.secrets from anon, authenticated;

create policy "ver empresa" on public.clients for select using (public.can_access(id));
create policy "equipe naya gerencia empresas" on public.clients for all using (public.is_staff()) with check (public.is_staff());
create policy "equipe naya se vê" on public.naya_staff for select using (user_id = auth.uid());

create policy "ver perfis" on public.roles for select using (public.can_access(client_id));
create policy "gerenciar perfis" on public.roles for all using (public.has_perm(client_id, 'equipe')) with check (public.has_perm(client_id, 'equipe'));
create policy "ver equipe" on public.members for select using (user_id = auth.uid() or public.can_access(client_id));
create policy "gerenciar equipe" on public.members for all using (public.has_perm(client_id, 'equipe')) with check (public.has_perm(client_id, 'equipe'));
create policy "gerenciar convites" on public.invites for all using (public.has_perm(client_id, 'equipe')) with check (public.has_perm(client_id, 'equipe'));

-- Tabelas de leitura para toda a empresa e escrita por módulo.
do $$
declare t record;
begin
  for t in select * from (values
    ('channels', 'configuracoes'), ('client_settings', 'configuracoes'), ('integrations', 'configuracoes'),
    ('professionals', 'catalogo'), ('offerings', 'catalogo'), ('professional_offerings', 'catalogo'),
    ('brain_items', 'cerebro'), ('brain_documents', 'cerebro'), ('brain_pending', 'cerebro'),
    ('ads', 'relatorios'),
    ('contacts', 'clientes'), ('contact_identities', 'clientes'), ('contact_memory', 'clientes'),
    ('conversations', 'conversas'), ('messages', 'conversas'),
    ('appointments', 'agenda'), ('sales', 'clientes'), ('nps_responses', 'clientes'),
    ('message_templates', 'automacoes'), ('automations', 'automacoes')
  ) as x(tbl, perm) loop
    execute format('create policy "ver" on public.%I for select using (public.can_access(client_id))', t.tbl);
    execute format('create policy "alterar" on public.%I for all using (public.has_perm(client_id, %L)) with check (public.has_perm(client_id, %L))', t.tbl, t.perm, t.perm);
  end loop;
end $$;

-- Só leitura pelo painel (gravadas pelo servidor).
create policy "ver" on public.brain_chunks for select using (public.can_access(client_id));
create policy "ver" on public.brain_history for select using (public.can_access(client_id));
create policy "ver" on public.automation_runs for select using (public.can_access(client_id));
create policy "ver" on public.ai_usage for select using (public.has_perm(client_id, 'configuracoes'));
create policy "ver" on public.ai_settings for select using (public.has_perm(client_id, 'configuracoes'));
create policy "alterar" on public.ai_settings for all using (public.has_perm(client_id, 'configuracoes')) with check (public.has_perm(client_id, 'configuracoes'));

-- Avisos: cada pessoa cuida dos próprios; quem gerencia a equipe vê os da empresa.
create policy "ver" on public.notification_targets for select using (user_id = auth.uid() or public.has_perm(client_id, 'equipe'));
create policy "alterar" on public.notification_targets for all
  using (public.can_access(client_id) and (user_id = auth.uid() or public.has_perm(client_id, 'equipe')))
  with check (public.can_access(client_id) and (user_id = auth.uid() or public.has_perm(client_id, 'equipe')));

-- Toda empresa nova ganha o perfil de dono, os perfis sugeridos, as configurações e a IA no modo sistema.
create or replace function public.clients_defaults()
returns trigger language plpgsql security definer set search_path = public as $$
begin
  insert into roles (client_id, name, perms, is_owner) values
    (new.id, 'Dono', '{}', true),
    (new.id, 'Gerente', '{conversas,clientes,agenda,cerebro,catalogo,automacoes,relatorios,equipe}', false),
    (new.id, 'Atendente', '{conversas,clientes,agenda}', false),
    (new.id, 'Recepção', '{conversas,agenda}', false);
  insert into client_settings (client_id) values (new.id);
  insert into ai_settings (client_id) values (new.id);
  return new;
end $$;
create trigger clients_defaults after insert on public.clients for each row execute function public.clients_defaults();

-- Funções internas não ficam disponíveis para o painel nem para visitantes.
revoke execute on function public.add_tenant_keys() from public, anon, authenticated;
revoke execute on function public.clients_defaults() from public, anon, authenticated;
revoke execute on function public.messages_keep_status() from public, anon, authenticated;
