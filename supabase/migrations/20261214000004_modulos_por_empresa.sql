-- Módulos por empresa (direito comercial): FUNDAÇÃO. Esta migration só cria estado, auditoria e funções de consulta; nada no app a usa ainda.
--
-- Regras:
--  * Acesso efetivo (no futuro) = membro da empresa + permissão da área + módulo habilitado.
--  * Linha ausente em client_modules = módulo habilitado (esquecer de cadastrar nunca tranca ninguém).
--  * clients.module_enforcement liga a regra por empresa: off (nada bloqueia), shadow (nada bloqueia; o bloqueio hipotético é
--    registrado em client_module_events) e on (bloqueia módulo desabilitado ou vencido).
--  * valid_until nulo = sem vencimento; valid_until <= now() = vencido. O vencimento não muda o status gravado, não apaga nada
--    e não cancela tarefas: só conta como "desligado" quando a empresa está em enforcement = on.
--  * Desativar é suspensão lógica: nenhuma tabela de negócio é tocada.
--
-- Quem pode chamar o quê (a distinção NÃO depende de auth.uid() ser nulo; depende dos privilégios de execução):
--  * Funções internas (module_state, module_allowed, module_gate): só service_role (e o dono das funções, que é quem executa os
--    gatilhos SECURITY DEFINER e o pg_cron). Decidem a disponibilidade efetiva de qualquer empresa.
--  * Funções do app (can_use_module, disabled_modules): só authenticated. Respondem apenas sobre empresas das quais a pessoa é
--    membro (ou à equipe Naya); para qualquer outra empresa devolvem sempre "não" / lista vazia, sem revelar o estado.

alter table public.clients
  add column module_enforcement text not null default 'off' check (module_enforcement in ('off', 'shadow', 'on'));

create table public.client_modules (
  client_id uuid not null references public.clients (id) on delete cascade,
  module_key text not null check (module_key ~ '^[a-z][a-z0-9_]{1,40}$'),
  status text not null default 'enabled' check (status in ('enabled', 'disabled')),
  source text not null default 'override' check (source in ('plan', 'addon', 'override')),
  valid_until timestamptz,
  updated_by uuid references auth.users (id) on delete set null,
  updated_at timestamptz not null default now(),
  primary key (client_id, module_key)
);

-- Histórico: quem ligou/desligou/alterou o vencimento e, em enforcement = shadow, os bloqueios hipotéticos.
-- Quem escreve é só o servidor (gatilho de auditoria e module_gate); nenhum papel do app tem INSERT/UPDATE/DELETE aqui.
create table public.client_module_events (
  id uuid primary key default gen_random_uuid(),
  client_id uuid not null references public.clients (id) on delete cascade,
  module_key text not null,
  action text not null check (action in ('disabled', 'enabled', 'validity_changed', 'shadow_block', 'reconciled')),
  reason text,
  by_user uuid references auth.users (id) on delete set null,
  summary jsonb not null default '{}'::jsonb,
  created_at timestamptz not null default now()
);
create index client_module_events_client_idx on public.client_module_events (client_id, created_at desc);

alter table public.client_modules enable row level security;
alter table public.client_module_events enable row level security;

-- Todo membro lê o estado dos módulos da própria empresa (o menu precisa); só a equipe Naya altera.
create policy "ver" on public.client_modules for select using ((select public.is_staff()) or client_id = any (array(select public.access_clients())));
create policy "equipe naya altera" on public.client_modules for all using ((select public.is_staff())) with check ((select public.is_staff()));
-- Histórico: equipe Naya e quem tem Configurações leem (como export_log). Sem policy de escrita.
create policy "ver" on public.client_module_events for select using ((select public.is_staff()) or client_id = any (array(select public.perm_clients('configuracoes'))));

-- Privilégios mínimos (o padrão do Supabase dá TUDO, inclusive TRUNCATE, a anon e authenticated em tabela nova).
revoke all on public.client_modules from public, anon, authenticated;
revoke all on public.client_module_events from public, anon, authenticated;
grant select, insert, update, delete on public.client_modules to authenticated;   -- a RLS limita a escrita à equipe Naya
grant select on public.client_module_events to authenticated;                     -- escrita só pelo servidor

-- Carimba updated_at/updated_by e audita: desligar/ligar e mudança de vencimento viram evento, qualquer que seja o caminho da escrita.
create or replace function public.client_modules_audit()
returns trigger language plpgsql security definer set search_path = public as $$
begin
  new.updated_at := now();
  new.updated_by := coalesce(auth.uid(), new.updated_by);
  if tg_op = 'INSERT' then
    if new.status = 'disabled' then
      insert into client_module_events (client_id, module_key, action, by_user) values (new.client_id, new.module_key, 'disabled', auth.uid());
    end if;
  elsif old.status is distinct from new.status then
    insert into client_module_events (client_id, module_key, action, by_user)
      values (new.client_id, new.module_key, case new.status when 'disabled' then 'disabled' else 'enabled' end, auth.uid());
  elsif old.valid_until is distinct from new.valid_until then
    insert into client_module_events (client_id, module_key, action, by_user, summary)
      values (new.client_id, new.module_key, 'validity_changed', auth.uid(), jsonb_build_object('from', old.valid_until, 'to', new.valid_until));
  end if;
  return new;
