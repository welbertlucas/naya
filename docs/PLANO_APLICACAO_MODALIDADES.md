# Plano de aplicação em produção: tabela `company_modalities` (migration `20261214000016_modalidades_da_empresa.sql`)

**Status: rascunho para revisão do dono, 26/10/2026. NADA aplicado em produção.** A migration e o código que a usa estão no PR da fatia 2 do Pacote B (`docs/DESENHO_PACOTE_B_DADOS_VIVOS.md`, 4.4). O código tolera a ausência da tabela: pode ir ao ar antes da migration, e a tela de modalidades responde "ainda não estão disponíveis" até lá. Aplicar a migration exige autorização expressa do dono.

## 1. O que muda
- **Uma tabela nova**, `public.company_modalities`, com RLS ligada, **duas policies** (`ver`, leitura por quem acessa a empresa e a equipe Naya; `alterar`, escrita por quem tem a permissão `catalogo` e a equipe Naya, a mesma regra de `offerings`), três índices e as restrições de integridade. Nada mais.
- **Nenhuma tabela, função, view, policy ou privilégio existente é alterado.** Sem dado migrado, sem backfill, sem função nova.
- Arquivo: `supabase/migrations/20261214000016_modalidades_da_empresa.sql` (40 linhas), `md5` **`c0be3920ad64913e749d27a4252e79d1`**. Rollback: `supabase/rollbacks/20261214000016_modalidades_da_empresa.down.sql` (`drop table`), `md5` `e449a64db46115e59d4b6d234cdbe483`.
- Teste: `tests/integration/modalidades-da-empresa.test.ts` (11 testes: leitura, isolamento, escrita por permissão, integridade e rollback).

## 2. Estado de produção hoje (leitura de 26/10/2026, somente leitura)
| Item | Valor |
|---|---|
| Migrations aplicadas | **113** |
| Policies (todas as schemas) | **193**; `md5` da lista de nomes `4b201b84c63246a08247e9ba5f5069a4` |
| Tabelas em `public` | **93**, todas com RLS ligada |
| Funções em `public` | **137**; `md5` `9ce5d9ca23b0cc7191f15465186a4eea` |
| `md5` do ACL das tabelas de `public` | `b6a767ceed126bd8ca1da555eaf2b7af` |
| `company_modalities` | **não existe** |
| Empresas | 2 (`studio-exemplo` e a empresa de teste de academia) |
| Privilégios padrão do `postgres` em `public` | `authenticated=arwdxtm`, `service_role=arwdDxtm`, **sem `anon` e sem TRUNCATE**: a tabela nova nasce assim |

(As fórmulas de `md5` são as mesmas das aplicações anteriores; comparar sempre com a mesma fórmula.)

## 3. Antes de aplicar (pré-validação, somente leitura)
| # | Conferir | Esperado |
|---|---|---|
| P1 | `main` com CI verde e o deploy do código **no ar** (a tela já deve responder "ainda não disponível") | sim |
| P2 | Tabela `company_modalities` | não existe |
| P3 | Migrations | 113 |
| P4 | Policies (contagem e `md5`) | 193 e `4b201b84…` |
| P5 | `md5` das funções | `9ce5d9ca…` |
| P6 | `md5` do ACL das tabelas | `b6a767ce…` |
| P7 | Avisos de segurança do Supabase | 4 + 10 + 27 + 1 (iguais aos de 25/10) |
| P8 | `md5` do arquivo da migration na `main` | `c0be3920ad64913e749d27a4252e79d1` |

**Parar se:** qualquer número diferente do esperado, ou deploy em andamento.

## 4. Aplicação
Uma chamada `apply_migration` com o SQL **exato** do arquivo da `main` (conferido o `md5` da P8), nome `modalidades_da_empresa`. Transacional: se falhar, nada muda. Cria uma tabela vazia, sem bloqueio relevante e sem efeito sobre o tráfego.

