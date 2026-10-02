-- RLS barata, lote 2: tabelas usadas em toda página, no Dashboard e nos alertas (equipe, atendimento, agenda, vendas,
-- Cérebro, indicações, chat da equipe, IA). Mesma técnica e mesma garantia do lote 1
-- (20261117000001_rls_barata_lote1.sql): has_perm/can_access passam a ser avaliados uma vez por consulta, sem mudar
-- quem lê, atualiza ou apaga; o teste tests/integration/rls-visibilidade.test.ts tem de continuar idêntico.
-- As funções access_clients() e perm_clients() já existem (lote 1). Fora deste lote ficam as tabelas de uso
-- raro (lote 3) e "clients", cuja policy usa can_access(id) e não o formato mecânico.

do $$
declare
  p record;
  q text;
  w text;
  stmt text;
  tabelas text[] := array[
    'members', 'roles', 'client_settings', 'channels',
    'conversations', 'messages', 'conversation_notes', 'contacts', 'contact_identities', 'contact_memory',
    'appointments', 'appointment_history', 'sales', 'professionals', 'offerings', 'professional_offerings',
    'ads', 'campaigns', 'automations', 'automation_runs', 'crm_tasks', 'crm_filters', 'pending_actions',
    'brain_items', 'brain_pending', 'brain_documents', 'brain_chunks', 'brain_history', 'brain_exams',
    'referral_programs', 'referrers', 'referrals', 'referral_rewards',
    'team_messages', 'team_reads', 'team_rooms', 'ai_usage', 'ai_settings'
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
  -- Rede de segurança: nenhuma dessas tabelas pode ter ficado com a forma antiga.
  if exists (
    select 1 from pg_policies
    where schemaname = 'public' and tablename = any (tabelas)
      and (coalesce(qual, '') || coalesce(with_check, '')) ~ '(has_perm|can_access)\(client_id'
  ) then
    raise exception 'RLS lote 2: sobrou policy com has_perm/can_access por linha nas tabelas do lote';
  end if;
end $$;
