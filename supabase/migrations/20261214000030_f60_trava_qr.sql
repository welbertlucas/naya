-- F60 (parte do envio em massa no WhatsApp por QR, decisão do dono de 06/12/2026):
-- campanhas e mensagens do Radar (fila crm_tasks, kind 'mensagem_ia') que saem por um número de WhatsApp por QR (canal whatsapp_gateway)
-- respeitam um limite por dia em cada número (padrão 150, no dia do fuso da empresa). Passou do limite, a mensagem volta para a fila
-- e sai no dia seguinte; não falha e não se perde. O ritmo (no máximo 5 por número a cada rodada de 5 minutos) fica no código.
-- Só a equipe Naya (ou o servidor) muda o limite de um número: a empresa vê, mas não aumenta sozinha.
-- Respostas de atendimento, lembretes, confirmações, Máquinas e pesquisas NÃO passam por aqui.
--
-- Também corrige a fila: claim_crm_tasks só pegava tarefa criada nas últimas 24 h, então uma campanha agendada para depois de amanhã,
-- ou o resto de uma campanha adiado pelo limite diário, nunca saía. Agora as 24 h contam a partir de quando a tarefa ficou devida
-- (send_after, ou a criação quando não há send_after). Tarefas antigas sem send_after continuam de fora, como antes.

-- Limite por número (sem linha = padrão de 150 por dia).
create table public.channel_bulk_limits (
  channel_id uuid primary key references public.channels (id) on delete cascade,
  client_id uuid not null references public.clients (id) on delete cascade,
  daily_limit int not null default 150 check (daily_limit between 0 and 1000),
  updated_at timestamptz not null default now(),
  updated_by_name text
);
create index channel_bulk_limits_client_idx on public.channel_bulk_limits (client_id);
alter table public.channel_bulk_limits enable row level security;
create policy "ver" on public.channel_bulk_limits for select using (public.can_access(client_id));
create policy "equipe naya altera" on public.channel_bulk_limits for all using (public.is_staff()) with check (public.is_staff());

-- O canal do limite tem de ser da mesma empresa.
create or replace function public.channel_bulk_limits_same_client() returns trigger
language plpgsql set search_path = public as $$
begin
  if not exists (select 1 from public.channels c where c.id = new.channel_id and c.client_id = new.client_id) then
    raise exception 'O número não é desta empresa.' using errcode = '23514';
  end if;
  return new;
end $$;
create trigger channel_bulk_limits_same_client before insert or update on public.channel_bulk_limits
  for each row execute function public.channel_bulk_limits_same_client();

-- Envios em massa reservados por número e por dia (no fuso da empresa). Uma linha por tarefa: repetir a reserva não conta duas vezes.
create table public.bulk_send_slots (
  id uuid primary key default gen_random_uuid(),
  client_id uuid not null references public.clients (id) on delete cascade,
  channel_id uuid not null references public.channels (id) on delete cascade,
  crm_task_id uuid not null unique references public.crm_tasks (id) on delete cascade,
  local_day date not null,
  created_at timestamptz not null default now()
);
create index bulk_send_slots_channel_day_idx on public.bulk_send_slots (client_id, channel_id, local_day);
alter table public.bulk_send_slots enable row level security;
create policy "ver" on public.bulk_send_slots for select using (public.has_perm(client_id, 'radar'));
-- Sem política de escrita: só o servidor (service_role) reserva e libera.

-- Privilégios mínimos (o padrão do Supabase dá tudo a anon e authenticated em tabela nova); a RLS limita a escrita do limite à equipe Naya.
revoke all on public.channel_bulk_limits from public, anon, authenticated;
revoke all on public.bulk_send_slots from public, anon, authenticated;
grant select, insert, update, delete on public.channel_bulk_limits to authenticated;
grant select on public.bulk_send_slots to authenticated;

-- Reserva uma vaga de envio em massa no número. Devolve null quando reservou (ou a tarefa já tinha vaga) e, quando o limite do dia
-- acabou, o início do dia seguinte no fuso da empresa (quando a tarefa pode tentar de novo). O canal é travado durante a conta:
-- duas execuções ao mesmo tempo nunca passam do limite.
create or replace function public.reserve_bulk_send(p_client uuid, p_channel uuid, p_task uuid) returns timestamptz
language plpgsql set search_path = public as $$
declare
  tz text;
  today date;
  lim int;
  used int;
begin
  select coalesce(cl.timezone, 'America/Sao_Paulo') into tz
    from public.channels ch join public.clients cl on cl.id = ch.client_id
    where ch.id = p_channel and ch.client_id = p_client
    for update of ch;
  if not found then
    raise exception 'Número não encontrado nesta empresa.' using errcode = '23514';
  end if;
  if exists (select 1 from public.bulk_send_slots s where s.crm_task_id = p_task and s.client_id = p_client) then
    return null;
  end if;
  today := (now() at time zone tz)::date;
  select coalesce((select l.daily_limit from public.channel_bulk_limits l where l.channel_id = p_channel and l.client_id = p_client), 150) into lim;
  select count(*) into used from public.bulk_send_slots s where s.client_id = p_client and s.channel_id = p_channel and s.local_day = today;
  if used >= lim then
    return ((today + 1)::timestamp at time zone tz);
  end if;
  insert into public.bulk_send_slots (client_id, channel_id, crm_task_id, local_day) values (p_client, p_channel, p_task, today);
  return null;
end $$;
revoke all on function public.reserve_bulk_send(uuid, uuid, uuid) from public, anon, authenticated;
grant execute on function public.reserve_bulk_send(uuid, uuid, uuid) to service_role;

-- Fila: as 24 h de validade contam a partir de quando a tarefa ficou devida (mesma assinatura e mesmo resto da regra).
create or replace function public.claim_crm_tasks(batch int default 20)
returns setof public.crm_tasks
language plpgsql security definer set search_path = public as $$
begin
  return query
    update crm_tasks
    set status = 'processando', claimed_at = now()
    where id in (
      select id from crm_tasks
      where kind = 'mensagem_ia'
        and (
          (status = 'fila' and (send_after is null or send_after <= now()) and coalesce(send_after, created_at) >= now() - interval '24 hours')
          or (status = 'processando' and claimed_at < now() - interval '10 minutes')
        )
      order by created_at
      limit batch
      for update skip locked
    )
    returning *;
end;
$$;
revoke execute on function public.claim_crm_tasks(int) from public, anon, authenticated;
grant execute on function public.claim_crm_tasks(int) to service_role;

-- Toda ligação com outra tabela da empresa confere a empresa (chaves compostas _tenant).
select public.add_tenant_keys();
