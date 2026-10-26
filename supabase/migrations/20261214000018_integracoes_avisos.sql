-- Gatilho por webhook, fatia 1 (docs/DESENHO_GATILHO_WEBHOOK.md): o sistema do cliente avisa a Naya (cobrança falhou, checkout não concluído...) por um endereço próprio de cada
-- integração. Esta fatia só RECEBE, valida e REGISTRA o aviso: não envia mensagem nenhuma. Duas tabelas:
--   integration_endpoints: uma integração da empresa (nome, situação, limite por minuto, domínios de link permitidos). A chave de assinatura fica cifrada em public.secrets
--     (owner_kind = 'integration'), nunca aqui;
--   integration_events: cada aviso recebido (tipo, identificador único do aviso, situação, motivo, contato achado, conteúdo).
-- Quem lê: a equipe Naya e quem tem a permissão configuracoes. Quem escreve: SÓ o servidor (service_role), depois de conferir a assinatura e as regras no código. NÃO há policy de
-- INSERT, UPDATE nem DELETE para authenticated, de propósito (ninguém grava aviso falso pela API nem muda a chave).
-- O telefone do aviso NÃO é guardado inteiro: só os 4 últimos dígitos (contact_phone_tail) e, se o número é de um contato conhecido, a ligação com ele (contact_id).
-- Rollback: supabase/rollbacks/20261214000018_integracoes_avisos.down.sql

create table public.integration_endpoints (
  id uuid primary key default gen_random_uuid(),
  client_id uuid not null references public.clients (id) on delete cascade,
  name text not null check (char_length(btrim(name)) between 2 and 80),
  status text not null default 'ativa' check (status in ('ativa', 'pausada')),
  per_minute int not null default 30 check (per_minute between 1 and 600),
  link_domains text[] not null default '{}' check (cardinality(link_domains) <= 20),
  created_by uuid references auth.users (id) on delete set null,
  created_at timestamptz not null default now(),
  rotated_at timestamptz,
  last_event_at timestamptz
);
create index integration_endpoints_client_idx on public.integration_endpoints (client_id, created_at);

create table public.integration_events (
  id uuid primary key default gen_random_uuid(),
  client_id uuid not null references public.clients (id) on delete cascade,
  endpoint_id uuid not null references public.integration_endpoints (id) on delete cascade,
  external_id text not null check (char_length(external_id) between 1 and 100),
  event_type text not null check (event_type in ('cobranca.falhou', 'checkout.abandonado', 'aviso.personalizado')),
  is_test boolean not null default false,
  status text not null default 'registrado' check (status in ('registrado', 'contato_desconhecido', 'contato_descadastrado', 'recusado')),
  reason text check (reason is null or char_length(reason) <= 300),
  contact_id uuid references public.contacts (id) on delete set null,
  contact_phone_tail text check (contact_phone_tail is null or contact_phone_tail ~ '^[0-9]{4}$'),
  payload jsonb not null check (jsonb_typeof(payload) = 'object' and octet_length(payload::text) <= 16000),
  received_at timestamptz not null default now()
);
-- O mesmo aviso (identificador) por integração, uma vez só: reenvio do sistema do cliente não vira dois avisos.
create unique index integration_events_unico_idx on public.integration_events (endpoint_id, external_id);
create index integration_events_client_idx on public.integration_events (client_id, received_at desc);
create index integration_events_endpoint_idx on public.integration_events (endpoint_id, received_at desc);

alter table public.integration_endpoints enable row level security;
alter table public.integration_events enable row level security;

create policy "ver" on public.integration_endpoints for select to authenticated
  using ((select is_staff()) or client_id = any (array(select perm_clients('configuracoes'))));
create policy "ver" on public.integration_events for select to authenticated
  using ((select is_staff()) or client_id = any (array(select perm_clients('configuracoes'))));

-- Convenção do projeto: toda ligação entre tabelas da empresa também confere o client_id (o aviso só aponta para integração e contato da MESMA empresa).
select public.add_tenant_keys();
