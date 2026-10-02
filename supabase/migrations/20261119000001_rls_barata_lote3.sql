-- RLS barata, lote 3 (último): as tabelas de uso mais raro (kit da marca, artes, relatórios, modelos de mensagem,
-- integrações, convites, tokens do MCP, atas, atalhos, motivos de encerramento, consumo de voz e tradução…).
-- Mesma técnica e mesma garantia dos lotes 1 e 2 (20261117000001 e 20261118000001): has_perm/can_access avaliados
-- uma vez por consulta, sem mudar quem lê, atualiza ou apaga (tests/integration/rls-visibilidade.test.ts).
-- Com este lote nenhuma policy do schema public usa mais has_perm/can_access(client_id) por linha; a verificação no
-- fim do bloco garante isso. Ficam de fora, de propósito: "clients" (policy can_access(id), outro formato) e as
-- policies de storage.objects (has_perm sobre o nome do arquivo, não sobre uma coluna client_id).

do $$
declare
  p record;
  q text;
  w text;
  stmt text;
  tabelas text[] := array[
    'booking_holds', 'brand_kits', 'close_reasons', 'content_arts', 'content_copies', 'daily_summary_log',
    'departments', 'integrations', 'invites', 'mcp_tokens', 'meeting_minutes', 'menu_items', 'message_templates',
    'notification_targets', 'quick_replies', 'reports', 'speech_usage', 'translation_usage'
  ];
  -- Mesmas substituições para qual (USING) e with_check (WITH CHECK).
  has_perm_re text := 'has_perm\(client_id, ''([a-z_]+)''::text\)';
  has_perm_to text := '((select public.is_staff()) or client_id = any (array(select public.perm_clients(''\1''::text))))';
  can_access_re text := 'can_access\(client_id\)';
  can_access_to text := '((select public.is_staff()) or client_id = any (array(select public.access_clients())))';
begin
  for p in
    select tablename, policyname, qual, with_check from pg_policies
    where schemaname = 'public' and tablename = any (tabelas)
  loop
    q := regexp_replace(regexp_replace(p.qual, has_perm_re, has_perm_to, 'g'), can_access_re, can_access_to, 'g');
    w := regexp_replace(regexp_replace(p.with_check, has_perm_re, has_perm_to, 'g'), can_access_re, can_access_to, 'g');
    if q is not distinct from p.qual and w is not distinct from p.with_check then continue; end if;
    stmt := format('alter policy %I on public.%I', p.policyname, p.tablename);
    if p.qual is not null then stmt := stmt || format(' using (%s)', q); end if;
    if p.with_check is not null then stmt := stmt || format(' with check (%s)', w); end if;
    execute stmt;
  end loop;
  -- Rede de segurança: com este lote, NENHUMA policy do schema public pode ficar com a forma antiga por linha.
  if exists (
    select 1 from pg_policies
    where schemaname = 'public'
      and (coalesce(qual, '') || coalesce(with_check, '')) ~ '(has_perm|can_access)\(client_id'
  ) then
    raise exception 'RLS lote 3: sobrou policy com has_perm/can_access por linha em alguma tabela do schema public';
  end if;
end $$;
