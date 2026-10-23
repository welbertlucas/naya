# Plano de aplicação em produção: M1 e M2 da Agenda como módulo (PRs #174 e #175)

**Status: aplicado em produção em 23/10/2026 (seção 10).** O plano foi seguido; os desvios estão na seção 10. Os resultados da seção 2 foram lidos no mesmo dia, somente leitura.

## 1. O que cada migration faz
| | Migration | Efeito | Rollback |
|---|---|---|---|
| **M1** (#174) | `20261214000007_agenda_rls_escrita.sql` | 3 policies `RESTRICTIVE` em `appointments` (inserir, alterar, apagar) exigindo `can_use_module(client_id, 'agenda')`. Com a Agenda desligada ou vencida em `enforcement = on`, **o banco recusa escritas diretas de quem tem sessão de usuário** (API ou RPC `change_appointment`). Leitura não muda. `service_role`, gatilhos e funções `SECURITY DEFINER` ignoram a RLS e não são afetados | `drop policy "agenda ativa: inserir" / "alterar" / "apagar" on public.appointments;` |
| **M2** (#175) | `20261214000008_agenda_gatilho_indicacoes.sql` | `CREATE OR REPLACE` de `referrals_on_appointment()` (gatilho de indicações): com a Agenda desligada ou vencida em `on`, **ignora sem erro** (indicação e recompensa não se movem); em `shadow` só registra o bloqueio hipotético; `off` e Agenda ligada: igual a hoje. `appointments_track` (histórico) não muda | recriar a função com o texto original (`20261001000001_campanhas.sql`, já com `search_path` e privilégios de `20261205000008_f03_revoke_funcoes.sql`) |

**Decisões do dono já tomadas:** aceitar a omissão silenciosa do M2 (sem M2b); F57 antes do M3. A leitura de `appointments` fica como está (residual aceito).

## 2. Fatos de produção (leitura de 23/10/2026)
- **Uma única empresa** no banco (`studio-exemplo`): `module_enforcement = on`, Agenda **desligada**, **com agendamentos** e **com programa de indicações ativo**. Portanto: **M1 muda o comportamento hoje para essa empresa** (escritas diretas de usuário em `appointments` passam a ser recusadas), e M2 deixa de mover indicações a partir de escritas do servidor. É o desenho (Agenda inativa de propósito), mas o dono deve saber que é a empresa dele.
- `appointments` tem **2 policies** (`alterar` ALL permissiva, `ver` SELECT permissiva) e **7 gatilhos** (`appointments_confirmacao`, `_custom_machines`, `_falta_deteccao`, `_lembrete`, `_nps`, `_referrals`, `_track`).
- `referrals_on_appointment()` em produção: `md5` da definição `f74a40d14e2e0ba465119ecd42331008` (é a base do rollback do M2).
- `authenticated` executa `can_use_module` (necessário para as policies do M1; conferido **depois** dos passos 3b e 3c) e `service_role` executa `module_state` e `module_gate` (necessários ao M2).
- **O deploy não toca o banco:** o job "Publicar em produção" só faz `vercel deploy`. Migrations em produção são aplicadas à mão (`apply_migration`, versão = horário da aplicação). Mesclar as PRs na `main` não muda o banco.
- 106 migrations no histórico.

## 3. Pré-condições
1. **Pilha das PRs em dia com a `main`.** #173 (M0, testes), #174 (M1) e #175 (M2) foram abertas antes da #178 e da #180; hoje a `main` tem `…000009` e `…000010` que as branches não têm. Antes de aplicar: atualizar a base (merge da `main` em #173, depois #174 e #175 sobre ela), CI completo verde em cada uma. Os números `…000007` e `…000008` ficam abaixo de `…000010` no repositório; sem consequência para o banco (a aplicação é manual), mas registrar.
2. **Aprovação do dono** da semântica (já dada) e de que o piloto aceita o efeito da seção 2 na empresa dele.
3. **Janela fora do pico**; quem aplica e quem faz a fumaça definidos (B2 continua aberto).
4. **Ordem:** M1, conferir, M2, conferir. Duas aplicações separadas; M2 não depende de M1.
5. Repetir a consulta de logs de 24h na véspera: confirmar quem escreve em `appointments` hoje (esperado: `service_role` do servidor e, se houver, `authenticated` do app).

## 4. Pré-validação (somente leitura, `SELECT` em catálogo, com a guarda)
| # | Consulta | Esperado antes |
|---|---|---|
| A1 | policies de `appointments` | 2 (`alterar`, `ver`), nenhuma restritiva |
| A2 | `md5` de `pg_get_functiondef('referrals_on_appointment')` | `f74a40d14e2e0ba465119ecd42331008` |
| A3 | gatilhos de `appointments` | 7, incluindo `appointments_referrals` |
| A4 | `has_function_privilege`: `authenticated` em `can_use_module`; `service_role` em `module_state` e `module_gate` | todos verdadeiros |
| A5 | `md5` agregado de policies (164, todas as tabelas) e de funções (137) | `58c6162171f6aa30c282fce873d4a780` e `dc7d537e44fd386bf64f0bba94f466da` |
| A6 | `md5` de privilégios de `authenticated` e `service_role` (funções e tabelas) | os mesmos da pós-validação dos grants (`482d5834…`, `fa9a8676…`, `954be314…`, `5cd67022…`) |
| A7 | histórico de migrations | 106 |
| A8 | avisos de segurança (`get_advisors`) | 4 + 10 + 27 + 1 |
| A9 | contagens de `appointments`, `referrals`, `referral_rewards` e eventos recentes | guardar (para comparar) |

**Parar se:** A2 divergir (alguém mudou o gatilho), A4 falso, ou aparecer nova empresa em `enforcement = on` com Agenda desligada que não esteja prevista.

## 5. Aplicação
1. **M1:** `apply_migration` com o conteúdo **exato** do arquivo da `main` (conferir o `md5` do arquivo contra o commit aprovado). Nome: `agenda_rls_escrita`.
2. Pós-validação do M1 (seção 6), fumaça, observação de 15 minutos.
3. **M2:** `apply_migration` com o conteúdo exato do arquivo. Nome: `agenda_gatilho_indicacoes`.
4. Pós-validação do M2, fumaça, observação de 30 minutos.
5. Se uma aplicação falhar, nada muda (cada migration é uma transação). Reportar e não repetir às cegas.

## 6. Pós-validação (somente leitura)
**M1**
| # | Verificação | Esperado |
|---|---|---|
| B1 | policies de `appointments` | 5: as 2 de antes + 3 restritivas (`agenda ativa: inserir/alterar/apagar`) |
| B2 | demais policies (todas as outras tabelas) | `md5` igual ao de A5 menos `appointments` (comparar por tabela) |
| B3 | funções, gatilhos, privilégios | `md5` de funções (A5), de privilégios (A6) e 7 gatilhos: **idênticos** |
| B4 | histórico | 107 |
| B5 | **Ensaio desfeito** (bloco que termina em `RAISE EXCEPTION`, sem gravar; precedente: passo 3a): como `authenticated` de uma pessoa da empresa, um `UPDATE` em `appointments` com a Agenda desligada deve falhar com violação de RLS; com a Agenda ligada em um ensaio isolado, deve passar | recusado quando desligada |
**M2**
| # | Verificação | Esperado |
|---|---|---|
| C1 | `md5` de `referrals_on_appointment` | **diferente** de A2 e igual ao do arquivo aplicado |
| C2 | 7 gatilhos, `appointments_referrals` presente; privilégios da função (só `service_role`) | iguais |
| C3 | funções restantes (136), policies (167 = 164 + 3 do M1), privilégios | `md5` das 136 funções e privilégios iguais; policies só mudaram em `appointments` |
| C4 | histórico | 108 |
| C5 | avisos de segurança | 4 + 10 + 27 + 1 |
| C6 | contagens de A9 | iguais (nada foi regravado pelas migrations) |

### Fumaça e observação
- Com login (dono): Dashboard, Radar/Contatos, Conversas, Satisfação, Marketing normais; **a Agenda segue inativa** (é o esperado). Tentar editar um agendamento por um caminho que ainda exista na interface deve ser recusado, não quebrar a página.
- Sem login: `/agendar/studio-exemplo`, `/indicacao/<código>`, `/pesquisa/<token>` como hoje (usam `service_role`, fora do alcance do M1).
- Logs (agregados, sem valores): respostas `42501`/401/403 em `/rest/v1/appointments` e em `/rpc/change_appointment`; `permission denied` no Postgres; worker (`claim_*`) seguindo 100% 2xx. **Qualquer erro novo em caminhos que não sejam escritas de agendamento com a Agenda desligada aciona o rollback.**

## 7. Rollback
**M1** (imediato, sem perda de dados):
```sql
drop policy "agenda ativa: inserir" on public.appointments;
drop policy "agenda ativa: alterar" on public.appointments;
drop policy "agenda ativa: apagar" on public.appointments;
```
**M2:** recriar `referrals_on_appointment()` com o texto original (corpo de `20261001000001_campanhas.sql`, `SECURITY DEFINER`, `set search_path = public`) e **conferir que o `md5` volta a `f74a40d14e2e0ba465119ecd42331008`**; os privilégios não mudam (`CREATE OR REPLACE` os preserva). O teste do rollback está em `tests/integration/modulos-agenda-gatilho-indicacoes.test.ts` (M2) e `modulos-agenda-rls-escrita.test.ts` (M1).
**Efeito do M2 já ocorrido:** indicações ignoradas durante a janela **não se refazem** (não retroage). Detecção por consulta: indicação em `lead` cujo contato tem agendamento não cancelado posterior. Com a Agenda inativa e sem escritas do servidor, o esperado é zero.

## 8. Riscos e limites
- **A única empresa é a do dono**: o piloto real (B1) ainda não existe. O M1 só prova o comportamento em produção nela.
- Custo do M1: `can_use_module` roda por linha escrita (duas consultas indexadas); leituras não são tocadas.
- `service_role` e gatilhos `SECURITY DEFINER` não passam pelo M1; a defesa contra eles é o gate do app e o M2 (só no gatilho de indicações).
- **Reconciliação (B4):** nunca exercitada com dados reais; não faz parte deste plano.
- Sequência recomendada: aplicar M1 e M2 **antes** de qualquer liberação de empresa real (plano de liberação gradual, janela de 7 dias, lotes de até 3).

## 9. O que preciso do dono para executar
1. "Pode atualizar a pilha #173–#175 com a `main` e rodar o CI completo" (sem mesclar).
2. Depois: "Pode aplicar o M1" e, em seguida, "Pode aplicar o M2" (ou ambos de uma vez, com a pausa de observação entre eles).
3. Confirmar quem faz a fumaça com login.

## 10. Resultado da aplicação (23/10/2026)
**Autorizada expressamente pelo dono** (mesclar #173 a #175, aplicar M1 e M2). Pilha mesclada na `main` em ordem, cada PR com CI completo verde e `--match-head-commit`: #173 `2f1dddf`, #174 `fc07c19`, #175 `6d5ae86`. Registradas em produção como `agenda_rls_escrita` (versão `20261023151105`) e `agenda_gatilho_indicacoes` (versão `20261023151209`). O SQL aplicado é o dos arquivos da `main`, sem os comentários de cabeçalho (mesmas instruções).

| Etapa | Resultado |
|---|---|
| Pré-validação (A1 a A9) | como o esperado: 2 policies em `appointments`, `md5` do gatilho `f74a40d1…`, 7 gatilhos, `EXECUTE` de `authenticated` em `can_use_module` e de `service_role` em `module_state`/`module_gate`, 164 policies, 106 migrations; 74 agendamentos, 9 indicações, 16 recompensas, 15 eventos; 1 empresa em `on`. Logs de 24h: nenhuma escrita em `appointments` |
| M1, aplicação | `apply_migration`, uma chamada: sucesso |
| M1, pós-validação | `appointments` com 5 policies (as 2 de antes + 3 restritivas); 167 policies no total; `md5` das funções (137), de privilégios de `authenticated`/`service_role` (funções e tabelas) **idênticos**; 7 gatilhos; 107 migrations; 74 agendamentos |
| M1, observação | tráfego autenticado e do worker 100% 2xx; 0 `permission denied` e 0 violações de RLS no Postgres |
| M2, aplicação | `apply_migration`, uma chamada: sucesso |
| M2, pós-validação | `md5` de `referrals_on_appointment` mudou (`f74a40d1…` → `5a8a08fb4e1c59f1acfb98ed088fcb34`), como esperado; `SECURITY DEFINER`, `search_path=public`; executam só `postgres` e `service_role` (`anon` e `authenticated` não); 7 gatilhos com `appointments_referrals`; as outras 136 funções e os privilégios **idênticos**; 167 policies; 108 migrations; contagens de agendamentos, indicações, recompensas e eventos **iguais**; avisos de segurança idênticos (4 + 10 + 27 + 1) |
| M2, observação | tráfego 100% 2xx; o único registro no log do Postgres é o próprio `CREATE OR REPLACE` aplicado (severidade LOG) |

**Não feito, e por quê**
- **B5 (ensaio desfeito de escrita como `authenticated`)** não foi executado: o bloco faz `UPDATE`/`DELETE`/`INSERT` (mesmo desfeitos) em produção e o classificador de permissões do modo automático o bloqueou. O comportamento é coberto pelos testes de integração (`modulos-agenda-rls-escrita.test.ts`, `modulos-agenda-gatilho-indicacoes.test.ts`), verdes no CI contra o Supabase real.
- **Fumaça com login** não foi feita por mim: não entro com senha (regra de segurança); o navegador embutido não tinha sessão. O tráfego autenticado visto nos logs (77 chamadas, todas 2xx) vem do uso do dono. **O dono abriu o app logado depois da aplicação e confirmou que está tudo normal** (23/10/2026).

**Rollback não foi necessário.** Comandos na seção 7.
