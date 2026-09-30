-- Pedidos de escrita da IA que ainda não foram autorizados por uma pessoa de verdade (achado de segurança
-- IA-01 da Security Hardening Review: conteúdo do Cérebro não pode, por si só, virar uma ação executada).
-- A IA (painel ou MCP) só propõe; a execução depende de alguém com a permissão do módulo confirmar aqui,
-- com a empresa e a permissão conferidas de novo na hora da decisão, nunca reaproveitando a checagem do pedido.
create table public.pending_actions (
  id uuid primary key default gen_random_uuid(),
  client_id uuid not null references public.clients (id) on delete cascade,
  kind text not null check (kind in ('agendar', 'desmarcar')),
  label text not null,
  payload jsonb not null,
  requested_by text not null check (requested_by in ('mcp', 'painel')),
  requested_by_user_id uuid references auth.users (id) on delete set null,
  requested_by_name text,
  status text not null default 'pendente' check (status in ('pendente', 'aprovada', 'recusada', 'expirada', 'executada', 'falhou')),
  expires_at timestamptz not null default now() + interval '15 minutes',
  decided_by_user_id uuid references auth.users (id) on delete set null, -- sempre pelo gatilho (auth.uid()); nunca aceito de fora
  decided_by_name text, -- só para exibição (rótulo); quem decidiu de verdade, de forma auditável, é decided_by_user_id
  decided_at timestamptz,
  executed_at timestamptz,
  error text,
  created_at timestamptz not null default now()
);
create index pending_actions_client_idx on public.pending_actions (client_id, status, expires_at);

alter table public.pending_actions enable row level security;
-- Só quem tem acesso à agenda vê e decide os pedidos (são todos de agenda, hoje) — criação é sempre pelo
-- servidor (chave secreta, sem RLS), nunca por uma pessoa direto.
create policy "ver" on public.pending_actions for select using (public.has_perm(client_id, 'agenda'));
create policy "decidir" on public.pending_actions for update using (public.has_perm(client_id, 'agenda')) with check (public.has_perm(client_id, 'agenda'));

-- Defesa em profundidade da máquina de estados (Security Hardening Review, auditoria do achado IA-01):
-- a RLS acima só confere empresa e permissão — sozinha, deixaria qualquer UPDATE mudar o status para
-- qualquer valor. Este gatilho garante, no próprio banco, que só existem duas transições por decisão humana
-- (pendente → aprovada, pendente → recusada) e uma de conclusão do sistema (aprovada → executada/falhou,
-- o segundo passo que já existia em decidePendingAction) — nenhuma outra, mesmo que uma Server Action futura
-- tente um UPDATE direto sem passar pela reivindicação atômica. De quebra, "quem decidiu" nunca vem do
-- formulário/request: o gatilho sempre sobrescreve com auth.uid() da própria sessão autenticada.
create or replace function public.pending_actions_transition()
returns trigger language plpgsql as $$
begin
  if new.status = old.status then
    return new;
  end if;
  if old.status = 'pendente' and new.status in ('aprovada', 'recusada') then
    new.decided_by_user_id := auth.uid();
    new.decided_at := now();
    return new;
  end if;
  if old.status = 'aprovada' and new.status in ('executada', 'falhou') then
    return new;
  end if;
  raise exception 'Transição de status não permitida em pending_actions: % → %', old.status, new.status;
end $$;
create trigger pending_actions_transition before update of status on public.pending_actions
  for each row execute function public.pending_actions_transition();
revoke execute on function public.pending_actions_transition() from public, anon, authenticated;
