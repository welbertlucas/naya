-- Módulos por empresa, M1 (banco): com a Agenda desligada (ou vencida) em enforcement = on, o banco recusa escritas DIRETAS em appointments
-- feitas por quem tem sessão de usuário (API do Supabase ou RPC change_appointment, que é SECURITY INVOKER).
--
-- Por quê: até aqui só a aplicação respeitava o módulo; as policies de appointments ("alterar" = has_perm(client_id, 'agenda')) não o consultam.
--
-- Como: três policies RESTRICTIVE (uma por comando de escrita), que se somam por E às policies que já existem. Nada do que existe é alterado:
--   * leitura (SELECT) NÃO muda (M3 não implementado; residual de leitura aceito provisoriamente);
--   * a regra por permissão e por empresa continua valendo, e o módulo é uma condição a mais;
--   * a decisão é a mesma do app: can_use_module(empresa, 'agenda') = pessoa da empresa (ou equipe Naya) E module_allowed (off e shadow
--     liberam; on bloqueia módulo desligado ou vencido). A equipe Naya também fica sujeita ao módulo, como em can_use_module.
--   * o padrão é o das outras policies do projeto (função de acesso chamada na policy, só para authenticated).
--
-- O que NÃO é afetado (ignoram a RLS, por desenho): service_role (a aplicação com chave de servidor, que já passa pelo gate do app), gatilhos e
-- funções SECURITY DEFINER (appointments_track, referrals_on_appointment, os gatilhos da fila, delete_contact, merge_contacts) e a cascata ao
-- apagar contato ou empresa.
--
-- Custo: can_use_module roda uma vez por linha escrita (duas consultas indexadas); só nas escritas, nenhuma leitura é tocada.
--
-- Rollback (testado em tests/integration/modulos-agenda-rls-escrita.test.ts):
--   drop policy "agenda ativa: inserir" on public.appointments;
--   drop policy "agenda ativa: alterar" on public.appointments;
--   drop policy "agenda ativa: apagar" on public.appointments;

create policy "agenda ativa: inserir" on public.appointments as restrictive for insert to authenticated
  with check (public.can_use_module(client_id, 'agenda'));

create policy "agenda ativa: alterar" on public.appointments as restrictive for update to authenticated
  using (public.can_use_module(client_id, 'agenda'))
  with check (public.can_use_module(client_id, 'agenda'));

create policy "agenda ativa: apagar" on public.appointments as restrictive for delete to authenticated
  using (public.can_use_module(client_id, 'agenda'));
