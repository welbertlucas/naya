# Avaliação da RLS por módulo (bloqueador B3)

> **Atualização de 24/10/2026:** o B3 foi resolvido no banco (M1, F57, D2 e M3 aplicados em produção). O restante deste texto é a avaliação original de 22/10 e **está desatualizado**; ver a seção 9.

Resultado da avaliação técnica pedida em 22/10/2026 antes do primeiro piloto real dos módulos por empresa (F63; plano em `docs/LIBERACAO_GRADUAL_MODULOS.md`, seção 12, bloqueador B3).
**Método:** análise estática de código, migrations, policies e testes. **Nenhuma leitura de produção** foi feita, nenhum teste foi rodado para produzir este texto e nenhuma prova de conceito foi executada. O estado de produção pode diferir das migrations (não verificado).
**Este documento não autoriza liberar nenhuma empresa real.**

## 1. Conclusão

- **O isolamento entre empresas é efetivo e provado**, inclusive pelo acesso direto à API, sem passar pela aplicação.
- **Só a equipe Naya altera** o estado dos módulos e o modo da regra; nem o dono da empresa consegue.
- **O `on` hoje é uma regra de aplicação, não uma barreira no banco.** Nenhuma policy, nem `has_perm`, `can_access` ou `perm_clients`, consulta o estado do módulo. Com a Agenda desligada em `on`:
  - quem tem a permissão `agenda` (ou é dono ou equipe Naya) ainda **escreve** em `appointments` pela API direta e pela RPC `change_appointment`;
  - **qualquer membro**, mesmo sem permissões, ainda **lê** a Agenda por tabela, RPC e view.
- **Gravidade:** desvio de direito de uso por alguém de dentro da própria empresa, **não** vazamento entre empresas. Baixa a média; menor no piloto do grupo B (0 agendamentos futuros e 0 tarefas da Agenda).

## 2. Como o estado dos módulos é aplicado hoje

| Modo | Efeito no banco | Efeito na aplicação |
|---|---|---|
| `off` | `module_state` devolve `allowed` na primeira linha (caminho barato); nada é registrado | nada some |
| `shadow` | `module_state` devolve `shadow_blocked`; `module_allowed` continua `true`; `module_gate` registra `shadow_block` (no máximo 1 por hora por empresa, módulo e contexto) | nada some; só registra |
| `on` | `module_state` devolve `blocked` para módulo desabilitado ou vencido (`valid_until <= now()`) | menu, páginas, ações, IA, MCP, páginas públicas, fila e worker negam |

A decisão vive em `module_state`, `module_allowed` e `module_gate` (só `service_role`) e em `can_use_module` e `disabled_modules` (só `authenticated`, só da própria empresa). O gatilho `automation_runs_module_guard` e o worker cancelam as tarefas da Agenda em `on`. **As policies de RLS não participam.**

## 3. Matriz de risco por recurso (Agenda)

| Recurso | Leitura com módulo off | Escrita com módulo off | Risco | Status |
|---|---|---|---|---|
| `appointments` | qualquer membro | `has_perm('agenda')`, dono e equipe | médio (escrita), baixo (leitura) | comprovado |
| RPC `change_appointment` (invoker) | n/a | igual à tabela | médio | comprovado |
| `appointment_history`, `booking_holds` | membro / `agenda` | só triggers e servidor | baixo | comprovado |
| RPCs `report_*`, `panel_summary`, `talk_today`, `alerts`, `contact_*` e a view `contact_crm` (invoker) | qualquer membro | n/a | baixo | provável |
| Triggers `referrals_on_appointment` e `appointments_track` | n/a | avançam indicações, recompensas e histórico numa escrita direta | baixo a médio | provável |
| `automation_runs` | membros leem | **nenhum papel do app escreve** | baixo | comprovado |
| Gatilho da fila e worker | n/a | cancelam tarefa da Agenda em `on` | baixo | comprovado em teste; sem tráfego real |
| Caminhos com chave de servidor (`/agendar`, chat de agendamento, remarcação, confirmação, MCP, assistente) | n/a | passam por `bookingConfig`, `formContext` ou pelo gate do worker | baixo | comprovado |
| Cron e reconciliação | n/a | só o worker (com gate) e a ação da equipe Naya | baixo | comprovado |
| `client_modules`, `clients.module_enforcement`, `client_module_events` | membro lê a própria empresa | **só equipe Naya** | muito baixo | comprovado |

