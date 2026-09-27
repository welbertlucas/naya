-- Corrige a evolução mês a mês do relatório de satisfação (o nome da tabela se confundia com a coluna "m").

create or replace function public.nps_report(target uuid, date_from timestamptz, date_to timestamptz)
returns jsonb language sql stable set search_path = public as $$
  with r as (
    select n.*, p.name as professional
    from nps_responses n left join professionals p on p.id = n.professional_id
    where n.client_id = target and n.created_at >= date_from and n.created_at < date_to
  ),
  sent as (
    select count(*) as n from automation_runs ar join automations au on au.id = ar.automation_id
    where ar.client_id = target and au.kind = 'nps' and ar.status = 'enviado' and ar.sent_at >= date_from and ar.sent_at < date_to
  ),
  groups as (
    select professional as label, count(*) as n, round(avg(score), 1) as avg,
      round(100.0 * (count(*) filter (where score >= 9) - count(*) filter (where score <= 6)) / count(*)) as nps
    from r where professional is not null group by professional
  ),
  channels as (
    select coalesce(channel, 'outro') as label, count(*) as n, round(avg(score), 1) as avg,
      round(100.0 * (count(*) filter (where score >= 9) - count(*) filter (where score <= 6)) / count(*)) as nps
    from r group by 1
  ),
  months as (
    select to_char(created_at at time zone 'America/Sao_Paulo', 'YYYY-MM') as m, count(*) as n,
      round(100.0 * (count(*) filter (where score >= 9) - count(*) filter (where score <= 6)) / count(*)) as nps
    from r group by 1
  ),
  cfg as (select coalesce((select review_min_score from client_settings where client_id = target), 9) as min_score)
  select jsonb_build_object(
    'responses', (select count(*) from r),
    'nps', (select case when count(*) > 0 then round(100.0 * (count(*) filter (where score >= 9) - count(*) filter (where score <= 6)) / count(*)) end from r),
    'avg', (select round(avg(score), 1) from r),
    'promoters', (select count(*) from r where score >= 9),
    'passives', (select count(*) from r where score between 7 and 8),
    'detractors', (select count(*) from r where score <= 6),
    'promoters_rate', (select case when count(*) > 0 then round(count(*) filter (where score >= 9)::numeric / count(*), 4) end from r),
    'passives_rate', (select case when count(*) > 0 then round(count(*) filter (where score between 7 and 8)::numeric / count(*), 4) end from r),
    'detractors_rate', (select case when count(*) > 0 then round(count(*) filter (where score <= 6)::numeric / count(*), 4) end from r),
    'sent', (select n from sent),
    'response_rate', (select case when s.n > 0 then round((select count(*) from r)::numeric / s.n, 4) end from sent s),
    'unanswered_detractors', (select count(*) from r where score <= 6 and replied_at is null),
    'by_professional', coalesce((select jsonb_agg(jsonb_build_object('label', g.label, 'n', g.n, 'avg', g.avg, 'nps', g.nps) order by g.avg desc) from groups g), '[]'),
    'by_channel', coalesce((select jsonb_agg(jsonb_build_object('label', c.label, 'n', c.n, 'avg', c.avg, 'nps', c.nps) order by c.n desc) from channels c), '[]'),
    'trend', coalesce((select jsonb_agg(jsonb_build_object('m', mo.m, 'n', mo.n, 'nps', mo.nps) order by mo.m) from months mo), '[]'),
    'google', jsonb_build_object(
      'eligible', (select count(*) from r, cfg where score >= cfg.min_score),
      'asked', (select count(*) from r where review_requested_at is not null),
      'clicked', (select count(*) from r where review_clicked_at is not null)
    )
  );
$$;
