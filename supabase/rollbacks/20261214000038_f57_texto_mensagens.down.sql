-- Desfaz 20261214000038_f57_texto_mensagens.sql: as funções e a contact_crm voltam a ler messages, waiting_reply volta ao texto anterior,
-- a política "ver" volta a liberar para qualquer membro da empresa e a visão private.message_facts é removida.

alter policy "ver" on public.messages
  using ((select public.is_staff()) or client_id = any (array(select public.access_clients())));

CREATE OR REPLACE FUNCTION public.waiting_reply(target uuid)
 RETURNS TABLE(conversation_id uuid, contact_id uuid, contact_name text, channel text, since timestamp with time zone, last_text text)
 LANGUAGE sql
 STABLE
 SET search_path TO 'public'
AS $function$
  select c.id, ct.id, coalesce(ct.name, 'Sem nome'), ch.kind, lm.created_at, lm.body
  from conversations c
  join contacts ct on ct.id = c.contact_id
  join channels ch on ch.id = c.channel_id
  join lateral (select m.direction, m.created_at, m.body from messages m where m.conversation_id = c.id order by m.created_at desc, m.id desc limit 1) lm on true
  where c.client_id = target and c.status = 'humano' and lm.direction = 'in'
  order by lm.created_at;
$function$;

do $f57$
declare
  r record;
  def text;
  pat constant text := '(from|join)(\s+)private\.message_facts\M';
begin
  for r in
    select p.oid from pg_proc p join pg_namespace s on s.oid = p.pronamespace
    where s.nspname = 'public' and p.prokind = 'f'
      and p.proname = any (array['after_hours', 'conversation_path', 'message_heatmap', 'panel_summary', 'reply_layers',
                                 'report_channels', 'report_series', 'service_dashboard', 'staff_overview'])
  loop
    def := pg_get_functiondef(r.oid);
    execute regexp_replace(def, pat, '\1\2messages', 'gi');
  end loop;
  def := pg_get_viewdef('public.contact_crm'::regclass);
  execute 'create or replace view public.contact_crm with (security_invoker = true) as ' || regexp_replace(def, pat, '\1\2messages', 'gi');
end
$f57$;

drop view private.message_facts;
