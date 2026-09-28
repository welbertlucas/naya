-- Conector MCP: o Claude ou o ChatGPT de cada pessoa da equipe conversa direto com a Naya.
-- Cada pessoa gera o próprio endereço secreto; o banco guarda só o hash. Criar é pelo servidor.
create table public.mcp_tokens (
  id uuid primary key default gen_random_uuid(),
  client_id uuid not null references public.clients (id) on delete cascade,
  user_id uuid not null references auth.users (id) on delete cascade,
  user_name text,
  name text not null,
  token_hash text not null unique,
  created_at timestamptz not null default now(),
  last_used_at timestamptz,
  revoked_at timestamptz
);
create index mcp_tokens_client_idx on public.mcp_tokens (client_id);
alter table public.mcp_tokens enable row level security;
-- Cada um vê e revoga os próprios endereços; quem cuida dos usuários vê e revoga os de toda a equipe.
create policy "ver conexões" on public.mcp_tokens for select
  using (public.can_access(client_id) and (user_id = auth.uid() or public.has_perm(client_id, 'equipe')));
create policy "revogar conexões" on public.mcp_tokens for update
  using (public.can_access(client_id) and (user_id = auth.uid() or public.has_perm(client_id, 'equipe')))
  with check (public.can_access(client_id) and (user_id = auth.uid() or public.has_perm(client_id, 'equipe')));

-- Sugestões do relatório escritas pela IA (começa desligado, sem custo).
alter table public.ai_settings
  add column if not exists report_ai boolean not null default false;

alter table public.ai_usage
  drop constraint if exists ai_usage_task_check,
  add constraint ai_usage_task_check check (task in ('chat', 'assistant', 'report', 'classify', 'transcribe', 'embed', 'summary', 'interview'));
