-- M3 (plano: docs/PLANO_M3_D2_LEITURA_AGENDA.md, contrato: docs/CONTRATO_LEITURA_F57.md recursos A e B): a leitura LINHA A LINHA da Agenda passa a exigir a permissão
-- agenda E a Agenda permitida no módulo, direto na API. Fecha o F57.
--
-- Hoje (produção, 23/10/2026): appointments e appointment_history têm a policy "ver" por EMPRESA (qualquer membro lê, inclusive "sem permissões" e Marketing);
-- booking_holds e pending_actions exigem agenda, mas não olham o módulo. O D2 (#187) já fez os agregados e fatos derivados (Radar, Dashboard, Relatórios, ficha, Campanhas)
-- passarem por uma visão que não depende destas policies, então apertar a leitura direta não tira número de nenhuma tela dessas.
--
-- Como: uma policy RESTRICTIVE de SELECT por tabela, somada por E às existentes (nada do que existe é alterado). Quem lê:
--   * a equipe Naya (is_staff()), inclusive em S2, para suporte (decisão do dono);
--   * quem tem agenda na empresa E a Agenda permitida (module_allowed: off e shadow liberam; on bloqueia módulo desligado ou vencido).
-- A lista de empresas vem de private.agenda_leitura_clients(), SECURITY DEFINER no schema private (fora da API), pelo mesmo motivo do D2: em produção authenticated executa
-- can_use_module mas não module_allowed. É chamada num initplan, uma vez por consulta, não por linha.
--
-- Não é afetado, por desenho: service_role (a aplicação com chave de servidor, MCP, assistente, worker, agendador público), gatilhos e funções SECURITY DEFINER, a visão
-- private.agenda_appointments do D2 (dona das tabelas) e a cascata ao apagar contato ou empresa. A escrita continua como está (agenda + M1).
--
-- Efeito conhecido: quem não tem agenda deixa de ler agendamentos e histórico direto (telas que liam com a sessão do usuário foram ajustadas no mesmo PR); com a Agenda
-- desligada em enforcement = on, ninguém além da equipe Naya os lê pela API.
--
-- Rollback (testado em tests/integration/f57-m3-leitura-agenda.test.ts): supabase/rollbacks/20261214000013_m3_leitura_agenda.down.sql

create function private.agenda_leitura_clients() returns setof uuid
language sql stable security definer set search_path = public as $$
  select c from perm_clients('agenda') c where module_allowed(c, 'agenda')
$$;
revoke all on function private.agenda_leitura_clients() from public, anon;
grant execute on function private.agenda_leitura_clients() to authenticated, service_role;

create policy "agenda: leitura por permissão e módulo" on public.appointments as restrictive for select to authenticated
  using ((select is_staff()) or client_id = any (array(select private.agenda_leitura_clients())));

create policy "agenda: leitura por permissão e módulo" on public.appointment_history as restrictive for select to authenticated
  using ((select is_staff()) or client_id = any (array(select private.agenda_leitura_clients())));

create policy "agenda: leitura por permissão e módulo" on public.booking_holds as restrictive for select to authenticated
  using ((select is_staff()) or client_id = any (array(select private.agenda_leitura_clients())));

create policy "agenda: leitura por permissão e módulo" on public.pending_actions as restrictive for select to authenticated
  using ((select is_staff()) or client_id = any (array(select private.agenda_leitura_clients())));
