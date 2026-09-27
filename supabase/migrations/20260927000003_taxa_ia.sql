-- Percentual de conversas resolvidas só pela IA também sai do banco (a tela não calcula).

create or replace function public.panel_summary(target uuid, date_from timestamptz, date_to timestamptz)
returns jsonb language sql stable set search_path = public as $$
  with conv as (
    select c.id, c.handoff_at, ch.kind as channel,
      exists (select 1 from messages m where m.conversation_id = c.id and m.author = 'equipe' and m.created_at >= date_from and m.created_at < date_to) as staff_replied
    from conversations c join channels ch on ch.id = c.channel_id
    where c.client_id = target
      and exists (select 1 from messages m where m.conversation_id = c.id and m.created_at >= date_from and m.created_at < date_to)
  ),
  appt as (
    select
      count(*) filter (where created_at >= date_from and created_at < date_to and status <> 'cancelado') as booked,
      count(*) filter (where starts_at >= date_from and starts_at < date_to and status = 'compareceu') as attended,
      count(*) filter (where starts_at >= date_from and starts_at < date_to and status = 'faltou') as no_show,
      count(*) filter (where starts_at >= date_from and starts_at < date_to and status = 'cancelado') as canceled
    from appointments where client_id = target
  ),
  sale as (
    select count(*) as n, coalesce(sum(amount), 0) as revenue
    from sales where client_id = target and sold_at >= date_from and sold_at < date_to
  ),
  nps as (
    select count(*) as n,
      count(*) filter (where score >= 9) as promoters,
      count(*) filter (where score <= 6) as detractors
    from nps_responses where client_id = target and created_at >= date_from and created_at < date_to
  )
  select jsonb_build_object(
    'conversations', (select count(*) from conv),
    'ai_only', (select count(*) from conv where handoff_at is null and not staff_replied),
    'ai_only_rate', (select case when count(*) > 0 then round(count(*) filter (where handoff_at is null and not staff_replied)::numeric / count(*), 4) end from conv),
    'handoffs', (select count(*) from conversations where client_id = target and handoff_at >= date_from and handoff_at < date_to),
    'new_contacts', (select count(*) from contacts where client_id = target and created_at >= date_from and created_at < date_to),
    'booked', appt.booked,
    'attended', appt.attended,
    'no_show', appt.no_show,
    'canceled', appt.canceled,
    'attendance_rate', case when appt.attended + appt.no_show > 0 then round(appt.attended::numeric / (appt.attended + appt.no_show), 4) end,
    'sales', sale.n,
    'revenue', sale.revenue,
    'ticket', case when sale.n > 0 then round(sale.revenue / sale.n, 2) end,
    'nps', case when nps.n > 0 then round(100.0 * (nps.promoters - nps.detractors) / nps.n) end,
    'nps_responses', nps.n,
    'by_channel', coalesce((select jsonb_agg(jsonb_build_object('channel', channel, 'conversations', n) order by n desc)
      from (select channel, count(*) as n from conv group by channel) x), '[]')
  )
  from appt, sale, nps;
$$;

-- Números de um cliente (perfil): visitas, faltas, quanto já gastou, última e próxima visita, última nota.
create or replace function public.contact_summary(contact uuid)
returns jsonb language sql stable set search_path = public as $$
  select jsonb_build_object(
    'visits', (select count(*) from appointments where contact_id = contact and status = 'compareceu'),
    'no_shows', (select count(*) from appointments where contact_id = contact and status = 'faltou'),
    'sales', (select count(*) from sales where contact_id = contact),
    'revenue', (select coalesce(sum(amount), 0) from sales where contact_id = contact),
    'ticket', (select case when count(*) > 0 then round(sum(amount) / count(*), 2) end from sales where contact_id = contact),
    'last_visit', (select max(starts_at) from appointments where contact_id = contact and status = 'compareceu'),
    'next_appointment', (select min(starts_at) from appointments where contact_id = contact and status in ('marcado', 'confirmado') and starts_at > now()),
    'last_nps', (select score from nps_responses where contact_id = contact order by created_at desc limit 1)
  );
$$;

-- Cérebro: toda mudança num item fica no histórico (quem, antes e depois) e atualiza o trecho de busca.
-- Feito pelo banco para ninguém conseguir mudar sem deixar rastro.
create or replace function public.brain_items_track()
returns trigger language plpgsql security definer set search_path = public as $$
begin
  if tg_op = 'DELETE' then
    insert into brain_history (client_id, item_id, action, before, user_id) values (old.client_id, null, 'apagou', to_jsonb(old), auth.uid());
    return old;
  end if;
  if tg_op = 'UPDATE' and new.answer is not distinct from old.answer and new.question is not distinct from old.question then
    return new;
  end if;
  insert into brain_history (client_id, item_id, action, before, after, user_id)
  values (new.client_id, new.id, case when tg_op = 'INSERT' then 'criou' else 'alterou' end, case when tg_op = 'UPDATE' then to_jsonb(old) end, to_jsonb(new), auth.uid());
  delete from brain_chunks where item_id = new.id;
  if length(trim(new.answer)) > 0 and new.approved then
    insert into brain_chunks (client_id, item_id, content) values (new.client_id, new.id, coalesce(new.question || ': ', '') || new.answer);
  end if;
  return new;
end $$;
create trigger brain_items_track after insert or update or delete on public.brain_items
  for each row execute function public.brain_items_track();
revoke execute on function public.brain_items_track() from public, anon, authenticated;
