# Contrato de leitura da Agenda (F57), antes do módulo como condição de leitura

Resolve a ordem recomendada na avaliação do B3: **primeiro definir quem pode LER o quê (F57), só depois usar o estado do módulo como condição adicional de leitura (M3).**
**Estado (23/10/2026): proposta aprovada pelo dono nos pontos da seção 10; implementação NÃO iniciada, nenhuma policy foi alterada.** A primeira fase do F57 são os testes de caracterização (PR #179). Base de fatos: `docs/AUDITORIA_PRODUCAO_SEGURANCA_RLS.md` (policies confirmadas em produção), código e testes. Não autoriza liberar nenhuma empresa.

## 1. Estado atual (confirmado em produção e em testes)

- A leitura de `appointments`, `appointment_history`, `automation_runs`, `sales` e `contacts` é **por empresa** (`access_clients()`), **não por permissão**. Quem é membro, com qualquer perfil (inclusive "sem permissões" e "Marketing"), lê.
- `booking_holds` e `pending_actions` exigem a permissão `agenda` (`perm_clients('agenda')`). As tabelas de indicações exigem `campanhas`.
- As RPCs de métricas (`panel_*`, `report_*`, `service_dashboard`, `alerts`, `talk_today`, `booking_demand`, `free_professionals`, `contact_summary`, `contact_journey`) e a view `contact_crm` são **invoker**, sem checagem própria: repetem a RLS (portanto, por empresa).
- **Nenhuma** consulta olha o estado do módulo (`off`, `shadow`, `on`; Agenda ligada, desligada ou vencida).
- Páginas: o Dashboard, os Contatos e a ficha **não têm gate de permissão** (F57); o Radar exige `radar`, a Agenda exige `agenda`, os Relatórios exigem `relatorios`, a exportação exige a permissão da área **e** `exportar_dados`, e o módulo desligado nega em `on` (tudo isso só na aplicação).
- Perfis predefinidos (`src/lib/profiles.ts`): Dono (tudo), Gerente (tudo, menos `equipe`, `questionarios_respostas`, `exportar_dados` e `excluir_contatos`), Atendente (`conversas`, `radar`, `agenda`, `clientes`, `nps`), Recepção (`conversas`, `agenda`, `nps`), Profissional (`agenda`, `clientes`), Marketing (`campanhas`, `nps`, `relatorios`, `cerebro`), e perfis personalizados (por exemplo, "sem permissões").

## 2. Recursos (o que a matriz cobre)

| Id | Recurso |
|---|---|
| A | Agenda operacional linha a linha: `appointments`, `appointment_history` |
| B | Reservas e pedidos: `booking_holds`, `pending_actions` |
| C | Fatos da Agenda por contato: colunas da `contact_crm` (próximo horário, última visita, nº de visitas, etapa "agendado", temperatura), `contact_summary`, `contact_journey`, a ficha |
| D | Agregados: `panel_*`, `report_*`, `service_dashboard`, `alerts`, `booking_demand`, `talk_today`, `free_professionals`; telas Dashboard e Relatórios |
| E | Exportação de agendamentos (rota `exportar`) |

**Estados do módulo:** **S1 = Agenda ativa** (`off`, `shadow`, ou `on` com a Agenda ligada). **S2 = `on` com a Agenda desligada ou vencida.**

## 3. Matriz identidade × permissão × estado × acesso

Cada célula é **"hoje → proposto"**. "lê" = leitura permitida; "—" = negada ou vazia; "neutro" = a função devolve zero ou vazio sem erro.
*Hoje* é comprovado (policies de produção e testes). *Proposto* é a recomendação para decisão.

### Estado S1 (Agenda ativa)

| Identidade (permissões relevantes) | A operacional | B reservas e pedidos | C fatos por contato | D agregados | E exportação |
|---|---|---|---|---|---|
| Dono (todas) | lê → lê | lê → lê | lê → lê | lê → lê | pode → pode |
| Gerente (todas, menos equipe e exportar) | lê → lê | lê → lê | lê → lê | lê → lê | **não** (sem `exportar_dados`) → igual |
| Atendente (`agenda`, `radar`, `clientes`) | lê → lê | lê → lê | lê → lê | lê → lê | **não** → igual |
| Recepção (`agenda`) | lê → lê | lê → lê | lê → lê | lê → lê | **não** → igual |
| Profissional (`agenda`, `clientes`) | lê → lê | lê → lê | lê → lê | lê → lê | **não** → igual |
| Marketing (`campanhas`, `relatorios`) | **lê → —** | — → — | lê → **lê (só agregados e segmentação)** | lê → lê | **não** → igual |
| Perfil sem permissões | **lê → —** | — → — | **lê → —** | **lê → —** | **não** → igual |
| Equipe Naya | lê → lê | lê → lê | lê → lê | lê → lê | pode → pode |
| Membro de **outra** empresa | — → — | — → — | — → — | — → — | — → — |
| Visitante (`anon`) | — → — | — → — | — → — | — → — | — → — |
| Servidor (`service_role`) | ignora a RLS → ignora a RLS | idem | idem | idem | idem (protegido pelos gates da aplicação) |

### Estado S2 (`on` com a Agenda desligada ou vencida)

| Identidade | A operacional | B reservas e pedidos | C fatos por contato | D agregados | E exportação |
|---|---|---|---|---|---|
| Dono, Gerente, Atendente, Recepção, Profissional | lê → **—** | lê → **—** | lê → **neutro** | lê → **neutro (sem a Agenda)** | nega (já nega no app) → nega no banco |
| Marketing | lê → — | — → — | lê → neutro | lê → neutro | — → — |
| Perfil sem permissões | lê → — | — → — | lê → — | lê → — | — → — |
| **Equipe Naya** | lê → **lê (suporte; decisão do dono)** | lê → lê | lê → lê | lê → lê | — → — |
| Outra empresa, visitante | — → — | — → — | — → — | — → — | — → — |
| Servidor (`service_role`) | ignora a RLS | idem | idem | idem | idem |

**Princípios que a matriz aplica**
1. **Linha a linha (A e B)** exige a permissão da área (`agenda`) **e**, em S2, o módulo. Alinha a leitura à escrita, que já exige `agenda`.
2. **Agregados e fatos derivados (C e D)** seguem a área que os usa (Dashboard, Radar, Relatórios, Campanhas, ficha): pertencer à empresa e ter uma das permissões que consomem o dado; em S2 devolvem **neutro** (zero, vazio), **nunca erro**, para não quebrar telas.
3. **Equipe Naya** lê em S2 para suporte e diagnóstico (a escrita já é bloqueada pelo M1); a decisão final é do dono.
4. **Nada muda entre empresas.** O isolamento por `client_id` é intocado (provado nos testes de isolamento).

## 4. Impacto por tela e função (se o contrato for adotado)

| Superfície | Efeito |
|---|---|
| Ficha do contato | KPIs "Visitas", "Faltas" e "Próximo horário" só para quem tem `agenda`, `radar`, `clientes`, `campanhas` ou `relatorios`; os demais veem neutro |
| Radar (`contact_crm`) | quem tem `radar` sem `agenda` continua vendo etapa e temperatura: por isso os fatos derivados (C) **não** podem ser bloqueados pela mesma regra da linha a linha (A); exigem função definer ou colunas derivadas |
| Dashboard | sem gate hoje (F57): decidir quem vê o painel; o cartão da Agenda segue o princípio 2 |
| Relatórios | já exige `relatorios`; a seção Agenda passa a depender do módulo também no banco (princípio 2) |
| Campanhas (segmentação por visitas) | usa `contact_crm`; precisa ler os fatos derivados com a permissão `campanhas` |
| MCP, assistente, resumo diário, worker | usam chave de servidor (ignoram a RLS) e continuam protegidos pelos gates da aplicação |

## 5. Opções técnicas (para o dono e a engenharia escolherem)

| Opção | O que é | Risco |
|---|---|---|
| **1. Duas camadas (recomendada)** | policy de leitura de A e B por `agenda` e módulo (restritiva, só `SELECT`); fatos e agregados (C e D) viram **funções `SECURITY DEFINER`** com checagem explícita de permissão e de módulo, devolvendo neutro | médio: reescrever cerca de 17 funções invoker e a view; exige testes por perfil |
| 2. Só A e B por RLS, C e D como hoje | fecha o dado linha a linha e deixa agregados e fatos por empresa | baixo; deixa o resíduo de agregados aberto (aceitável se o dono aceitar) |
| 3. Nada no banco | só aplicação | não resolve F57 |

**Por que não restringir só o `SELECT` de `appointments` e parar:** a view `contact_crm` e as RPCs leem `appointments` como invoker; restringir a tabela faria Radar, Dashboard e relatórios devolverem números errados para quem não tem `agenda` (visitas, "agendado", temperatura). Os testes precisam provar o contrário antes de qualquer migration.

## 6. Decisões necessárias do dono
1. **Marketing e perfis personalizados leem a Agenda linha a linha?** Hoje leem (qualquer membro). A recomendação é **não**.
2. **Quem vê o Dashboard e a lista de contatos?** (F57, sem gate hoje.)
3. **Quais permissões podem ver os fatos derivados por contato (C)?** A proposta é `agenda`, `radar`, `clientes`, `campanhas` e `relatorios`.
4. **Em S2, a equipe Naya lê para suporte?** A recomendação é sim.
5. **Opção técnica:** 1 (duas camadas), 2 ou 3.

## 7. Testes necessários antes de qualquer migration de leitura
- **Matriz por identidade** (dono, gerente, atendente, recepção, profissional, marketing, sem permissões, equipe Naya, outra empresa, `anon`) × tabela × estado (`off`, `shadow`, `on` com Agenda ligada, desligada e vencida) para `SELECT`.
- **Funções:** cada RPC e a view por perfil, em S1 e S2, incluindo o **neutro** em S2 e a ausência de erro.
- **Radar com `radar` sem `agenda`:** etapa e temperatura continuam corretas.
- **Campanhas com `campanhas`:** segmentação por visitas continua funcionando.
- **Isolamento:** `isolamento.test.ts`, os testes de métricas e o snapshot `rls-visibilidade.json` (com diff revisado).
- **Interface:** `NoAccess` e neutro nas telas decididas no item 2.
- **Desempenho:** `EXPLAIN` das policies contra `docs/PERFORMANCE.md`.
- **Rollback** de cada migration (testado localmente) e período de `shadow` com autorização.

## 8. Sequência recomendada
1. **Decidir o contrato** (seção 6).
2. **F57:** policies e gates de leitura por permissão (inclui Dashboard e Contatos), com testes.
3. **Módulo como condição adicional** de leitura (M3) em cima do contrato.
4. Só então reavaliar o B3 para o piloto.

## 9. Limites
Proposta, sem implementação, sem teste novo e sem medição de desempenho. A coluna "hoje" vem de policies confirmadas em produção (`docs/AUDITORIA_PRODUCAO_SEGURANCA_RLS.md`) e do snapshot de visibilidade; "proposto" é uma recomendação, não um fato.

## 10. Decisões do dono (23/10/2026)
O dono concordou com as recomendações da seção 6 e autorizou seguir:

| # da seção 6 | Decisão |
|---|---|
| 1. Marketing e perfis personalizados leem a Agenda linha a linha? | **Não** (a leitura linha a linha exige a permissão `agenda`) |
| 2. Quem vê o Dashboard e a lista de contatos? | **Em aberto**: não havia recomendação nesta pergunta; será proposta antes da fase correspondente |
| 3. Quais permissões veem os fatos derivados por contato? | `agenda`, `radar`, `clientes`, `campanhas` e `relatorios`, como proposto |
| 4. Em S2, a equipe Naya lê para suporte? | **Sim** |
| 5. Opção técnica | **Opção 1, duas camadas** |

**Faseamento do F57:** (1) testes de caracterização do contrato, **PR #179 em rascunho** (retrato atual e a distância até o contrato: 4 células em S1 e 26 em S2); (2) decidir o item 2; (3) implementação por fases, cada uma com migration, testes por perfil, rollback e autorização expressa antes de aplicar; (4) só depois, o módulo como condição adicional de leitura (M3). **A aprovação do contrato não autoriza aplicar nada em produção nem liberar empresa.**
