-- F57, fase 2 (banco): a leitura de contatos passa a exigir permissão, não só pertencer à empresa.
--
-- Hoje (auditoria de produção, 23/10/2026): contacts, contact_identities e contact_memory têm a policy "ver" por EMPRESA (access_clients()), então qualquer membro, de
-- qualquer perfil (inclusive "sem permissões"), lê nome, telefone e e-mail de todos os contatos direto pela API. A fase 1 (PR #182) só escondeu as telas.
--
-- Decisão do dono (docs/RECOMENDACAO_F57_DASHBOARD_CONTATOS.md, 23/10/2026): pode ler contato quem tem clientes, conversas, agenda, radar ou campanhas (cada uma usa o
-- contato no seu fluxo), mais a equipe Naya. É a mesma lista de src/lib/read-access.ts (CONTACT_READ_PERMS); se uma mudar, a outra muda junto.
--
-- Como: uma policy RESTRICTIVE de SELECT por tabela, que se soma por E às policies que já existem. Nada do que existe é alterado: a escrita (perm clientes), o
-- isolamento por empresa e o resto continuam como estão. O padrão é o das outras policies do projeto (is_staff() e perm_clients() num initplan, uma vez por consulta).
--
-- O que NÃO é afetado, por desenho: service_role (a aplicação com chave de servidor, MCP, assistente, worker, gateway), gatilhos e funções SECURITY DEFINER (donas das
-- tabelas, ignoram a RLS) e a cascata ao apagar contato ou empresa.
--
-- Efeito conhecido: funções e views INVOKER que juntam contatos (contact_crm, panel_*, report_*, nps_report) passam a ver só os contatos que o chamador pode ler. Perfil
-- que tem, por exemplo, só nps, relatorios, questionarios ou automacoes (sem nenhuma das cinco acima) deixa de ver nomes de contatos nessas telas. Documentado nos testes.
--
-- Custo: perm_clients() roda 5 vezes por consulta (initplan), não por linha. Medir com EXPLAIN contra docs/PERFORMANCE.md antes de aplicar.
--
-- Rollback (testado em tests/integration/f57-leitura-contatos.test.ts):
--   drop policy "contatos: leitura por permissão" on public.contacts;
--   drop policy "contatos: leitura por permissão" on public.contact_identities;
--   drop policy "contatos: leitura por permissão" on public.contact_memory;

create policy "contatos: leitura por permissão" on public.contacts as restrictive for select to authenticated
  using ((select is_staff()) or client_id = any (array(
    select perm_clients('clientes') union select perm_clients('conversas') union select perm_clients('agenda')
    union select perm_clients('radar') union select perm_clients('campanhas'))));

create policy "contatos: leitura por permissão" on public.contact_identities as restrictive for select to authenticated
  using ((select is_staff()) or client_id = any (array(
    select perm_clients('clientes') union select perm_clients('conversas') union select perm_clients('agenda')
    union select perm_clients('radar') union select perm_clients('campanhas'))));

create policy "contatos: leitura por permissão" on public.contact_memory as restrictive for select to authenticated
  using ((select is_staff()) or client_id = any (array(
    select perm_clients('clientes') union select perm_clients('conversas') union select perm_clients('agenda')
    union select perm_clients('radar') union select perm_clients('campanhas'))));
