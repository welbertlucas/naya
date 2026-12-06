-- Ritmo das respostas no WhatsApp por QR (decisão do dono de 06/12/2026, pensando em academia que inaugura e recebe muitas mensagens):
-- além de juntar mensagens seguidas (6 s) e do atraso variável (3 a 8 s), que ficam no código, cada número QR responde no máximo
-- 20 vezes por minuto. Passou disso, a resposta espera a vez por alguns segundos; se ainda não couber, sai do mesmo jeito (nunca se perde).
-- A conta fica aqui, com o número travado durante a conta, para respostas ao mesmo tempo não passarem do teto.
-- Só o servidor usa: RLS ligada e nenhuma política (a empresa não lê nem grava). Linhas com mais de 10 minutos são apagadas a cada reserva.

create table public.reply_send_slots (
  id uuid primary key default gen_random_uuid(),
  client_id uuid not null references public.clients (id) on delete cascade,
  channel_id uuid not null references public.channels (id) on delete cascade,
  created_at timestamptz not null default now()
);
create index reply_send_slots_channel_idx on public.reply_send_slots (client_id, channel_id, created_at);
alter table public.reply_send_slots enable row level security;
revoke all on public.reply_send_slots from public, anon, authenticated;

-- Reserva uma vez de resposta no número. true = pode mandar agora; false = o número já mandou p_limit respostas no último minuto.
create or replace function public.reserve_reply_slot(p_client uuid, p_channel uuid, p_limit int) returns boolean
language plpgsql set search_path = public as $$
declare
  used int;
begin
  perform 1 from public.channels ch where ch.id = p_channel and ch.client_id = p_client for update;
  if not found then
    raise exception 'Número não encontrado nesta empresa.' using errcode = '23514';
  end if;
  delete from public.reply_send_slots s where s.client_id = p_client and s.channel_id = p_channel and s.created_at < now() - interval '10 minutes';
  select count(*) into used from public.reply_send_slots s
    where s.client_id = p_client and s.channel_id = p_channel and s.created_at > now() - interval '1 minute';
  if used >= greatest(p_limit, 1) then
    return false;
  end if;
  insert into public.reply_send_slots (client_id, channel_id) values (p_client, p_channel);
  return true;
end $$;
revoke all on function public.reserve_reply_slot(uuid, uuid, int) from public, anon, authenticated;
grant execute on function public.reserve_reply_slot(uuid, uuid, int) to service_role;

-- Toda ligação com outra tabela da empresa confere a empresa (chaves compostas _tenant).
select public.add_tenant_keys();
