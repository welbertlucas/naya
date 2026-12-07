-- F70: caminho das conversas do período, para o Dashboard (calculado só aqui; a tela só formata).
-- Entram as conversas com alguma mensagem no período (o mesmo critério de panel_summary). Cada uma cai em UM grupo:
--   equipe:       passou para a equipe (handoff_at preenchido) ou alguém da equipe respondeu no período;
--   ia:           não passou para a equipe e a Naya respondeu no período (é o "resolvidas só pela IA" de panel_summary, sem as que ficaram sem resposta);
--   sem_resposta: ninguém respondeu no período (nem a Naya nem a equipe) e não passou para a equipe.
-- *_closed: quantas daquele grupo estão encerradas hoje. A soma dos três grupos é sempre total.
-- Segurança: security invoker (as regras de acesso de conversations e messages valem para quem chama); sem acesso para visitante.
-- REVERSÃO: drop function public.conversation_path(uuid, timestamptz, timestamptz);
create or replace function public.conversation_path(target uuid, date_from timestamptz, date_to timestamptz)
returns jsonb language sql stable set search_path = public as $$
  with conv as (
    select c.id, c.status, c.handoff_at,
      exists (select 1 from messages m where m.conversation_id = c.id and m.client_id = target and m.author = 'equipe' and m.created_at >= date_from and m.created_at < date_to) as staff,
      exists (select 1 from messages m where m.conversation_id = c.id and m.client_id = target and m.author = 'ia' and m.created_at >= date_from and m.created_at < date_to) as ai
    from conversations c
    where c.client_id = target
      and exists (select 1 from messages m where m.conversation_id = c.id and m.client_id = target and m.created_at >= date_from and m.created_at < date_to)
  ),
  g as (
    select status, case when handoff_at is not null or staff then 'equipe' when ai then 'ia' else 'sem_resposta' end as path from conv
  )
  select jsonb_build_object(
    'total', count(*),
    'ia', count(*) filter (where path = 'ia'),
    'ia_closed', count(*) filter (where path = 'ia' and status = 'encerrada'),
    'equipe', count(*) filter (where path = 'equipe'),
    'equipe_closed', count(*) filter (where path = 'equipe' and status = 'encerrada'),
    'sem_resposta', count(*) filter (where path = 'sem_resposta'),
    'sem_resposta_closed', count(*) filter (where path = 'sem_resposta' and status = 'encerrada')
  ) from g;
$$;
revoke all on function public.conversation_path(uuid, timestamptz, timestamptz) from public, anon;
grant execute on function public.conversation_path(uuid, timestamptz, timestamptz) to authenticated, service_role;