end;
$$;
create trigger client_modules_audit before insert or update on public.client_modules for each row execute function public.client_modules_audit();

-- Empresa nova nasce com a Agenda habilitada (cada módulo novo acrescenta a própria linha aqui e na carga abaixo).
create or replace function public.client_modules_defaults()
returns trigger language plpgsql security definer set search_path = public as $$
begin
  insert into client_modules (client_id, module_key) values (new.id, 'agenda') on conflict do nothing;
  return new;
end;
$$;
create trigger client_modules_defaults after insert on public.clients for each row execute function public.client_modules_defaults();

-- Carga das empresas existentes: tudo habilitado, nada muda para ninguém.
insert into public.client_modules (client_id, module_key) select id, 'agenda' from public.clients on conflict do nothing;

-- ===== Decisão de disponibilidade (INTERNA) =====
-- 'allowed' | 'blocked' | 'shadow_blocked'. Pura: lê o estado e o enforcement da empresa; não olha quem chama.
create or replace function public.module_state(target uuid, key text)
returns text language sql stable security definer set search_path = public as $$
  select case
    when c.id is null or c.module_enforcement = 'off' then 'allowed'
    when m.client_id is null or (m.status = 'enabled' and (m.valid_until is null or m.valid_until > now())) then 'allowed'
    when c.module_enforcement = 'shadow' then 'shadow_blocked'
    else 'blocked'
  end
  from (select 1) x
  left join clients c on c.id = target
  left join client_modules m on m.client_id = c.id and m.module_key = key;
$$;

-- Para gatilhos e workers: o módulo vale para a empresa? (off e shadow nunca bloqueiam.)
create or replace function public.module_allowed(target uuid, key text)
returns boolean language sql stable security definer set search_path = public as $$
  select public.module_state(target, key) <> 'blocked';
$$;

-- Igual a module_allowed, mas em enforcement = shadow REGISTRA o bloqueio hipotético (no máximo 1 por empresa, módulo e contexto a cada hora).
-- É a única função desta família que escreve; por isso é VOLATILE e separada. "context" diz quem perguntou (ex.: 'trigger:appointments_lembrete').
create or replace function public.module_gate(target uuid, key text, context text default null)
returns boolean language plpgsql volatile security definer set search_path = public as $$
declare
  s text := public.module_state(target, key);
  ctx text := left(coalesce(context, ''), 120);
begin
  if s = 'shadow_blocked' then
    insert into client_module_events (client_id, module_key, action, reason, summary)
    select target, key, 'shadow_block', nullif(ctx, ''), jsonb_build_object('state', s)
    where not exists (
      select 1 from client_module_events e
      where e.client_id = target and e.module_key = key and e.action = 'shadow_block'
        and e.reason is not distinct from nullif(ctx, '') and e.created_at > now() - interval '1 hour'
    );
  end if;
  return s <> 'blocked';
end;
$$;

-- ===== Consulta pelo app (sessão do usuário) =====
-- Membro da empresa ou equipe Naya: a mesma decisão de module_allowed. Qualquer outra pessoa: sempre false (nunca revela o estado de empresa alheia).
create or replace function public.can_use_module(target uuid, key text)
returns boolean language sql stable security definer set search_path = public as $$
  select coalesce((select public.is_staff()) or target in (select public.access_clients()), false) and public.module_allowed(target, key);
$$;

-- Módulos desligados (status desabilitado ou vencido) das empresas da pessoa. Lista crua: não aplica o enforcement (o app lê clients.module_enforcement).
-- Quem não é membro (nem equipe Naya) recebe lista vazia, igual a uma empresa sem nenhum módulo desligado.
create or replace function public.disabled_modules(target uuid)
returns text[] language sql stable security definer set search_path = public as $$
  select coalesce(array_agg(m.module_key order by m.module_key), '{}')
  from client_modules m
  where m.client_id = target
    and (m.status = 'disabled' or (m.valid_until is not null and m.valid_until <= now()))
    and coalesce((select public.is_staff()) or target in (select public.access_clients()), false);
$$;

-- Privilégios de execução (padrão da F03: nada para PUBLIC e anon).
revoke execute on function public.client_modules_audit() from public, anon, authenticated;
revoke execute on function public.client_modules_defaults() from public, anon, authenticated;
grant execute on function public.client_modules_audit() to service_role;
grant execute on function public.client_modules_defaults() to service_role;

revoke execute on function public.module_state(uuid, text) from public, anon, authenticated;
revoke execute on function public.module_allowed(uuid, text) from public, anon, authenticated;
revoke execute on function public.module_gate(uuid, text, text) from public, anon, authenticated;
grant execute on function public.module_state(uuid, text) to service_role;
grant execute on function public.module_allowed(uuid, text) to service_role;
grant execute on function public.module_gate(uuid, text, text) to service_role;

-- Só authenticated: o servidor (service_role) não tem auth.uid(), então estas respostas seriam sempre "não"/lista vazia, e uma lista vazia
-- lida como "nenhum módulo desligado" seria fail-open. O servidor usa module_allowed/module_gate (acima) ou lê as tabelas direto.
revoke execute on function public.can_use_module(uuid, text) from public, anon, service_role;
revoke execute on function public.disabled_modules(uuid) from public, anon, service_role;
grant execute on function public.can_use_module(uuid, text) to authenticated;
grant execute on function public.disabled_modules(uuid) to authenticated;
