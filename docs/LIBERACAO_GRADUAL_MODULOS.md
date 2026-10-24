# Liberação gradual dos módulos por empresa

Plano operacional para ligar a regra de módulos (`clients.module_enforcement`) empresa por empresa, sem surpresa para quem já usa o sistema.
Continua o F63 do `docs/FALTA.md` (passos 1 a 8, todos no ar em 22/10/2026) e o desenho da seção 7 de `docs/AUDITORIA_FUNCIONAL_NAYA.md`.

**Este documento é só um plano. Nada aqui foi executado em nenhuma empresa real**, e nada neste texto autoriza ligar `shadow` ou `on` em produção: cada troca de modo em uma empresa continua dependendo da autorização expressa do dono.

## Aprovação do plano (registro)

- **Plano aprovado pelo dono em 22/10/2026**, com estes parâmetros iniciais:
  - **janela de observação de 7 dias** (em `shadow` e depois do `on`);
  - **lotes de até 3 empresas**, com **validação antes de avançar para o próximo lote** (seção 2).
- **A aprovação do plano não autoriza nenhuma liberação.** Escolher a primeira empresa real e trocar o modo de qualquer empresa real continuam dependendo de decisão e autorização expressas do dono, uma por uma (seção 8).
- **Pendente:** (1) seleção da primeira empresa real; (2) avaliação de segurança da RLS por módulo. Os bloqueadores da primeira liberação estão na seção 12.
- Os parâmetros acima valem como ponto de partida e podem ser revistos pelo dono depois da primeira empresa, com base no que se observar.

## 0. O que já existe (não refazer)

| Peça | Onde | O que faz |
|---|---|---|
| Modo da regra por empresa | `clients.module_enforcement` = `off` \| `shadow` \| `on`; padrão `off` | `off`: nada bloqueia. `shadow`: nada bloqueia, mas cada bloqueio que **aconteceria** é registrado. `on`: módulo desligado ou vencido some e bloqueia. |
| Estado do módulo | `client_modules` (`status` enabled/disabled, `valid_until`, `source`) | Linha ausente = habilitado. Vencimento sem tolerância (`valid_until <= now()` conta como vencido), e só bloqueia em `on`. |
| Decisão no banco | `module_state`, `module_allowed`, `module_gate` (só `service_role`); `can_use_module`, `disabled_modules` (só `authenticated`, só da própria empresa) | Uma única regra para tela, ações, IA, MCP, páginas públicas e worker. |
| Registro | `client_module_events`: `disabled`, `enabled`, `validity_changed`, `shadow_block`, `reconciled`, `enforcement_changed` | Quem ligou, desligou, mudou o vencimento ou o modo, e os bloqueios simulados. |
| Fila | gatilho `automation_runs_module_guard` (BEFORE INSERT) + worker (`processOne`) | Com a Agenda desligada em `on`, tarefa que depende dela entra `cancelado` com `reason = 'modulo_desligado'`; em `shadow` só registra. |
| Telas | Painel Naya, `/painel/empresa/[slug]/modulos` (só equipe Naya) | Liga/desliga a Agenda (com aviso e confirmação se há agendamentos futuros), vencimento, troca do modo (só `on` pede confirmação e mostra o que vai sumir), prévia e reabertura de tarefas ("reconciliar"), histórico. |
| Testes | `tests/unit/modulos-*`, `tests/integration/modulos*.test.ts`, `isolamento.test.ts`, `rls-visibilidade.test.ts` | Rodam no CI, incluindo o job "Isolamento no Supabase completo". |

Só a Agenda é módulo hoje (`MODULE_KEYS = ["agenda"]`). Serviços, profissionais, Contatos, Configurações e Equipe ficam no núcleo.

**Estado de produção na última conferência (21 e 22/10/2026; reconferir antes de usar este plano):** o banco tinha **uma** empresa, a de exemplo (`studio-exemplo`, demo). Ela passou por `shadow` e `on` em 21 e 22/10/2026 e hoje está em `on`, com a Agenda desligada e sem vencimento. Nenhuma empresa real tem a regra ligada, e este documento não indica nenhuma.

## 1. Pré-requisitos (antes de qualquer empresa real)

