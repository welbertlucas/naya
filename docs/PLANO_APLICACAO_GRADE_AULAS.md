# Plano de aplicação em produção: tabelas `class_sessions` e `class_schedule_confirmations` (migration `20261214000017_grade_de_aulas.sql`)

**Status: rascunho para revisão do dono, 26/10/2026. NADA aplicado em produção.** A migration e o código que a usa estão no PR da fatia 3 do Pacote B (`docs/DESENHO_PACOTE_B_DADOS_VIVOS.md`, 4.2). O código tolera a ausência das tabelas: pode ir ao ar antes da migration; a seção "Dias e horários das aulas" some até lá, e a Naya responde como antes. Aplicar a migration exige autorização expressa do dono.

## 1. O que muda
- **Duas tabelas novas**, com RLS ligada e **duas policies cada** (`ver`, leitura por quem acessa a empresa e a equipe Naya; `alterar`, escrita por quem tem a permissão `catalogo` e a equipe Naya, a mesma regra das modalidades e de `offerings`):
  - `class_sessions`: um horário de aula (modalidade, dia da semana, início, fim, instrutor e observação opcionais, ativa), ligado a `company_modalities` (apaga junto com a modalidade) e à empresa.
  - `class_schedule_confirmations`: a data em que a empresa confirmou que a grade está atualizada (uma linha por empresa).
- **Única mudança em objeto existente:** a convenção do projeto (`select public.add_tenant_keys();`, como nas migrations anteriores) acrescenta à tabela de modalidades a restrição única `company_modalities_tenant_key` (`client_id, id`), que permite à grade confirmar que a aula e a modalidade são da **mesma empresa** (ligação `class_sessions_modality_id_fkey_tenant`). Não muda nenhum dado, policy ou privilégio. Sem dado migrado, sem backfill, sem função nova.
- Arquivo: `supabase/migrations/20261214000017_grade_de_aulas.sql` (53 linhas), `md5` **`cd16ad16c8f40d3a2181a1ec9b598386`**. Rollback: `supabase/rollbacks/20261214000017_grade_de_aulas.down.sql` (`drop table` nas duas e remove a restrição única acima), `md5` `08b6d5a5e720449a3bff143348566249`.
- Teste: `tests/integration/grade-de-aulas.test.ts` (11 testes: leitura, isolamento, escrita por permissão, integridade, cascata e rollback).

## 2. Estado de produção hoje (leitura de 26/10/2026, somente leitura)
| Item | Valor |
|---|---|
| Migrations aplicadas | **114** |
| Policies (todas as schemas) | **195**; `md5` da lista de nomes `c61f1b855f415428b92b2db2d2e071fb` |
| Tabelas em `public` | **94**, todas com RLS ligada |
| Funções em `public` | `md5` `9ce5d9ca23b0cc7191f15465186a4eea` |
| `md5` do ACL das tabelas de `public` | `709ae6e39c77eb7a1b54e2c16467c117` |
| `class_sessions` e `class_schedule_confirmations` | **não existem** |
| `company_modalities` | 1 linha (já em uso) |
| Privilégios padrão do `postgres` em `public` | `authenticated=arwdxtm`, `service_role=arwdDxtm`, **sem `anon` e sem TRUNCATE**: as tabelas novas nascem assim |

(As fórmulas de `md5` são as mesmas das aplicações anteriores; comparar sempre com a mesma fórmula.)

## 3. Antes de aplicar (pré-validação, somente leitura)
| # | Conferir | Esperado |
|---|---|---|
| P1 | `main` com CI verde e o deploy do código **no ar** (a seção de horários ainda não aparece; a tela de modalidades segue normal) | sim |
| P2 | As duas tabelas | não existem |
| P3 | Migrations | 114 |
| P4 | Policies (contagem e `md5`) | 195 e `c61f1b85…` |
| P5 | `md5` das funções | `9ce5d9ca…` |
| P6 | `md5` do ACL das tabelas | `709ae6e3…` |
| P7 | Avisos de segurança do Supabase | 4 + 10 + 27 + 1 |
| P8 | `md5` do arquivo da migration na `main` | `cd16ad16c8f40d3a2181a1ec9b598386` |

**Parar se:** qualquer número diferente do esperado, ou deploy em andamento.

## 4. Aplicação
Uma chamada `apply_migration` com o SQL **exato** do arquivo da `main` (conferido o `md5` da P8), nome `grade_de_aulas`. Transacional: se falhar, nada muda. Cria duas tabelas vazias, sem bloqueio relevante e sem efeito sobre o tráfego.

