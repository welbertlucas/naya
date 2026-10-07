-- F44 (Fatia 1): gateway_instances = fonte da verdade da instância do WhatsApp pelo gateway (uma instância por canal).
-- Guarda só o que identifica e o estado. NÃO guarda QR, chave global do gateway nem token da instância:
-- a credencial da instância continua cifrada em public.secrets (owner_kind 'channel', name 'bot_token').
-- Leitura: quem tem a permissão 'configuracoes' (e a equipe Naya). Escrita: só o servidor (service_role).
--
-- REVERSÃO: drop table public.gateway_instances;

create table public.gateway_instances (
  id uuid primary key default gen_random_uuid(),
  client_id uuid not null references public.clients (id) on delete cascade,
  channel_id uuid not null unique references public.channels (id) on delete cascade, -- uma instância por canal
  driver text not null default 'evolution' check (driver in ('evolution')),
  instance_name text not null check (instance_name ~ '^[A-Za-z0-9_-]{1,64}$'),
  status text not null default 'desconectado' check (status in ('desconectado', 'aguardando_qr', 'conectado', 'erro')),
  connected_at timestamptz,
  created_at timestamptz not null default now()
);
create unique index gateway_instances_driver_name_idx on public.gateway_instances (driver, instance_name);
create index gateway_instances_client_idx on public.gateway_instances (client_id);

alter table public.gateway_instances enable row level security;
create policy "ver" on public.gateway_instances for select
  using ((select public.is_staff()) or client_id = any (array(select public.perm_clients('configuracoes'))));

revoke all on public.gateway_instances from public, anon, authenticated;
grant select on public.gateway_instances to authenticated;
grant select, insert, update, delete on public.gateway_instances to service_role;

select public.add_tenant_keys();
