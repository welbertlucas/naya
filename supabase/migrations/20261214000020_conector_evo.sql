-- Conector EVO (W12), parte E-b (docs/DESENHO_CONECTOR_EVO.md, decisões E1 a E14 aprovadas em 27/10/2026): uma vez por dia a Naya LÊ a API do EVO da academia
-- (só consulta) e transforma as dívidas abertas em avisos cobranca.falhou da fatia 1, que entram na lista de cobrança da parte 2a. Nenhuma mensagem é enviada aqui.
--   integration_endpoints.kind: 'webhook' (o sistema do cliente avisa, fatia 1) ou 'evo' (a Naya busca no EVO). Integração do tipo evo não aceita aviso pelo endereço.
--   evo_connectors: a configuração e o estado da rodada diária (data de início, link de reserva, contadores de requisições, desligado por quê).
--   evo_members: o espelho diário MÍNIMO dos alunos (E12): só o que algum gatilho usa. Nenhum telefone, documento, e-mail ou endereço fica aqui.
-- O DNS e o token do EVO ficam cifrados em secrets (owner_kind 'integration', owner_id = a integração, nomes evo_dns e evo_token).
-- Quem lê: equipe Naya e quem tem a permissão configuracoes. Quem escreve: SÓ o servidor.
-- Rollback: supabase/rollbacks/20261214000020_conector_evo.down.sql

alter table public.integration_endpoints add column kind text not null default 'webhook' check (kind in ('webhook', 'evo'));

create table public.evo_connectors (
  id uuid primary key default gen_random_uuid(),
  client_id uuid not null references public.clients (id) on delete cascade,
  endpoint_id uuid not null unique references public.integration_endpoints (id) on delete cascade,
  branch_id int check (branch_id is null or branch_id > 0),
  start_date date not null, -- E4: só dívidas com vencimento a partir desta data
  fallback_link text check (fallback_link is null or (fallback_link ~ '^https://[^\s]+$' and char_length(fallback_link) <= 500)), -- E11: reserva, se o debtors não trouxer link
  run_hour smallint not null default 7 check (run_hour between 0 and 23), -- E8
  status text not null default 'ativo' check (status in ('ativo', 'desligado')),
  off_reason text check (off_reason is null or char_length(off_reason) <= 300),
  last_run_date date,      -- dia (no fuso da empresa) da última rodada completa
  attempts_date date,
  attempts smallint not null default 0 check (attempts >= 0),
  last_attempt_at timestamptz,
  last_ok_at timestamptz,
  last_error text check (last_error is null or char_length(last_error) <= 300),
  last_result jsonb check (last_result is null or (jsonb_typeof(last_result) = 'object' and octet_length(last_result::text) <= 4000)),
  req_day_date date,
  req_day int not null default 0 check (req_day >= 0),
  req_month text check (req_month is null or req_month ~ '^[0-9]{4}-[0-9]{2}$'),
  req_month_count int not null default 0 check (req_month_count >= 0),
  mirror_skip int not null default 0 check (mirror_skip >= 0), -- onde a volta do espelho parou
  created_by uuid references auth.users (id) on delete set null,
  created_at timestamptz not null default now()
);
create index evo_connectors_client_idx on public.evo_connectors (client_id);

create table public.evo_members (
  client_id uuid not null references public.clients (id) on delete cascade,
  connector_id uuid not null references public.evo_connectors (id) on delete cascade,
  member_id int not null check (member_id > 0),
  contact_id uuid references public.contacts (id) on delete cascade, -- só quem já é contato da Naya (devedor criado pela E6 ou contato existente)
  active boolean,
  birth_md text check (birth_md is null or birth_md ~ '^(0[1-9]|1[0-2])-(0[1-9]|[12][0-9]|3[01])$'), -- mês-dia, sem o ano
  last_access_date date,
  membership_name text check (membership_name is null or char_length(membership_name) <= 120),
  membership_start date,
  membership_end date,
  membership_status text check (membership_status is null or char_length(membership_status) <= 40),
  signed_terms boolean,
  updated_at timestamptz not null default now(),
  primary key (connector_id, member_id)
);
create index evo_members_client_idx on public.evo_members (client_id);
create index evo_members_contact_idx on public.evo_members (contact_id) where contact_id is not null;

alter table public.evo_connectors enable row level security;
alter table public.evo_members enable row level security;

create policy "ver" on public.evo_connectors for select to authenticated
  using ((select is_staff()) or client_id = any (array(select perm_clients('configuracoes'))));
create policy "ver" on public.evo_members for select to authenticated
  using ((select is_staff()) or client_id = any (array(select perm_clients('configuracoes'))));

-- Convenção do projeto: toda ligação entre tabelas da empresa também confere o client_id.
select public.add_tenant_keys();