## 4. Evidências

1. **Policies de `appointments`** (`supabase/migrations/20260927000001_base.sql`, laço de "tabelas de leitura para toda a empresa e escrita por módulo"): "ver" com `can_access(client_id)` e "alterar" com `has_perm(client_id, 'agenda')`. `has_perm`, `can_access` e `perm_clients` (`base.sql` e `20261117000001_rls_barata_lote1.sql`) não leem `client_modules` nem `module_enforcement`.
2. **Snapshot** `tests/integration/__snapshots__/rls-visibilidade.json`, `appointments`: dono e recepção de A em A `s1 u1 d1`; "sem permissões" em A `s1 u0 d0`; qualquer papel em B `0/0/0`. `automation_runs`: todos `u0 d0`.
3. **Testes:** `isolamento.test.ts` (recepção insere `appointments` direto; agendamento apontando para contato de outra empresa é recusado, nem o servidor grava a mistura); `modulos.test.ts` (o dono não muda o próprio `enforcement`; ninguém do app escreve em `client_modules` ou no histórico; a equipe Naya fica sujeita ao módulo).
4. **RPCs:** `change_appointment` é `SECURITY INVOKER` (`20261106000001_correcoes_auditoria.sql`), então vale a RLS da tabela. `report_*`, `panel_summary`, `talk_today` e `alerts` também são invoker. As 25 funções definer executáveis por `authenticated` (`docs/auditoria-funcoes-security-definer.md`) não são da Agenda, exceto `delete_contact` e `merge_contacts`, que exigem as próprias permissões.
5. **Triggers de `appointments`:** `referrals_on_appointment` (`20261001000001_campanhas.sql`) e `appointments_track` (`20261023000001_pipeline_manual_aprovacao_cpf.sql`) são definer e não checam o módulo. Os que enfileiram tarefa (lembrete, confirmação, falta, NPS, máquinas) são neutralizados pelo gatilho da fila.
6. **Caminhos com chave de servidor que gravam `appointments`:** `bookOnline` e `holdSlot` (`src/app/agendar/[slug]/actions.ts`), `booking-chat.ts`, `reschedule-chat.ts`, `confirmacao-chat.ts`, `automations.ts` (detecção de falta) passam pelo gate. Os testes `tests/unit/modulos-bloqueio-*` cobrem as ações, o assistente, o MCP e a página de confirmação.
7. **Sem Realtime** para tabelas da Agenda (só `team_messages` está na publicação). A única view (`contact_crm`) usa `security_invoker`.
8. **Cron:** `cron.schedule` só agenda o worker, o resumo diário, a fila de mensagem-ia, a limpeza e o aniversário; nenhum muda a Agenda por conta própria.

## 5. Cenários de acesso indevido

| Cenário | Pré-condições | Resultado |
|---|---|---|
| A. Escrita direta | empresa em `on`, Agenda desligada, usuário com `agenda` (ou dono ou equipe), token de sessão, chamada à API ou à RPC | cria, remarca ou cancela agendamentos. As tarefas são canceladas pelo gatilho, mas histórico e indicações andam. |
| B. Leitura direta | qualquer membro autenticado | lê agendamentos, histórico, números e Radar da Agenda, sem passar por `exportar_dados` nem pelo log de exportação |
| C. Entre empresas | — | **não há caminho** (provado) |
| D. Alterar o próprio modo ou módulo | dono ou membro | **não há caminho** (provado) |

A e B exigem um membro autenticado da própria empresa, contornando a interface de propósito.

## 6. Classificação dos achados

**Comprovados** (código, policies ou testes): o item 1 da seção 4 e a consequência de escrita e leitura diretas com o módulo desligado; o isolamento entre empresas; o controle exclusivo da equipe Naya sobre módulo e modo; os gates dos caminhos com chave de servidor; a ausência de Realtime; o fato de os crons não mexerem na Agenda.

**Prováveis** (leitura de código, sem teste com módulo desligado):
- escrita direta faz indicações e recompensas avançarem;
- as RPCs de métricas devolvem números da Agenda a qualquer membro;
- restringir o `SELECT` de `appointments` mudaria `contact_crm` (`pipeline_stage` e `temperature` usam `next_appointment_at` e `visit_count`) e vários relatórios;
- contatos com agendamento futuro ficam na etapa `agendado`, que o funil esconde em `on` (efeito funcional, não de segurança).

