-- "Responder a Pesquisas": fecha o loop entre quem respondeu uma pesquisa personalizada e a conversa com o
-- contato, no mesmo espírito de como já se responde uma avaliação do NPS tradicional (replyNps/NpsReply) —
-- sem criar um segundo lugar de atendimento. Conversas continua sendo a única área onde a conversa de
-- verdade acontece; isto aqui é só o atalho pra responder pelo mesmo canal ou por e-mail, a partir da lista
-- de respostas. Estritamente aditivo: nenhuma tabela/coluna/policy do NPS tradicional é tocada.

alter table public.survey_responses
  add column reply_text text,
  add column reply_channel text check (reply_channel in ('email', 'fila')),
  add column replied_at timestamptz,
  add column replied_by_name text;

-- Uma linha por resposta, já com o nome da pesquisa, o contato (quando identificada) e um resumo: a nota da
-- primeira pergunta nps/escala_1_5 (se houver) e o primeiro texto aberto como comentário. Pensado pra uma
-- lista única "Respostas" cruzando todas as pesquisas do cliente — mesmo espírito do survey_results(), só
-- que por resposta em vez de por pesquisa. "stable" (não "security definer"): roda com o papel de quem chama,
-- a RLS de survey_responses/surveys/survey_invites (has_perm 'nps') e de contacts (can_access) valem normal.
create or replace function public.survey_responses_feed(p_client_id uuid, p_limit int default 200)
returns jsonb language sql stable set search_path = public as $$
  select coalesce(jsonb_agg(row_to_json(f) order by f.created_at desc), '[]'::jsonb) from (
    select
      r.id, r.survey_id, s.name as survey_name, s.mode,
      r.created_at, r.conversation_id, r.reply_text, r.reply_channel, r.replied_at, r.replied_by_name,
      c.id as contact_id, c.name as contact_name, c.phone as contact_phone, (c.opted_out_at is not null) as opted_out,
      (select count(*) from survey_answers a where a.response_id = r.id) as answered_count,
      (
        select (a.value->>'score')::int from survey_answers a join survey_questions q on q.id = a.question_id
        where a.response_id = r.id and q.type in ('nps', 'escala_1_5') order by q.sort limit 1
      ) as score,
      (
        select q.type from survey_answers a join survey_questions q on q.id = a.question_id
        where a.response_id = r.id and q.type in ('nps', 'escala_1_5') order by q.sort limit 1
      ) as score_type,
      (
        select a.value->>'text' from survey_answers a join survey_questions q on q.id = a.question_id
        where a.response_id = r.id and q.type = 'texto_aberto' and coalesce(a.value->>'text', '') <> ''
        order by q.sort limit 1
      ) as comment
    from survey_responses r
    join surveys s on s.id = r.survey_id
    left join survey_invites i on i.id = r.invite_id
    left join contacts c on c.id = i.contact_id
    where r.client_id = p_client_id
    order by r.created_at desc
    limit p_limit
  ) f;
$$;
