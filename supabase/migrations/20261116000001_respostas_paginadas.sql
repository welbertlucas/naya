-- Respostas do NPS paginadas no banco (filtros e busca também), no lugar de trazer 200 linhas e filtrar na página.
--
-- Medido em produção (empresa de exemplo): survey_responses_feed(…, 200) levava ~1,1 s (4 subconsultas por linha,
-- com a RLS) e a página devolvia ~540 KB de HTML, ~2 s no total. Com 25 linhas o banco leva ~0,26 s.
-- Efeito colateral bom: some o teto fixo de 200 respostas (as mais antigas ficavam invisíveis).
--
-- Mesmas regras de antes, agora em SQL: pesquisa (survey), aba (baixa / identificada / anonima / sem_retorno /
-- sem_retorno_baixa) e busca por nome ou comentário (sem diferenciar maiúsculas). Ordem: mais recentes primeiro
-- (created_at, com id para a paginação ser estável). Continua "stable" e SEM security definer: roda com o papel de
-- quem chama, então a RLS de survey_responses/surveys/survey_invites (has_perm 'nps') e de contacts (can_access)
-- vale igual. A função survey_responses_feed continua existindo, sem alteração.
--
-- Sem filtro por nota/comentário, só as linhas da página recebem as subconsultas de nota e comentário; com filtro
-- por nota ou busca, só o que o filtro exige é calculado para as candidatas, e os detalhes completos vão só para a página.

create or replace function public.survey_responses_page(
  p_client_id uuid, p_status text default 'todas', p_survey uuid default null, p_search text default '',
  p_limit int default 25, p_offset int default 0
) returns jsonb language plpgsql stable set search_path = public as $$
declare
  lim int := least(greatest(coalesce(p_limit, 25), 1), 100);
  off int := greatest(coalesce(p_offset, 0), 0);
  q text := lower(btrim(coalesce(p_search, '')));
  low_filter boolean := coalesce(p_status, 'todas') in ('baixa', 'sem_retorno_baixa');
  needs_scores boolean := low_filter or q <> '';
  result jsonb;
begin
  with base as (
    select
      r.id, r.survey_id, s.name as survey_name, s.mode,
      r.created_at, r.conversation_id, r.reply_text, r.reply_channel, r.replied_at, r.replied_by_name,
      c.id as contact_id, c.name as contact_name, c.phone as contact_phone, (c.opted_out_at is not null) as opted_out
    from survey_responses r
    join surveys s on s.id = r.survey_id
    left join survey_invites i on i.id = r.invite_id
    left join contacts c on c.id = i.contact_id
    where r.client_id = p_client_id
      and (p_survey is null or r.survey_id = p_survey)
      and case coalesce(p_status, 'todas')
            when 'identificada' then s.mode = 'identificada'
            when 'anonima' then s.mode = 'anonima'
            when 'sem_retorno' then (r.replied_at is null and s.mode <> 'anonima')
            when 'sem_retorno_baixa' then (r.replied_at is null and s.mode <> 'anonima')
            else true
          end
  ),
  cand as (
    -- Sem filtro por nota/comentário: só a página. Com filtro: todas as candidatas (LIMIT NULL = sem limite).
    select * from (
      select * from base order by created_at desc, id desc
      limit (case when needs_scores then null else lim end)
      offset (case when needs_scores then 0 else off end)
    ) x
  ),
  -- Calcula só o que o filtro precisa: a nota (abas "Nota ≤6") e/ou o comentário (busca). Sem esses filtros, as
  -- junções abaixo não devolvem nada e nenhuma subconsulta de resposta roda para as candidatas.
  filt as (
    select cd.*, sc.score as f_score, sc.score_type as f_score_type, cm.comment as f_comment
    from cand cd
    left join lateral (
      select (a.value->>'score')::int as score, q2.type as score_type
      from survey_answers a join survey_questions q2 on q2.id = a.question_id
      where low_filter and a.response_id = cd.id and q2.type in ('nps', 'escala_1_5')
      order by q2.sort limit 1
    ) sc on true
    left join lateral (
      select a.value->>'text' as comment
      from survey_answers a join survey_questions q2 on q2.id = a.question_id
      where q <> '' and a.response_id = cd.id and q2.type = 'texto_aberto' and coalesce(a.value->>'text', '') <> ''
      order by q2.sort limit 1
    ) cm on true
    where (not low_filter
           or (sc.score is not null and (case when sc.score_type = 'escala_1_5' then sc.score <= 2 else sc.score <= 6 end)))
      and (q = '' or position(q in lower(coalesce(cd.contact_name, '') || ' ' || coalesce(cm.comment, ''))) > 0)
  ),
  pg as (
    select * from filt order by created_at desc, id desc
    limit lim offset (case when needs_scores then off else 0 end)
  ),
  -- Detalhes completos (contagem, nota e comentário) só para as linhas da página.
  scored as (
    select
      pg.id, pg.survey_id, pg.survey_name, pg.mode, pg.created_at, pg.conversation_id, pg.reply_text, pg.reply_channel,
      pg.replied_at, pg.replied_by_name, pg.contact_id, pg.contact_name, pg.contact_phone, pg.opted_out,
      (select count(*) from survey_answers a where a.response_id = pg.id) as answered_count,
      sc.score, sc.score_type, cm.comment
    from pg
    left join lateral (
      select (a.value->>'score')::int as score, q2.type as score_type
      from survey_answers a join survey_questions q2 on q2.id = a.question_id
      where a.response_id = pg.id and q2.type in ('nps', 'escala_1_5')
      order by q2.sort limit 1
    ) sc on true
    left join lateral (
      select a.value->>'text' as comment
      from survey_answers a join survey_questions q2 on q2.id = a.question_id
      where a.response_id = pg.id and q2.type = 'texto_aberto' and coalesce(a.value->>'text', '') <> ''
      order by q2.sort limit 1
    ) cm on true
  )
  select jsonb_build_object(
    'total', case when needs_scores then (select count(*) from filt) else (select count(*) from base) end,
    'rows', coalesce((select jsonb_agg(row_to_json(f) order by f.created_at desc, f.id desc) from scored f), '[]'::jsonb)
  ) into result;
  return result;
end;
$$;
