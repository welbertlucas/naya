-- Relatório "fora do horário" segue o horário por dia da semana e os feriados (tabelas da migração 20261214000001).
-- Mesma assinatura e mesmo retorno de antes (create or replace); só muda o critério de "fora do horário".
-- Sem nenhuma linha em business_hours/business_exceptions o critério é exatamente o anterior (dias e horas únicos de client_settings).
--
-- Para cada mensagem recebida, no fuso America/Sao_Paulo (o mesmo de antes), vale a primeira regra que se aplica:
--   1. data especial do dia: 'fechado' = fora; 'horario_especial' = dentro só entre open_time e close_time;
--   2. horários por dia da semana (se a empresa tem algum): dia sem linha ou fechado = fora; senão dentro entre open_time e close_time;
--   3. horário único de client_settings (booking_days, booking_open, booking_close).
-- Conta o FUNCIONAMENTO da empresa (open_time/close_time), não a janela de agendamento: é o horário em que alguém atende.
create or replace function public.after_hours(target uuid, date_from timestamptz, date_to timestamptz)
returns jsonb language sql stable set search_path = public as $$
  with s as (select booking_days, booking_open, booking_close from client_settings where client_id = target),
  weekly as (select exists (select 1 from business_hours where client_id = target) as on_),
  ins as (
    select m.created_at at time zone 'America/Sao_Paulo' as local,
      (select n.author from messages n where n.conversation_id = m.conversation_id and n.direction = 'out' and n.author in ('ia', 'equipe') and n.created_at >= m.created_at order by n.created_at limit 1) as replied_by,
      (select extract(epoch from min(n.created_at) - m.created_at) from messages n where n.conversation_id = m.conversation_id and n.direction = 'out' and n.author = 'ia' and n.created_at >= m.created_at) as ai_s
    from messages m where m.client_id = target and m.direction = 'in' and m.created_at >= date_from and m.created_at < date_to
  ),
  off as (
    select ins.* from ins
    cross join s
    cross join weekly w
    left join business_exceptions ex on ex.client_id = target and ex.day = ins.local::date
    left join business_hours bh on bh.client_id = target and bh.weekday = extract(dow from ins.local)::int
    where not coalesce(
      case
        when ex.id is not null then ex.kind = 'horario_especial' and ins.local::time >= ex.open_time and ins.local::time < ex.close_time
        when w.on_ then bh.is_open and ins.local::time >= bh.open_time and ins.local::time < bh.close_time
        else extract(dow from ins.local)::int = any (s.booking_days) and ins.local::time >= s.booking_open and ins.local::time < s.booking_close
      end,
      false)
  )
  select jsonb_build_object(
    'inbound', (select count(*) from off),
    'answered_ai', (select count(*) from off where replied_by = 'ia'),
    'answered_ai_rate', (select case when count(*) > 0 then round(count(*) filter (where replied_by = 'ia')::numeric / count(*), 4) end from off),
    'avg_ai_s', (select round(avg(ai_s)) from off where replied_by = 'ia'),
    'latest', (select jsonb_agg(x) from (select to_char(local, 'DD/MM HH24:MI') as at, replied_by from off order by local desc limit 5) x)
  );
$$;