## 5. Depois de aplicar (pós-validação, somente leitura)
| # | Conferir | Esperado |
|---|---|---|
| V1 | As duas tabelas existem, com RLS ligada e **0 linhas** | sim |
| V2 | Policies de cada tabela | **2** cada: `ver` (`SELECT`) e `alterar` (`ALL`), para `authenticated`, permissivas |
| V3 | Policies no total e migrations | **199** e **115** |
| V4 | Tabelas em `public` e com RLS | **96** e **96** |
| V5 | Privilégios das tabelas novas | `authenticated=arwdxtm`, `service_role=arwdDxtm`, **sem `anon`, sem TRUNCATE** |
| V6 | `md5` das funções e do ACL **das outras tabelas** (excluindo as duas novas) | **iguais** a P5 e ao ACL de P6 sem as novas |
| V7 | Índices e restrições | `company_modalities_tenant_key` (nova, em `company_modalities`); `class_sessions_unica_idx` (único), `class_sessions_client_idx`; `class_sessions_modality_id_fkey_tenant` (mesma empresa); `class_sessions_horario` (fim > início) e o `check` do dia (0 a 6) e dos textos; chaves estrangeiras para `clients` e `company_modalities` (cascata) e `auth.users` (`set null`) |
| V8 | Avisos de segurança | **iguais** (4 + 10 + 27 + 1) |
| V9 | Simulação em transação desfeita (`set local role authenticated`): **dono** cria, edita e confirma a grade; **membro sem `catalogo`** lê, mas o INSERT é recusado e UPDATE e DELETE afetam 0 linhas | sim |
| V10 | Tabelas voltam a 0 linhas depois da simulação; logs sem erro novo | sim |

> V9 inclui escritas **desfeitas e esperadas** (a recusa); precisa de autorização para o classificador do modo automático não bloquear.

## 6. Fumaça (precisa do dono; eu não entro com senha)
Em Configurações > Modalidades, na empresa de teste ou na piloto: abrir uma modalidade (por exemplo, Spinning), usar "Adicionar horário", marcar **Segunda a sexta**, 18h às 19h, e adicionar; adicionar o sábado, 9h às 10h; editar um horário; ver a **"Grade da semana"** no topo; clicar em **"Confirmar que a grade está atualizada"**. No simulador do Cérebro: "que dias e horas tem spinning?", "qual a grade de aulas?" e "o que é spinning?" (deve trazer os dias e horários no fim). Para ver o aviso de grade velha: deixar mais de 30 dias sem confirmar (ou conferir em teste local).

## 7. Rollback
`supabase/rollbacks/20261214000017_grade_de_aulas.down.sql`, testado no teste de integração. **Apaga os horários cadastrados e a data de confirmação**: antes, ver quantos há e exportar o que importar. **Depois do rollback o app continua funcionando:** a seção de horários some, e a Naya responde como antes (a leitura é tolerante). Conferir: `md5` das funções e do ACL iguais a P5 e P6, **195 policies e 94 tabelas**. O registro da migration continua no histórico (115); só se remove à mão, com autorização expressa.

## 8. Riscos e limites
- **Baixo.** Tabelas novas, vazias, sem objeto existente alterado, com o código já preparado para a ausência delas.
- **A Naya só fala de dias e horários depois que a empresa cadastrar.** Sem linhas, nada muda. Com linhas, ela informa **exatamente** o que está na grade, e **avisa "confirme na recepção"** quando a grade nunca foi confirmada ou passou de 30 dias sem confirmar. A **responsabilidade do conteúdo é da empresa**.
- **Só o padrão semanal:** não há aula cancelada hoje, feriado nem substituto (isso é uma fatia futura, `class_exceptions`). Por isso a Naya não responde "tem aula hoje?": diz a grade da semana e, no trecho da IA, manda confirmar na recepção quando perguntarem de hoje ou de feriado.
- **Não verificado em produção:** a tela com o login e o fluxo com IA real. Ambos entram na fumaça.
- Esta aplicação **não** cadastra horário nenhum por conta própria e não altera modalidades, onboarding nem módulos.

## 9. O que precisa da sua autorização
1. **Aplicar a migration** (seção 4), depois da pré-validação.
2. A **simulação V9** (escritas desfeitas).
3. A **fumaça** (a parte com login é sua).
