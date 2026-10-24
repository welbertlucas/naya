-- Desempenho do contact_crm (medição de 24/10/2026, docs/PERFORMANCE.md): a visão da Agenda (D2) e a policy do M3 repetem o cálculo das empresas permitidas em cada uma das
-- ~14 referências a appointments dentro da view, e cada cálculo fazia 5 consultas a members/roles (uma por perm_clients) mais o módulo (~1,2 ms por vez).
-- Aqui as duas funções de apoio passam a fazer UMA consulta a members/roles com a lista de permissões (r.perms && array[...]), e só depois checam o módulo.
--
-- Mesma semântica, só o corpo muda (assinatura, SECURITY DEFINER, search_path e grants iguais): empresas onde o chamador é dono OU tem pelo menos uma das permissões, com a
-- Agenda permitida (module_allowed). Medido em produção, transação desfeita: função 1,2 ms -> ~0,5 ms; contact_crm (41 contatos) ~25 ms -> ~19 ms. O piso restante vem do
-- número de pontos de uso (um InitPlan por referência), não desta função.
--
-- Rollback (testado em tests/integration/f57-perf-gate-agenda.test.ts): supabase/rollbacks/20261214000014_perf_gate_agenda_uma_consulta.down.sql

create or replace function private.agenda_clients() returns setof uuid
language sql stable security definer set search_path = public as $$
  select m.client_id from members m join roles r on r.id = m.role_id
  where m.user_id = auth.uid() and (r.is_owner or r.perms && array['agenda', 'radar', 'clientes', 'campanhas', 'relatorios'])
    and module_allowed(m.client_id, 'agenda')
$$;

create or replace function private.agenda_leitura_clients() returns setof uuid
language sql stable security definer set search_path = public as $$
  select m.client_id from members m join roles r on r.id = m.role_id
  where m.user_id = auth.uid() and (r.is_owner or 'agenda' = any (r.perms))
    and module_allowed(m.client_id, 'agenda')
$$;
