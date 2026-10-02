-- RLS barata, lote 1: tabelas de pesquisas e NPS (survey_* e nps_*).
--
-- Problema (medido em produção): as policies chamavam has_perm(client_id, 'x') / can_access(client_id) UMA VEZ POR
-- LINHA lida; cada chamada faz join em members e roles. Ex.: a aba "Nota ≤6" das Respostas leva ~1,5 s para ler
-- ~1.200 respostas; panel_compare, service_dashboard e alerts perdem 10 a 18 vezes por causa disso.
--
-- Correção, sem mudar a regra: o resultado de has_perm/can_access depende só de (pessoa, empresa, permissão), então
-- calcula-se UMA vez por consulta o conjunto de empresas permitidas e a policy só confere se client_id está nele:
--   has_perm(client_id, 'x')  ≡  is_staff()  OR  client_id = ANY (empresas onde a pessoa tem 'x' ou é dona)
--   can_access(client_id)     ≡  is_staff()  OR  client_id = ANY (empresas onde a pessoa é membro)
-- Com "(select …)" e "array(select …)" o Postgres trata cada parte como InitPlan: avalia uma vez e reaproveita em
-- todas as linhas (e ainda permite usar o índice por client_id). client_id nulo continua dando o mesmo resultado (equipe Naya vê,
-- os demais não). Nada muda para quem lê, atualiza ou apaga: o teste tests/integration/rls-visibilidade.test.ts
-- guarda a matriz de quem faz o quê em todas as tabelas e tem de continuar idêntico.
--
-- Os lotes seguintes repetem só o bloco "do $$" com outras tabelas.

create or replace function public.access_clients()
returns setof uuid language sql stable security definer set search_path = public as $$
  select client_id from members where user_id = auth.uid();
$$;

create or replace function public.perm_clients(perm text)
returns setof uuid language sql stable security definer set search_path = public as $$
  select m.client_id
  from members m join roles r on r.id = m.role_id
  where m.user_id = auth.uid() and (r.is_owner or perm = any (r.perms));
$$;

do $$
declare
  p record;
  q text;
  w text;
  stmt text;
  tabelas text[] := array[
    'survey_answers', 'survey_invites', 'survey_questions', 'survey_responses', 'surveys',
    'nps_answers', 'nps_invites', 'nps_responses', 'nps_touchpoints'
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
    raise exception 'RLS lote 1: sobrou policy com has_perm/can_access por linha nas tabelas do lote';
  end if;
end $$;