Todos precisam estar verdadeiros; o responsável confere e anota a data no registro da empresa (seção 9).

1. **Código e banco no ar e conferidos:** passos 1 a 8 e a migration `20261214000006` aplicadas (versões conferidas por leitura em `supabase_migrations.schema_migrations`); último run da `main` verde, com "Publicar em produção" concluído.
2. **Testes verdes na `main`:** unitários, integração e "Isolamento no Supabase completo" (confere que uma empresa não lê nem altera o estado de módulos de outra).
3. **Decisão comercial tomada para a empresa:** a empresa realmente **não** contrata a Agenda (ou o vencimento foi combinado com ela). Desligar módulo é decisão comercial, não técnica.
4. **Dono da empresa avisado** do que vai sumir (a lista exata aparece na tela ao escolher `on`: "Vão sumir para a empresa agora: ...").
5. **Impacto medido:** na tela de módulos, conferir os agendamentos futuros e as tarefas automáticas na fila. O ideal para a primeira empresa real é zero dos dois (seção 2).
6. **Responsável e janela definidos:** quem da equipe Naya troca o modo, quem observa e quem decide a saída (seção 8).
7. **Ciência das limitações da seção 10** (principalmente: `on` esconde no app, mas **não** fecha a leitura pela API direta; isso depende da RLS por módulo, ainda não feita).

## 2. Ordem das empresas

Critérios objetivos, em vez de nomes. A ordem é por **risco crescente**.

| Grupo | Critério | Por quê |
|---|---|---|
| A. Empresa de exemplo | `demo = true` | Já validada em `shadow` e `on` (21 e 22/10/2026); serve para reensaiar qualquer mudança de código antes de uma empresa real. |
| B. Primeira empresa real (piloto) | Não usa a Agenda: **0 agendamentos futuros**, **0 tarefas da Agenda na fila**, agendamento online desligado (`booking_enabled` falso), equipe pequena e dono acessível | Nada some do que ela usa. Mede o efeito sem risco para o dia a dia. |
| C. Empresas pequenas que usam pouco a Agenda | Poucos agendamentos futuros e poucas tarefas na fila; dono avisado | Testa o aviso e a confirmação ao desligar com dados de verdade. |
| D. Empresas médias e grandes | Volume alto de agendamentos, várias pessoas na equipe, canais ligados | Só depois de B e C sem ocorrência inesperada. |

Regras de avanço:
- **Uma empresa por vez** dentro do grupo B; **em lotes de até 3 empresas** nos grupos C e D (tamanho aprovado em 22/10/2026).
- **Validação antes do próximo lote:** o lote seguinte só começa quando o anterior concluiu o acompanhamento da seção 6 **sem ocorrência aberta**, os critérios da seção 4 foram registrados para cada empresa do lote e o dono autorizou expressamente o novo lote (nomeando as empresas).
- Só passa para o grupo seguinte quando **todas** as empresas do grupo anterior tiverem saído de `shadow` pelos critérios da seção 4 e ficado em `on` pela janela da seção 6 sem ocorrência aberta.
- Nenhum nome, data ou compromisso de calendário é fixado aqui. Quando houver empresas candidatas, o dono as indica e elas entram na tabela do registro (seção 9).

## 3. Etapa `shadow`

**Objetivo:** ver exatamente o que a regra bloquearia, sem bloquear nada.

**Como entrar:** na tela de módulos da empresa, "Mudar para Simulação (shadow)" (só equipe Naya). Antes, deixar o módulo no estado que se pretende (por exemplo, Agenda **desligada**; em `shadow` com módulo ligado não há o que observar). A troca gera o evento "Regra alterada · de → para" (`enforcement_changed`) com quem trocou.

**O que acontece em `shadow`:**
- Nada é escondido nem bloqueado; a empresa usa o sistema como antes.
- Cada ponto que seria bloqueado grava um evento `shadow_block` em `client_module_events`, com o **contexto** em `reason`, no máximo **1 por hora por empresa, módulo e contexto**.
- Contextos que existem hoje: `ui:menu`, `ui:dashboard`, `ui:radar`, `ui:relatorios`, `ui:contato`, `ui:onboarding`, `summary:daily`, `report:create`, `booking:config`, `booking:confirmado`, `chat:confirmacao`, `assistente`, `assistente:confirmar`, `mcp:tools`, `action:<permissão>`, `export:<permissão>`, `worker:<tipo de máquina>`, `trigger:automation_runs`.
- Tarefas da Agenda **não** são canceladas; o gatilho da fila só registra.