## 5. Depois de aplicar (pós-validação, somente leitura)
| # | Conferir | Esperado |
|---|---|---|
| V1 | Tabela existe, com RLS ligada e **0 linhas** | sim |
| V2 | Policies da tabela | **2**: `ver` (`SELECT`) e `alterar` (`ALL`), ambas para `authenticated`, permissivas |
| V3 | Policies no total e migrations | **195** e **114** |
| V4 | Tabelas em `public` e com RLS | **94** e **94** |
| V5 | Privilégios da tabela nova | `authenticated=arwdxtm`, `service_role=arwdDxtm`, **sem `anon`, sem TRUNCATE** |
| V6 | `md5` das funções e do ACL **das outras tabelas** (excluindo a nova) | **iguais** a P5 e P6 |
| V7 | Índices e restrições | chave primária; `company_modalities_nome_idx` e `company_modalities_banco_idx` (únicos), `company_modalities_client_idx`; `check` de nome, textos, chave do banco e público; 3 chaves estrangeiras (`clients` em cascata; `created_by` e `updated_by` com `set null`) |
| V8 | Avisos de segurança | **iguais** (4 + 10 + 27 + 1) |
| V9 | Simulação em transação desfeita (`set local role authenticated`): **dono** cria, edita e apaga uma linha de teste; **membro sem a permissão catalogo** lê, mas o INSERT é recusado pela RLS e UPDATE e DELETE afetam 0 linhas | sim |
| V10 | Tabela volta a 0 linhas depois da simulação; logs da API e do Postgres (30 min) sem erro novo | sim |

> V9 inclui escritas **desfeitas e esperadas** (a recusa); precisa de autorização para o classificador do modo automático não bloquear.

## 6. Fumaça (precisa do dono; eu não entro com senha)
Na empresa de teste de academia, como dono: abrir Configurações > Modalidades; adicionar 3 sugestões (uma com cuidado, como HIIT); buscar "CrossFit" e "Zumba"; editar um campo do texto de uma e salvar; criar uma modalidade própria; pausar uma; no simulador do Cérebro perguntar "quais modalidades vocês têm?", "o que é HIIT?" (deve vir com o aviso de saúde) e "o que é a modalidade própria?". Como um usuário sem a permissão `catalogo`, conferir que vê a lista mas não vê como salvar (a gravação é recusada).

## 7. Rollback
`supabase/rollbacks/20261214000016_modalidades_da_empresa.down.sql` (`drop table public.company_modalities`), testado no teste de integração. **Apaga as modalidades cadastradas e os textos editados**: antes, ver quantas há e exportar o que importar. **Depois do rollback o app continua funcionando:** a tela volta a responder "ainda não estão disponíveis" e a Naya responde como antes (a leitura é tolerante). Conferir: `md5` das funções e do ACL iguais a P5 e P6, **193 policies e 93 tabelas**. O registro da migration continua no histórico (114); só se remove à mão, com autorização expressa.

## 8. Riscos e limites
- **Baixo.** Tabela nova, vazia, sem objeto existente alterado, com o código já preparado para a ausência dela.
- **A Naya passa a falar de modalidades só depois que a empresa cadastrar alguma.** Sem linhas, nada muda. Quando houver, ela descreve a modalidade pelo texto que a empresa escreveu ou editou: **a responsabilidade do conteúdo é da empresa**; o banco de sugestões foi revisado pelo dono e evita promessa de resultado, mas o texto editado não é conferido pelo sistema.
- **Modalidade com cuidado** (HIIT, idosos, Recovery): a Naya anexa o aviso de saúde e oferece chamar a equipe. Se a empresa apagar o campo de cuidado, o aviso some: é escolha dela.
- **Não verificado em produção:** a tela com o login da Naya e o fluxo com IA real. Ambos entram na fumaça.
- Esta aplicação **não** cadastra modalidade nenhuma por conta própria, não altera o onboarding e não muda estado de módulo ou de empresa.

## 9. O que precisa da sua autorização
1. **Aplicar a migration** (seção 4), depois da pré-validação.
2. A **simulação V9** (escritas desfeitas).
3. A **fumaça** na empresa de teste (a parte com login é sua).
