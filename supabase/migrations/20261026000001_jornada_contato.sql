-- Jornada do contato (como no Motriz): marcos reais, sem inventar data — só aparece o que já aconteceu de verdade.
create or replace function public.contact_journey(contact uuid)
returns jsonb language sql stable set search_path = public as $$
  select coalesce(jsonb_agg(jsonb_build_object('step', step, 'at', at) order by at), '[]'::jsonb)
  from (
    select 'Iniciou uma conversa' as step, c.created_at as at from contacts c where c.id = contact
    union all
    select 'Agendou', min(a.created_at) from appointments a where a.contact_id = contact
    union all
    select 'Compareceu', min(a.starts_at) from appointments a where a.contact_id = contact and a.status = 'compareceu'
    union all
    select 'Comprou', min(s.sold_at) from sales s where s.contact_id = contact
  ) x
  where at is not null;
$$;