**Como observar:** o "Histórico" da tela de módulos **não mostra** `shadow_block` (de propósito, para não poluir). A observação é por consulta de leitura ao banco (equipe Naya):

```sql
-- Bloqueios simulados da empresa, por contexto (últimos 7 dias)
select reason as contexto, count(*) as vezes, min(created_at) as primeiro, max(created_at) as ultimo
from client_module_events
where client_id = '<id da empresa>' and action = 'shadow_block' and created_at > now() - interval '7 days'
group by reason order by vezes desc;

-- Tarefas que o gatilho teria cancelado (em shadow continuam agendadas)
select count(*) from automation_runs
where client_id = '<id da empresa>' and status = 'agendado' and appointment_id is not null;
```

**O que conferir durante `shadow`:**
1. A empresa continua usando tudo normalmente (nenhuma reclamação, nenhum erro novo nos logs da Vercel).
2. Os contextos que aparecem são **os esperados** para o que a empresa faz (ex.: `ui:menu` e `ui:dashboard` sempre; `worker:*` só se há tarefas da Agenda).
3. **Nenhum contexto inesperado** (um contexto que não está na lista acima é achado a investigar).
4. Nenhum evento `shadow_block` aparece em empresas que **não** estão em `shadow` (confere o isolamento).
5. `automation_runs` continua recebendo tarefas normalmente (o gatilho não pode ter travado a fila).

## 4. Critérios de saída de `shadow` para `on`

Todos precisam estar verdadeiros e registrados:

| # | Verificação | Como |
|---|---|---|
| 1 | **Janela mínima de observação** | 7 dias corridos (aprovado em 22/10/2026), incluindo ao menos um dia útil de movimento normal da empresa. |
| 2 | **Interface** | Na janela, nenhuma tela quebrada ou texto estranho nos contextos `ui:*`; conferência visual feita com a regra em `on` na empresa de exemplo **com a mesma versão do código** (menu, Dashboard, Radar, relatórios, ficha, resumo diário, onboarding). |
| 3 | **Permissões** | Pessoas com cargos diferentes (dono, perfil sem a permissão da Agenda, recepção) continuam vendo o que o cargo permite; as ações da Agenda (`action:agenda`, exportação) estão entre os contextos registrados e nada fora da Agenda foi tocado. |
| 4 | **Isolamento entre empresas** | "Isolamento no Supabase completo" verde na `main`; nenhuma linha de `client_modules` ou `client_module_events` de uma empresa visível para outra (a RLS é por empresa, escrita só da equipe Naya). |
| 5 | **Registros** | Só contextos esperados; nenhum erro novo nos logs; o conjunto de `shadow_block` é compatível com o que a empresa faz. |
| 6 | **Fila** | Sem aumento de falhas em `automation_runs`; o número de tarefas da Agenda na fila foi conferido e o dono sabe que elas serão canceladas. |
| 7 | **Dados** | Agendamentos futuros: o dono ciente de que continuam marcados, mas deixam de aparecer; nenhuma ação sobre eles é feita pelo sistema. |
| 8 | **Aprovação** | O dono autoriza expressamente a troca para `on` **naquela empresa**, depois de ver a lista "vão sumir". |

Se qualquer item falhar: ficar em `shadow` (ou voltar para `off`), corrigir e reiniciar a janela do item 1.

## 5. Etapa `on`

1. Conferir os agendamentos futuros e as tarefas na fila na tela de módulos e registrar os números (base para comparar depois).
2. Na tela, "Mudar para Valendo (on)": ler a lista "Vão sumir para a empresa agora", marcar a confirmação e confirmar. A troca fica no histórico.
3. **Conferência imediata (em até 15 minutos, só leitura):**
   - Menu e Dashboard sem a Agenda; `/agenda` mostra "Este módulo não está ativo para a sua empresa. Para ativar, fale com a equipe Naya.".
   - Radar sem as listas de comparecimento, falta e pós-atendimento e sem a etapa "Agendados"; relatórios sem a seção Agenda.
   - A empresa continua conversando, respondendo e usando o que não é da Agenda.
   - Novas tarefas da Agenda entram `cancelado` com `modulo_desligado`; as demais seguem normais.
