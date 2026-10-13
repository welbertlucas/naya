-- F10: mensagem recebida que NÃO chegou a ser gravada (falha antes do insert em messages: contato, conversa, mídia ou o próprio insert) não pode sumir em silêncio.
-- O núcleo (handleInbound) guarda aqui o payload da mensagem e o worker de automações reprocessa com espera crescente (1, 5, 15, 30 e 60 min; até 5 tentativas e 6 h).
-- O reprocesso é seguro: messages tem id externo único por canal, então uma mensagem que acabou sendo gravada vira "repetida" e só encerra a pendência.
-- Só service_role (RLS ligada e nenhuma policy). O texto da mensagem é limpo (payload '{}') quando a pendência é resolvida.
create table if not exists public.inbound_failures (
  id uuid primary key default gen_random_uuid(),
  client_id uuid not null references public.clients(id) on delete cascade,
  channel_id uuid not null references public.channels(id) on delete cascade,
  external_id text not null,
  payload jsonb not null,
  error text,
  status text not null default 'pendente' check (status in ('pendente', 'resolvida', 'desistiu')),
  attempts int not null default 0,
  next_try_at timestamptz not null default now(),
  created_at timestamptz not null default now(),
  resolved_at timestamptz,
  unique (channel_id, external_id)
);
create index if not exists inbound_failures_fila on public.inbound_failures (status, next_try_at);
alter table public.inbound_failures enable row level security;