**Não verificados** (exigem ambiente controlado):
- policies, funções e grants reais em produção (podem diferir das migrations);
- custo de desempenho de consultar o módulo dentro de policies;
- o gatilho da fila e a reconciliação com tráfego e dados reais (B4 do plano);
- a janela entre checar o módulo e gravar;
- o fluxo completo de webhooks com o módulo desligado;
- os grants de todas as tabelas.

## 7. Decisão provisória sobre a leitura

**Provisória, a ser confirmada pelo dono:** para o primeiro piloto, o residual de **leitura** (cenário B) é **aceito como limite conhecido**, e **o M3 não será implementado agora** (nenhuma permissão de leitura muda). Motivos: é acesso de alguém da própria empresa, não de outra; restringir o `SELECT` de `appointments` altera `contact_crm`, o Radar, o Dashboard e relatórios (risco alto de regressão); e a decisão depende do F57 (leitura sem gate por permissão em Contatos, Dashboard e Primeiros passos). A decisão será revista depois do M1 e da decisão do F57.

## 8. Mitigação em etapas

| # | Etapa | Evita | Complexidade | Risco de regressão |
|---|---|---|---|---|
| M0 | **Testes de caracterização** do comportamento atual com a Agenda desligada em `on` (só local, sem mudar a lógica) | informa | baixa | nenhum |
| M1 | **Bloquear escritas diretas em `appointments`** quando a Agenda está desligada em `on`, com o padrão de RLS do projeto; triggers definer e `service_role` não são afetados | cenário A | média | baixo |
| M2 | Os triggers definer `referrals_on_appointment` e `appointments_track` consultam o módulo | residual do A | baixa | baixo |
| M3 | Leitura: aceitar o residual ou tornar RPCs e `contact_crm` cientes do módulo. **Não** restringir o `SELECT` das tabelas de início | cenário B | alta | alto |
| M4 | Mostrar `shadow_block` na tela e criar rotina com `/api/health/worker` | observabilidade | baixa | nenhum |

Cada etapa vira uma PR em rascunho, com rollback testado localmente, e só é aplicada em produção com autorização expressa.

## 9. Condições ainda necessárias para autorizar um piloto (B3)

Todas precisam estar cumpridas e registradas. Estado em 22/10/2026:

| # | Condição | Estado |
|---|---|---|
| 1 | Decisão do dono sobre a leitura registrada (aceitar o residual ou implementar o M3) | **FEITO (24/10/2026): M3 implementado e aplicado** (leitura por permissão e módulo; #189) |
| 2 | Escrita bloqueada no banco (M1) com teste de integração de `INSERT`, `UPDATE`, `DELETE` e `change_appointment`, para dono, recepção e equipe Naya | **FEITO: M1 aplicado em produção** |
| 3 | Nada muda em `off`, em `shadow` ou com o módulo ligado; as outras empresas não são afetadas | **FEITO** (testes do M1 e do M3 verdes no CI) |
| 4 | Isolamento intacto: `isolamento.test.ts` e o snapshot `rls-visibilidade.json` verdes, com o diff do snapshot revisado | **FEITO**: CI verde; o diff do snapshot do M3 mudou só 2 células, revisadas |
| 5 | Desempenho medido (`EXPLAIN` da policy) contra a linha de base de `docs/PERFORMANCE.md` | **pendente** |
| 6 | Rollback testado em banco local e período de `shadow` ou reensaio na empresa de exemplo, com autorização | rollbacks testados (M1 e M3); o reensaio **depende de autorização** |
| 7 | Piloto sem exposição: empresa com 0 agendamentos futuros e 0 tarefas da Agenda | **depende da escolha da empresa** (B1) |

**Atualização de 24/10/2026:** as condições 1 a 4 e 6 (rollback) estão cumpridas; **a 5 (desempenho) segue pendente**. B2 está resolvido (o dono é o responsável pela operação). Continuam abertos B1 (empresa e decisão comercial; o dono prevê testar em empresa real em breve) e B4 (etapa 1, a prévia da reconciliação, cumprida em 24/10/2026 depois de corrigir um bug de produção; etapa 2, a reabertura em lote, pendente).

## 10. Limitações desta avaliação

Análise estática; sem leitura de produção (pode haver diferença em relação às migrations); sem prova de conceito; sem enumerar os grants de todas as tabelas; sem medição de desempenho. As conclusões sobre produção valem só até a próxima conferência.