4. Avisar o dono da empresa de que a troca foi feita.

## 6. Acompanhamento depois do `on`

Janela de acompanhamento: 7 dias (aprovado em 22/10/2026). Consultas de leitura:

```sql
-- Tarefas canceladas pelo módulo desligado (esperado: só as da Agenda)
select a.kind, count(*) from automation_runs r join automations a on a.id = r.automation_id
where r.client_id = '<id>' and r.status = 'cancelado' and r.reason = 'modulo_desligado' group by a.kind;

-- Alguma tarefa que NÃO é da Agenda foi cancelada por engano?
select a.kind, count(*) from automation_runs r join automations a on a.id = r.automation_id
where r.client_id = '<id>' and r.reason = 'modulo_desligado'
  and r.appointment_id is null and a.kind in ('encerramento', 'nps', 'aniversario') group by a.kind; -- esperado: nenhuma linha

-- Quem trocou o quê
select action, summary, by_user, created_at from client_module_events where client_id = '<id>' and action <> 'shadow_block' order by created_at desc limit 20;
```

Sinais de problema (qualquer um aciona a seção 7): empresa sem conseguir usar algo que não é da Agenda; tarefa de encerramento, NPS ou aniversário cancelada por `modulo_desligado`; erro novo nos logs; fila parada; reclamação do dono.

## 7. Reversão

| Situação | Ação | Efeito | Limite |
|---|---|---|---|
| Algo some que não devia, ou o dono pede para voltar | Tela de módulos: "Mudar para Desligada (off)" (ou "Simulação") | A empresa volta a ver tudo **imediatamente** (a regra é lida a cada acesso). | Tarefas já canceladas **continuam** `cancelado` / `modulo_desligado`. |
| Reativar a Agenda da empresa | "Ligar Agenda" (conferir o vencimento) e depois "Reconciliar tarefas" | A prévia mostra quantas voltam, quantas já passaram do horário (não voltam) e quantas são de máquinas desligadas. Só volta o que está no futuro e com a máquina ativa; nada é enviado em atraso. | A reabertura só roda com o módulo ligado e dentro do vencimento. Rodar de novo não repete nada. |
| Falha do gatilho da fila (inserções em `automation_runs` falhando) | Voltar a empresa para `off` e avisar o dono; se for geral, aplicar o rollback do gatilho com autorização expressa (`drop trigger automation_runs_module_guard on public.automation_runs; drop function public.automation_runs_module_guard();`) | A fila volta a receber tudo. | Não testado em produção; as tarefas já canceladas não voltam sozinhas. |
| Desfazer a auditoria do modo | Só com autorização expressa: `drop trigger clients_enforcement_audit on public.clients; drop function public.clients_enforcement_audit();` e recriar o `CHECK` de `client_module_events.action` sem `enforcement_changed` (antes, apagar esses eventos). | A troca de modo segue funcionando, só sem registro. | O rollback foi testado em banco local (PGlite) em 22/10/2026; **não** foi executado em produção. |

Regras: reverter **uma empresa** é sempre pela tela; qualquer SQL de produção exige autorização expressa do dono, plano e rollback à vista.

## 8. Responsabilidades e autorização

| Quem | Faz |
|---|---|
| **Dono** | Decide a ordem, a empresa, a saída de `shadow` e a troca para `on`; autoriza qualquer mudança de produção que não seja pela tela. |
| **Equipe Naya (operação)** | Troca o modo pela tela, mede o impacto, observa `shadow`, faz a conferência imediata e anota no registro. |
| **Desenvolvimento (Claude e quem mantém o código)** | Mantém os testes e o CI; prepara PRs em rascunho; **não** troca modo de empresa real nem aplica migration sem autorização expressa. |

