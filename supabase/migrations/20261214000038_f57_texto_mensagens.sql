-- F57 (1): o TEXTO das mensagens passa a exigir a permissão "conversas"; os NÚMEROS do painel continuam para quem é da empresa (decisão do dono, 23/10 e 07/12/2026).
--
-- Antes: a política "ver" de messages liberava a leitura para qualquer membro da empresa (access_clients), então um perfil sem "conversas" (Profissional, Marketing)
-- lia o texto das conversas pela API. Restringir só a política zeraria os cartões do Dashboard, que vêm de funções INVOKER que leem messages.
--
-- Aqui (mesmo padrão "porteiro" da D2, migração 20261214000012):
--   * private.message_facts: visão SÓ com metadados (quem, quando, direção, tipo, camada, entrega, custo), SEM body, transcript, media_path, payload e translation.
--     Ela pertence ao dono das tabelas (security_invoker = false) e devolve linhas para: o servidor (service_role) e sessões sem SET ROLE (cron, editor SQL, migrações),
--     a equipe Naya e os membros da empresa (access_clients), exatamente o mesmo público da política "ver" de antes. Os números não mudam para ninguém.
--   * As 9 funções de agregado e a view contact_crm trocam "from/join messages" por "from/join private.message_facts" (troca textual, feita aqui pelo próprio banco
--     sobre a definição atual, para não copiar ~30 KB de funções; a migração falha se não achar exatamente o esperado).
--   * waiting_reply: as linhas (quem espera resposta) vêm dos fatos; o last_text vem de messages, então fica vazio (null) para quem não tem "conversas".
--   * conversation_previews continua lendo messages: é texto, só aparece na tela de Conversas.
--   * A política "ver" de messages passa a exigir "conversas" (igual à "alterar").
--
-- O schema private não está exposto na API REST, então a visão não aparece em /rest/v1.
-- Limite conhecido: a visão lista as colunas de hoje; uma coluna nova de metadado só aparece nela se a visão for recriada.
-- Rollback (testado em tests/integration/f57-texto-mensagens.test.ts): supabase/rollbacks/20261214000038_f57_texto_mensagens.down.sql

create schema if not exists private;

create view private.message_facts with (security_invoker = false) as
select m.id, m.client_id, m.conversation_id, m.channel_id, m.direction, m.author, m.author_user, m.kind,
       m.external_id, m.delivery_status, m.cost_micros, m.created_at, m.reply_layer
from public.messages m
where coalesce(current_setting('role', true), 'none') in ('none', 'service_role')
   or (select public.is_staff())
   or m.client_id = any (array(select public.access_clients()));
revoke all on private.message_facts from public, anon;
grant select on private.message_facts to authenticated, service_role;

do $f57$
declare
  r record;
  def text;
  n int;
  done int := 0;
  pat constant text := '(from|join)(\s+)(public\.)?messages\M';
begin
  for r in
    select p.oid, p.proname from pg_proc p join pg_namespace s on s.oid = p.pronamespace
    where s.nspname = 'public' and p.prokind = 'f'
      and p.proname = any (array['after_hours', 'conversation_path', 'message_heatmap', 'panel_summary', 'reply_layers',
                                 'report_channels', 'report_series', 'service_dashboard', 'staff_overview'])
  loop
    def := pg_get_functiondef(r.oid);
    select count(*) into n from regexp_matches(def, pat, 'gi');
    if n = 0 then raise exception 'F57: % não lê messages; revise a migração', r.proname; end if;
    execute regexp_replace(def, pat, '\1\2private.message_facts', 'gi');
    done := done + 1;
  end loop;
  if done <> 9 then raise exception 'F57: esperava 9 funções, achou %', done; end if;

  def := pg_get_viewdef('public.contact_crm'::regclass);
  select count(*) into n from regexp_matches(def, pat, 'gi');
  if n <> 1 then raise exception 'F57: contact_crm deveria ler messages 1 vez, lê %', n; end if;
  execute 'create or replace view public.contact_crm with (security_invoker = true) as ' || regexp_replace(def, pat, '\1\2private.message_facts', 'gi');
end
$f57$;

CREATE OR REPLACE FUNCTION public.waiting_reply(target uuid)
 RETURNS TABLE(conversation_id uuid, contact_id uuid, contact_name text, channel text, since timestamp with time zone, last_text text)
 LANGUAGE sql
 STABLE
 SET search_path TO 'public'
AS $function$
  -- F57: quem espera vem dos fatos (todos da empresa veem); o texto só com a permissão "conversas" (a RLS de messages devolve null sem ela).
  select c.id, ct.id, coalesce(ct.name, 'Sem nome'), ch.kind, lm.created_at, (select m.body from messages m where m.id = lm.id)
  from conversations c
  join contacts ct on ct.id = c.contact_id
  join channels ch on ch.id = c.channel_id
  join lateral (select f.id, f.direction, f.created_at from private.message_facts f where f.conversation_id = c.id order by f.created_at desc, f.id desc limit 1) lm on true
  where c.client_id = target and c.status = 'humano' and lm.direction = 'in'
  order by lm.created_at;
$function$;

alter policy "ver" on public.messages
  using ((select public.is_staff()) or client_id = any (array(select public.perm_clients('conversas'))));
