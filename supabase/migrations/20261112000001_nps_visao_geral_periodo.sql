-- Visão geral do NPS com filtro de período de verdade + respostas das Pesquisas entrando na conta.
--
-- 1. Respostas de pesquisas personalizadas (surveys) com pergunta tipo "nps" passam a contar no NPS da Visão
--    geral, junto com as avaliações do NPS tradicional (nps_responses):
--    - a nota geral de uma resposta é a da 1ª pergunta nps SEM ponto de contato (ordem da pesquisa);
--    - perguntas nps COM ponto de contato alimentam "Pontos de contato" (mesma escala 0–10). Perguntas
--      escala_1_5 ficam de fora: outra régua, não dá pra misturar com 0–10 sem inventar conversão;
--    - "enviadas" soma os convites individuais (survey_invites) das pesquisas que têm nota geral nps, e a taxa
--      de resposta só conta, do lado das pesquisas, respostas que vieram de convite (anônima não tem envio);
--    - detratores sem retorno, Google e profissionais continuam só do NPS tradicional (a lista "Últimas
--      avaliações" e o convite pro Google existem só lá).
-- 2. 'series': evolução do NPS dentro do próprio período, em dias (até 31 dias), semanas (até 100) ou meses.
--    'trend' (sempre por mês) continua igual pra quem já usa.
-- Continua security invoker: a RLS de quem chama (has_perm 'nps') filtra todas as tabelas, como antes.

create or replace function public.nps_report(target uuid, date_from timestamptz, date_to timestamptz)
returns jsonb language sql stable set search_path = public as $$
  with trad as (
    select n.id, n.score, n.created_at, n.channel, n.replied_at, n.review_requested_at, n.review_clicked_at, p.name as professional
    from nps_responses n left join professionals p on p.id = n.professional_id
    where n.client_id = target and n.created_at >= date_from and n.created_at < date_to
  ),
  sresp as (
    select sr.id, sr.created_at, sr.invite_id, coalesce(i.channel, 'outro') as channel,
      (select (a.value->>'score')::int from survey_answers a join survey_questions q on q.id = a.question_id
       where a.response_id = sr.id and q.type = 'nps' and q.touchpoint_id is null order by q.sort, q.created_at limit 1) as score
    from survey_responses sr left join survey_invites i on i.id = sr.invite_id
    where sr.client_id = target and sr.created_at >= date_from and sr.created_at < date_to
  ),
  -- Todas as notas gerais do período: NPS tradicional + pesquisas com pergunta nps.
  r as (
    select id, score, created_at, channel, professional, true as invited from trad
    union all
    select id, score, created_at, channel, null, invite_id is not null from sresp where score is not null
  ),
  sent as (
    select (select count(*) from automation_runs ar join automations au on au.id = ar.automation_id
            where ar.client_id = target and au.kind = 'nps' and ar.status = 'enviado' and ar.sent_at >= date_from and ar.sent_at < date_to)
         + (select count(*) from survey_invites i
            where i.client_id = target and i.created_at >= date_from and i.created_at < date_to
              and exists (select 1 from survey_questions q where q.survey_id = i.survey_id and q.type = 'nps' and q.touchpoint_id is null)) as n
  ),
  groups as (
    select professional as label, count(*) as n, round(avg(score), 1) as avg,
      round(100.0 * (count(*) filter (where score >= 9) - count(*) filter (where score <= 6)) / count(*)) as nps
    from trad where professional is not null group by professional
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
  unit as (
    select case when date_to - date_from <= interval '31 days' then 'day'
                when date_to - date_from <= interval '100 days' then 'week' else 'month' end as u
  ),
  buckets as (
    select to_char(date_trunc(unit.u, created_at at time zone 'America/Sao_Paulo'), 'YYYY-MM-DD') as m, count(*) as n,
      round(100.0 * (count(*) filter (where score >= 9) - count(*) filter (where score <= 6)) / count(*)) as nps
    from r, unit group by 1
  ),
  answers as (
    select a.label, a.score, t.asks_professional, t.sort
    from nps_answers a join nps_touchpoints t on t.id = a.touchpoint_id join trad on trad.id = a.response_id
    union all
    select t.name, (a.value->>'score')::int, t.asks_professional, t.sort
    from survey_answers a join survey_questions q on q.id = a.question_id join nps_touchpoints t on t.id = q.touchpoint_id
      join sresp on sresp.id = a.response_id
    where q.type = 'nps'
  ),
  points as (
    select label, min(sort) as sort, count(*) as n, round(avg(score), 1) as avg,
      round(100.0 * (count(*) filter (where score >= 9) - count(*) filter (where score <= 6)) / count(*)) as nps
    from answers where not asks_professional group by label
  ),
  pros as (
    select label, count(*) as n, round(avg(score), 1) as avg,
      round(100.0 * (count(*) filter (where score >= 9) - count(*) filter (where score <= 6)) / count(*)) as nps
    from answers where asks_professional group by label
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
    'response_rate', (select case when s.n > 0 then round((select count(*) from r where invited)::numeric / s.n, 4) end from sent s),
    'unanswered_detractors', (select count(*) from trad where score <= 6 and replied_at is null),
    'by_professional', coalesce((select jsonb_agg(jsonb_build_object('label', g.label, 'n', g.n, 'avg', g.avg, 'nps', g.nps) order by g.avg desc) from groups g), '[]'),
    'by_channel', coalesce((select jsonb_agg(jsonb_build_object('label', c.label, 'n', c.n, 'avg', c.avg, 'nps', c.nps) order by c.n desc) from channels c), '[]'),
    'by_touchpoint', coalesce((select jsonb_agg(jsonb_build_object('label', p.label, 'n', p.n, 'avg', p.avg, 'nps', p.nps) order by p.nps desc, p.sort) from points p), '[]'),
    'professionals', (select case when count(*) > 0 then jsonb_build_object('n', count(*), 'avg', round(avg(score), 1),
        'nps', round(100.0 * (count(*) filter (where score >= 9) - count(*) filter (where score <= 6)) / count(*)),
        'items', (select jsonb_agg(jsonb_build_object('label', p.label, 'n', p.n, 'avg', p.avg, 'nps', p.nps) order by p.avg desc) from pros p)) end
      from answers where asks_professional),
    'trend', coalesce((select jsonb_agg(jsonb_build_object('m', mo.m, 'n', mo.n, 'nps', mo.nps) order by mo.m) from months mo), '[]'),
    'series_unit', (select u from unit),
    'series', coalesce((select jsonb_agg(jsonb_build_object('m', b.m, 'n', b.n, 'nps', b.nps) order by b.m) from buckets b), '[]'),
    'google', jsonb_build_object(
      'eligible', (select count(*) from trad, cfg where score >= cfg.min_score),
      'asked', (select count(*) from trad where review_requested_at is not null),
      'clicked', (select count(*) from trad where review_clicked_at is not null)
    )
  );
$$;