Cada troca de modo em empresa real é **uma autorização separada** ("autorizo ligar shadow na empresa X", depois "autorizo ligar on na empresa X"). Autorização de uma etapa ou empresa não vale para a seguinte.

## 9. Registro por empresa (modelo)

Copiar uma tabela por empresa para o canal onde a equipe acompanha (não colocar nomes aqui antes de o dono indicá-los).

| Campo | Valor |
|---|---|
| Empresa e grupo (A, B, C ou D) | |
| Decisão comercial (Agenda contratada?) e quem decidiu | |
| Agendamentos futuros / tarefas na fila antes | |
| Pré-requisitos da seção 1 conferidos em | |
| `shadow` ligado em / por quem | |
| Janela observada e contextos vistos | |
| Critérios da seção 4 (1 a 8) | |
| Autorização expressa do `on` em | |
| `on` ligado em / por quem | |
| Conferência imediata (seção 5) | |
| Acompanhamento da seção 6 concluído em | |
| Ocorrências e como foram resolvidas | |

## 10. Limitações conhecidas (leia antes de ligar o `on`)

1. **`on` é uma regra de aplicação, não uma barreira de segurança.** A leitura pelo banco (`can_access`) continua por empresa, não por módulo: quem tem acesso direto à API ainda lê os dados da Agenda. Fechar isso é a "RLS por módulo", ainda não feita (F63, F57 e seção 7.5 da auditoria).
2. **O histórico da tela oculta `shadow_block`.** Observar `shadow` hoje é por consulta ao banco (seção 3). Uma visão na tela seria uma melhoria futura.
3. **Reativar não reabre sozinho.** Tarefas canceladas só voltam pela reconciliação, com prévia e confirmação.
4. **Métricas e textos** que citam a Agenda foram tratados em `on`, mas o motivo de encerramento "Agendou" (escolha da equipe) e as seções "Serviços" e "Contatos" dos relatórios ainda usam dados de atendimento.
5. **Só a Agenda é módulo.** Outros módulos entram um a um, cada um com o mesmo ciclo: `off`, `shadow`, `on`.
6. **Falhas conhecidas fora do escopo** (F52 a F68 do `docs/FALTA.md`), em especial F57 (leitura sem gate) e F67 (lacunas de teste), não bloqueiam a liberação, mas são o motivo de a regra ser tratada como camada de aplicação.
7. **Nenhuma empresa real foi liberada.** A janela de 7 dias e os lotes de até 3 empresas estão aprovados; a escolha da primeira empresa não está.

## 11. Depois da Agenda

Próximos módulos, na ordem de menor risco da seção 8.3 da auditoria (módulos "folha" primeiro): Questionários, Artes, Chat da equipe e Relatórios; depois NPS, Pesquisas, Indicações, Radar, Campanhas e E-mail marketing; por último o bloco Atendimento, Canais, IA e Cérebro. Cada um ganha o mesmo roteiro deste documento e a RLS por módulo vem depois do primeiro ciclo completo.

## 12. Revisão de prontidão para a primeira liberação real (22/10/2026)

Revisão feita por leitura do código, dos testes e dos documentos, **sem nenhuma leitura nova de produção**: o que se afirma sobre produção vem das conferências de 21 e 22/10/2026 e precisa ser reconferido na hora. Nenhuma empresa foi escolhida ou ativada, e a studio-exemplo não foi tocada (continua em `on`, com a Agenda desligada e sem vencimento).

### 12.1 Bloqueadores (resolver antes da primeira liberação real)

