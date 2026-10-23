# Superfície de leitura da Agenda e decisão sobre o M3 (B3)

Continua `docs/AVALIACAO_RLS_POR_MODULO_B3.md` (PR #172). Foco: **o que um usuário consegue LER da Agenda quando o módulo está desligado ou vencido em `on`**, se isso pode atravessar empresas, e se o M3 (RLS de leitura por módulo) é necessário.
**Método:** leitura de código, migrations, policies e testes, mais **um arquivo novo de testes de caracterização** (`tests/integration/modulos-leitura-superficie.test.ts`, rodado só em PGlite local). **Nenhuma leitura de produção**; nenhuma policy alterada.
**Este documento não autoriza liberar nenhuma empresa real.**

Convenção das evidências: "PR #173" e "PR #174" são os testes de caracterização do M0 e do M1, ainda em rascunho e **não mesclados**; as evidências delas só existem nessas branches.

## 1. Conclusões

1. **Risco residual de leitura.** Com a Agenda desligada ou vencida em `on`, **qualquer pessoa autenticada da própria empresa (mesmo sem nenhuma permissão) e a equipe Naya continuam lendo os dados da Agenda** por quatro caminhos diretos: tabelas (PostgREST, e GraphQL se estiver exposto), RPCs de métricas, a view `contact_crm` e a ficha do contato. Esconder o item na interface ou negar nos gates da aplicação **não impede** esse acesso: o banco decide a leitura só por empresa (`can_access`), sem consultar permissão nem módulo. Isso está **comprovado por teste** (PR #173) e pelo snapshot de visibilidade.
2. **Limite do risco.** **Não encontrei nenhum caminho que atravesse o isolamento entre empresas**, e o estado do módulo não afeta a fronteira entre empresas. Evidência: policies por `client_id` com `can_access`/`has_perm`; testes de isolamento (`isolamento.test.ts`, `metricas.test.ts`, snapshot `rls-visibilidade.json`); e os testes novos deste documento, que provam que as RPCs de leitura e a view devolvem à empresa B exatamente o mesmo que devolveriam para uma empresa inexistente. **Fica fora do que foi provado:** o estado real de policies, grants e exposição da API em **produção** (não consultado) e a exposição GraphQL. Portanto: "limitado à própria empresa" é **comprovado no código e nos testes**, e **não verificado em produção**.
3. **Verificações adicionais necessárias** (seção 6): introspecção somente leitura de `pg_policies`, grants e exposição da API/GraphQL em produção, para confirmar que ela coincide com as migrations; teste da exposição GraphQL; decisão do F57; e medição de desempenho se algum dia houver policy de leitura por módulo.
4. **M3: dispensar é tecnicamente defensável para um piloto limitado, desde que registrado como limite aceito; ele não é pré-requisito técnico.** Motivos: (a) o acesso é de gente da própria empresa, sobre dados da própria empresa; (b) a leitura já é aberta a **qualquer membro**, com ou sem permissão (F57), então o estado do módulo só retiraria da leitura o que o modelo de permissões já deixa aberto; (c) restringir o `SELECT` das tabelas desmontaria a view e as RPCs que o Radar, o Dashboard e os relatórios usam (alto risco de regressão). **O M3 continua necessário** se o desligamento do módulo precisar valer como **limite de confidencialidade dentro da empresa**; nesse caso a forma correta **não** é restringir `SELECT` de tabela primeiro (seção 7).
5. **Dependência do F57.** O M3 por módulo só faz sentido **depois** do F57: sem decidir se a leitura deve seguir permissão, "módulo desligado" retiraria o acesso de quem hoje lê sem permissão alguma, inconsistente com o resto do sistema. **Ordem recomendada: F57, depois M3.**
6. **Critérios objetivos antes de qualquer liberação:** seção 8.

## 2. Inventário dos caminhos de leitura

Classificação: **comprovado** (código, policy ou teste), **provável** (leitura de código, sem teste), **não verificado** (precisa de ambiente real). Siglas: Imp = impacto; Prob = probabilidade; Mit = mitigação.

| # | Origem e identidade | O que alcança | Verificações hoje | Cenário de abuso | Evidência | Classe | Imp / Prob / Mit |
|---|---|---|---|---|---|---|---|
| L1 | PostgREST com a sessão do usuário (`authenticated`); RLS | `appointments`, `appointment_history`, `automation_runs`, `sales`, `contacts` (SELECT) | policy "ver" = `can_access(client_id)`; **sem permissão, sem módulo** | membro sem permissões lê toda a Agenda da empresa, com o módulo desligado | `base.sql` (laço de policies: `appointments` → "ver" `can_access`); snapshot: `appointments` "sem permissões A → A" `s1`; PR #173: leitura direta com a Agenda desligada em `on` | **comprovado** | médio / alta (é o comportamento normal) / M3 depois do F57, ou aceitar |
| L2 | PostgREST, `authenticated` com a permissão `agenda` | `booking_holds`, `pending_actions` | policy "ver" = `has_perm(client_id,'agenda')`; sem módulo | quem tem `agenda` lê reservas e pedidos pendentes da IA com o módulo desligado | `atendimento_agenda_campanhas.sql`, `pending_actions.sql`; snapshot (`sem permissões` = 0, recepção = 1) | **comprovado** | baixo / média / mesma de L1 |
| L3 | RPCs de métricas (`report_*`, `panel_summary`, `panel_compare`, `service_dashboard`, `alerts`, `talk_today`, `contact_summary`, `contact_journey`, `booking_demand`, `free_professionals`, `ads_return`), todas **SECURITY INVOKER** | agregados e listas de agendamentos, visitas, faltas, receita | só a RLS (L1); **nenhuma** checagem de permissão ou de módulo no corpo | membro sem permissões consulta os números da Agenda pela API | teste novo `modulos-leitura-superficie.test.ts` (corpo sem `has_perm`/`can_access`/módulo; `prosecdef = false`); PR #173 (`panel_summary`/`report_series` com a Agenda desligada) | **comprovado** | baixo-médio / alta / M3 (funções cientes do módulo) |
| L4 | View `contact_crm` (`security_invoker = true`) | por contato: próximo agendamento, última visita, nº de visitas, `pipeline_stage` "agendado", temperatura | só a RLS das tabelas de base | idem | `20261023…sql` (colunas de `appointments`); `20261203…sql` (preserva `security_invoker`); teste novo (reloptions e 0 linhas da A para a B); sensibilidade: sem a opção a view mostra as linhas da A ao dono da B (**medido**) | **comprovado** | baixo-médio / alta / manter o teste da opção; M3 |
| L5 | GraphQL (`graphql_public` listado em `supabase/config.toml`) | as mesmas tabelas e views, sujeitas à mesma RLS | a mesma RLS | o mesmo que L1 por outro endpoint | `supabase/config.toml` `[api] schemas = ["public","graphql_public"]` (config local) | **não verificado** (config de produção desconhecida) | igual a L1 / igual / confirmar a exposição em produção |
| L6 | Visitante sem login (`anon`) | nada | função de acesso da policy sem `EXECUTE` para `anon` → recusa | anon tentar ler | snapshot (`visitante` = `ERR` em todas as tabelas); `metricas.test.ts:173`; teste novo (cada RPC e a view recusam anon) | **comprovado** | — |
| L7 | Realtime | nada da Agenda | tabela fora da publicação | assinar mudanças de `appointments` | só `team_messages` está em `supabase_realtime` (`chat_equipe.sql`) | **comprovado** (no repositório) | — |
| L8 | Funções SECURITY DEFINER executáveis por `authenticated` que tocam agendamentos (`delete_contact`, `merge_contacts`, `merge_contacts_preview`) | agendamentos do contato, para apagar ou mover | `has_perm(...,'excluir_contatos'/'clientes')` e acesso à empresa do contato; não consultam módulo | usar uma delas para mexer em agendamento com o módulo desligado | `docs/auditoria-funcoes-security-definer.md`; `f08-exclusao-contato.test.ts` (outra empresa e visitante recusados); `identidade-contatos.test.ts:101` | **comprovado** (isolamento); módulo **não consultado de propósito** (operações do cadastro) | baixo / baixa / manter como está |
| L9 | Telas do servidor com a sessão do usuário (Agenda, ficha, Radar, Dashboard, relatórios) | o que o gate deixa renderizar | `isModuleOff`/`myPerms`: **escondem**, não impedem a leitura direta | confiar na tela como controle | testes `modulos-telas-*`, `modulos-leitura-*`; PR #173 (a leitura direta segue funcionando) | **comprovado** (esconde, não protege) | — |
| L10 | Chave de servidor (`service_role`) em páginas públicas e no webhook | `/agendar/[slug]` (disponibilidade), `/agendar/…/confirmado/[id]`, chat de agendamento, remarcação, confirmação | `bookingConfig` (módulo + `booking_enabled`), `moduleAllowed(…,"booking:confirmado")`; `confirmado` exige id UUID, origem online, 24 h e o slug da empresa | disponibilidade ou dados de um agendamento com o módulo desligado | `booking.ts`, `agendar/[slug]/actions.ts`, `confirmado/[id]/page.tsx`; `modulos-agendamento-online`, `modulos-bloqueio-confirmado` | **comprovado** (gate presente e testado); a leitura do `confirmado` acontece **antes** do gate, mas só devolve 404 | baixo / baixa / manter |
| L11 | Chave de servidor: MCP, assistente, exportação, resumo diário, relatórios | leitura de agendamentos para ferramentas e arquivos | `mcp:tools`, `assistente`, `export:agenda`, `summary:daily`, `report:create` | usar a ferramenta com o módulo desligado | `mcp-auth.ts`, `assistant-actions.ts`, `export-access.ts`; `modulos-bloqueio-*`, `modulos-telas-*` | **comprovado** (via aplicação); **a leitura direta de L1 contorna o registro de exportação** (`export_log`) | baixo / baixa / M3 ou aceitar |
| L12 | Worker e cron (`service_role`) | agendamentos das tarefas | `processOne` nega no topo as tarefas da Agenda; gatilho da fila cancela | tarefa da Agenda rodando | `automations.ts`; `modulos-fila-agenda.test.ts` | **comprovado** | — |
| L13 | Chave de servidor, **sem** gate do módulo: variáveis de mensagem (`contactVars`, e-mail marketing) | próximo agendamento do contato para preencher `{servico}`, `{data}`, `{hora}` | nenhuma de módulo | mensagem em massa citar um agendamento existente com a Agenda desligada | `templates.ts:40-60`, `email-marketing.ts:328` | **provável** (leitura de código; não testado) | baixo / baixa / decidir se mensagens devem omitir a Agenda |
| L14 | Chave de servidor, **sem** gate: página pública de indicação | se o contato indicado já compareceu (decide "já era cliente") | nenhuma de módulo | sondar se um telefone já foi cliente | `indicacao/[code]/actions.ts:33` | **provável** | baixo / baixa / fora do escopo do módulo; registrar |
| L15 | Equipe Naya (`is_staff`) | todas as empresas | policies com `is_staff()` | uso indevido interno | `base.sql` ("equipe naya gerencia empresas"); `staff_overview` | **comprovado** (por desenho) | não é atravessamento indevido; fora do escopo |
| L16 | Tabelas de Indicações (`referrals`, `referral_rewards`, `referrers`, `referral_programs`) | status e recompensas | leitura só do dono e da equipe Naya (permissão de Campanhas) | n/a | snapshot (recepção e "sem permissões" = 0) | **comprovado** | baixo |

## 3. A pergunta central

**Esconder elementos na interface, ou aplicar gates de aplicação, impede o acesso direto aos dados? Não.**
- Os gates (`isModuleOff`, `moduleAllowed`, `myPerms`) vivem no código do servidor Next.js. A API do Supabase fica exposta com a sessão do usuário e as policies são o único controle no banco.
- As policies de leitura de `appointments` e das tabelas relacionadas **não consultam permissão nem módulo** (L1).
- As RPCs e a view de leitura são invoker e só repetem a RLS (L3, L4).
- Está comprovado por teste que, com a Agenda desligada em `on`, membro sem permissões lê os agendamentos, o histórico, a view `contact_crm` e as métricas (PR #173).

## 4. Diferenças de identidade e privilégio

| Identidade | Lê a Agenda com o módulo desligado em `on`? | Observação |
|---|---|---|
| `authenticated`, membro da empresa (qualquer perfil) | **sim** (L1, L3, L4) | a leitura é por empresa |
| `authenticated`, de outra empresa | **não** (provado) | RLS por `client_id`; RPCs devolvem o mesmo que para empresa inexistente |
| `authenticated`, equipe Naya | sim, em todas as empresas | por desenho; sujeita ao módulo apenas nas escritas (M1) |
| `anon` | **não** | função de acesso da policy sem `EXECUTE` → recusa |
| `service_role` / servidor | sim (ignora a RLS) | protegido pelos gates da aplicação (L10 a L12), exceto L13 e L14 |
| Gatilhos e funções definer | por desenho | `delete_contact`, `merge_contacts` e a cascata ignoram a RLS |

## 5. Gatilhos indiretos (M2)

Análise e implementação do M2 estão na PR #175 (empilhada sobre o M1). Resumo da decisão: `referrals_on_appointment` passa a **ignorar** (sem erro) em `on` com a Agenda desligada ou vencida, e a registrar em `shadow`; `appointments_track` **não** muda porque é trilha de auditoria. Exclusões e cascatas não passam pelo gatilho (só `INSERT` e `UPDATE OF status`). Em produção **nada disso está aplicado**.

## 6. Verificações adicionais necessárias

1. **Introspecção somente leitura de produção** (com autorização): `pg_policies` de `appointments` e das tabelas da seção 2, `has_table_privilege` por papel, `reloptions` de `contact_crm`, e a lista de funções executáveis por `authenticated` (conferir que bate com as migrations e com o snapshot). Resolve o "não verificado" de L5 e a possibilidade de divergência.
2. **Exposição GraphQL e de schemas** no projeto de produção (L5).
3. **Decisão do F57** (leitura por permissão): define se L1 a L4 são intencionais.
4. **Teste de regressão permanente** da opção `security_invoker` da view (já incluído em `modulos-leitura-superficie.test.ts`) e dos cruzamentos entre empresas das RPCs (idem).
5. **Se o M3 for escolhido:** medir o custo das policies (`EXPLAIN`) contra `docs/PERFORMANCE.md` e testar o Radar, o Dashboard e os relatórios com o módulo ligado e desligado.
6. Decidir se mensagens e e-mail em massa devem omitir dados da Agenda com o módulo desligado (L13).

## 7. Recomendação sobre o M3 (alternativas priorizadas)

| Opção | O que é | Gravidade evitada | Complexidade | Risco de regressão | Recomendação |
|---|---|---|---|---|---|
| A. **Aceitar o residual de leitura** no piloto, registrado e confirmado pelo dono | nada muda | nenhuma | nenhuma | nenhum | **adequada para um piloto limitado** (empresa sem agendamentos); manter as outras proteções (M1, M2) |
| B. **F57 primeiro** (leitura por permissão), depois módulo como condição extra | `SELECT` de `appointments` e afins exige a permissão `agenda` e o módulo | L1, L2 | alta | alto (Radar, Dashboard e relatórios dependem da leitura) | **caminho correto de longo prazo**; precisa de decisão de produto sobre quem pode ler o quê |
| C. **Funções e view cientes do módulo** | `contact_crm` e as RPCs devolvem neutro com o módulo desligado em `on`, sem mexer na RLS de tabela | L3, L4 (a leitura de tabela continua) | média | médio (cerca de 17 funções invoker e a view) | **intermediária**: reduz a superfície mais usada sem tocar nas policies; **não** fecha L1 |
| D. **Restringir só o `SELECT` de `appointments`** por módulo | policy restritiva de leitura | L1 parcial | média | **alto**: a view e as RPCs que leem `appointments` passam a devolver números errados (visitas, "agendado", temperatura) | **não recomendada** como primeiro passo |

## 8. Critérios objetivos antes de qualquer liberação (leitura)

1. **Decisão do dono registrada:** aceitar o residual de leitura no piloto (opção A) **ou** escolher B ou C com prazo. Sem isso, o B3 não está fechado.
2. **Introspecção de produção** (seção 6, item 1) concluída e **sem divergência** relevante em relação às migrations; ou divergência tratada.
3. **Exposição de API e GraphQL** conferida em produção.
4. **Piloto sem exposição:** empresa com 0 agendamentos futuros e 0 tarefas da Agenda, para que o residual de leitura não alcance dado relevante.
5. **M1 aprovado, aplicado e validado** com autorização; **M2** decidido (aplicar ou não), conhecendo a limitação "sem rastro em `on`".
6. **Testes de isolamento e de superfície de leitura verdes** no CI (incluindo o Supabase de teste).
7. Se a opção B ou C for escolhida: rollback testado, desempenho medido e regressão do Radar, do Dashboard e dos relatórios verificada.

## 9. Limitações

Análise estática e testes só em PGlite local; **nenhum teste rodou no Supabase de teste para os arquivos novos** (o job só roda com a PR pronta); nada de produção foi consultado (policies, grants, exposição de API e GraphQL, e `reloptions` reais são **não verificados**); a PR #173 e a PR #174 não estão mescladas, então as evidências delas são de rascunho. Desempenho não foi medido para leitura (nenhuma policy de leitura foi proposta ou aplicada).