| # | Bloqueador | Por quê | Quem resolve |
|---|---|---|---|
| B1 | **ABERTO (o dono prevê testar em empresa real em breve; ainda sem empresa escolhida nem decisão comercial registrada)** (a empresa contrata ou não a Agenda?) | Pré-requisitos 3 e 4 da seção 1. Sem isso não há o que ligar. | Dono |
| B2 | **RESOLVIDO (24/10/2026): o dono é o responsável pela operação e pela observação.** Falta só definir a frequência da rotina. Antes: responsável não nomeado | Pré-requisito 6. Observar `shadow` é por consulta manual ao banco (a tela não mostra `shadow_block`), então alguém precisa ser dono dessa rotina, com frequência definida. | Dono (frequência a definir) |
| B3 | **RESOLVIDO NO BANCO (24/10/2026): o limite deixou de ser só regra de aplicação.** Escrita bloqueada no banco (M1, 22/10) e leitura por permissão e módulo (F57 fases 1 e 2, D2 e M3, aplicados em 23 e 24/10; `docs/PLANO_APLICACAO_M3.md`). Resta medir o desempenho (`EXPLAIN` do Radar e do Dashboard, `docs/PERFORMANCE.md`) antes de empresa real. Antes: aceite do limite de segurança do `on` ou avaliação da RLS | Seção 10, item 1 e seção 12.4. A leitura pela API direta continua por empresa, não por módulo; o dono precisa dizer se aceita isso para o piloto. | Dono |
| B4 | **ETAPA 1 CUMPRIDA (24/10/2026); ETAPA 2 PENDENTE.** Etapa 1 (prévia da reconciliação, somente leitura) exercitada na `studio-exemplo` com a Agenda ligada pelo painel: **a primeira execução falhou em produção** ("Não foi possível calcular a prévia agora") porque `automation_runs` tem duas FKs para `automations` e o embed do PostgREST era ambíguo (PGRST201); corrigido na #197 (`automations!automation_runs_automation_id_fkey!inner`), com teste de regressão por texto (os testes de banco rodam SQL direto e não pegam esse tipo de erro). Depois do deploy a prévia respondeu "Nenhuma tarefa ficou cancelada por módulo desligado. Nada a reconciliar." (0 tarefas nesse estado) e a empresa foi devolvida a `on`, Agenda desligada, sem vencimento, conferida por leitura. **Etapa 2 (reabertura em lote com tarefas realmente canceladas) ainda não foi exercitada**: só antes de uma empresa que use a Agenda, com autorização expressa, na empresa de teste, conferindo antes se algum dos 8 canais dela é real, com lista de ids guardada e reversão por novo cancelamento com o motivo `modulo_desligado`. **Não bloqueia o primeiro piloto** (decisão do dono: a primeira empresa real não usará a Agenda). Antes: ABERTO, SEM BLOQUEAR O PRIMEIRO PILOTO (decisão do dono, 24/10/2026: a primeira empresa real não usará a Agenda, então não há agendamentos nem tarefas a reabrir); continua bloqueando os grupos C e D.** Antes de uma empresa usar a Agenda: etapa 1, prévia da reconciliação na `studio-exemplo` (somente leitura); etapa 2, reabertura de verdade só na empresa de teste, sem canal real conectado, com lista de ids guardada e reversão por novo cancelamento com o motivo `modulo_desligado`. Reabertura de tarefas (reconciliação) nunca exercitada com dados reais em produção | Só foi testada com banco simulado e com a prévia vazia; a consulta com junção do PostgREST e o UPDATE em lote não rodaram contra o banco real. A reversão completa (seção 7) depende dela. **Para o piloto do grupo B (0 agendamentos futuros e 0 tarefas) o risco é baixo; para os grupos C e D é bloqueador.** Exercitar exige alterar o estado de uma empresa de teste, o que precisa de autorização própria. | Dono autoriza; desenvolvimento executa |

### 12.2 Recomendações (não bloqueiam, mas reduzem risco)

1. **Leitura de produção antes do piloto (com autorização):** confirmar as versões das migrations, que `automation_runs` continua recebendo inserções desde a migration `20261214000005` (o gatilho da fila só foi coberto por teste de integração, não visto com tráfego real nesta revisão), que não há erro novo nos logs, e quantas empresas existem.
2. **Reensaiar `shadow` e `on` na empresa de exemplo com a versão atual** antes da primeira empresa real. Muda o estado dela, então precisa de autorização e de voltar a `on`, Agenda desligada e sem vencimento, ao final.
3. **Mostrar `shadow_block` na tela** (resumo por contexto, últimos 7 dias) para a observação não depender de SQL manual.
4. **Rotina de saúde:** usar `/api/health/worker` (batimento do worker) junto da observação, e definir a frequência (B2). Não existe alerta automático para eventos de módulo.
5. **Texto pronto para o dono da empresa** com o que vai sumir e o que continua (seção 12.3), para a comunicação não ficar improvisada.
6. **Escolher o piloto com 0 agendamentos futuros e 0 tarefas da Agenda na fila** (grupo B da seção 2); é o caminho de menor risco e dispensa B4 para o primeiro passo.
7. **Decidir o F57** (leitura sem gate por módulo ou permissão em Contatos, Dashboard e Primeiros passos): é a mesma camada que o `on` reforça.

### 12.3 Itens informativos (estado verificado e efeitos a conhecer)

- **Ativação:** a troca de modo é só pela tela da equipe Naya; `on` pede confirmação e mostra o que vai sumir; trocar para o mesmo modo é recusado; cada troca vira "Regra alterada" no histórico (migration `20261214000006`, aplicada e exercitada em produção em 22/10/2026).
- **Reversão imediata:** voltar para `off` ou `shadow` devolve a visão à empresa na hora. A troca `on → shadow → on` foi exercitada em produção na empresa de exemplo; o rollback da migration do modo foi testado só em banco local, não em produção.
- **Reversão das tarefas:** as tarefas já canceladas por `modulo_desligado` não voltam sozinhas; voltam pela reconciliação (B4), só as que ainda estão no futuro e de máquinas ativas.
- **Isolamento entre empresas:** só a equipe Naya escreve em `client_modules` e em `clients` (policies "equipe naya altera" e "equipe naya gerencia empresas"); membros leem o estado da própria empresa; o histórico é legível pela equipe e por quem tem Configurações na própria empresa; a decisão interna (`module_*`) só roda para o servidor. O job "Isolamento no Supabase completo" passou no último run da `main` com código (commit `bcd0ae9`).
- **Efeito para o cliente final (com `on`):** agendamentos futuros continuam marcados, mas somem da tela da empresa; a confirmação 1/2/3 pela conversa deixa de valer; **cancelar ou remarcar pela conversa um agendamento já existente deixa de funcionar** (o pedido cai como pergunta nova, porque esse fluxo depende da configuração de agendamento, que o módulo desligado fecha); as páginas públicas `/agendar` e de confirmação respondem como indisponíveis; as tarefas da Agenda entram `cancelado`. Empresas com agendamentos futuros precisam ser avisadas (grupos C e D).
- **Cobertura dos pontos de entrada:** menu, busca, páginas, ações, exportação, assistente, conector MCP, páginas públicas, fila e worker passam pela mesma regra e têm teste. O que não é da Agenda (encerramento, NPS de conversa, aniversário, e-mail marketing) segue funcionando.
- **Só a Agenda é módulo.** Conversas e NPS ficam fora desta etapa.

### 12.4 RLS por módulo: o que avaliar antes de implementar (nada foi implementado)

Riscos e dependências a avaliar, para decidir B3:
1. **Dado legível por API direta:** as policies "ver" das tabelas da Agenda (`appointments` e relacionadas) usam `can_access` por empresa; com o módulo desligado em `on`, quem tem acesso direto à API ainda lê os agendamentos. Fechar exige policies por módulo em várias tabelas.
2. **Desempenho:** a RLS já foi otimizada em lotes (`rls_barata_lote1` a `lote3`, `docs/PERFORMANCE.md`); consultar o estado do módulo dentro de cada policy pode desfazer esse ganho. Precisa de função estável e medição antes e depois.
3. **Quem escreve:** triggers e workers usam `service_role` e não passam pela RLS; a regra precisa continuar valendo para eles pelo gatilho e pelo worker (como hoje).
4. **Snapshots e testes:** o snapshot `rls-visibilidade.json` e o `isolamento.test.ts` mudam; cada policy nova precisa de teste de "módulo desligado" e de "módulo ligado".
5. **Interação com F57:** decidir antes se a leitura sem gate de Contatos e Dashboard é intencional.
6. **Compatibilidade:** `delete_contact`, LGPD e exportações precisam continuar funcionando com o módulo desligado.
7. **Risco de migração:** policy errada pode bloquear a empresa inteira; exige plano de aplicação, rollback e janela, e autorização expressa.
Dependências: decisão do F57, medição de desempenho das policies atuais e a escolha de quais tabelas entram na primeira fase.
