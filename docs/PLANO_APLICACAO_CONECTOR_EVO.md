# Plano de aplicação em produção: conector EVO, parte E-b (migration `20261214000020_conector_evo.sql`)

**Status: rascunho para revisão do dono, 27/10/2026. NADA aplicado em produção.** A migration e o código estão no PR da parte E-b (`docs/DESENHO_CONECTOR_EVO.md`, decisões E1 a E14 aprovadas em 27/10/2026). **O conector só LÊ o EVO e coloca quem deve na lista de Cobranças: nenhuma mensagem é enviada a ninguém.** Aplicar a migration e ligar o conector exigem autorização expressa do dono.

## 1. O que muda
- **`integration_endpoints`** ganha a coluna `kind`: `webhook` (padrão, a fatia 1) ou `evo`. As integrações que já existem viram `webhook`, sem mudar nada no comportamento.
- **Duas tabelas novas**, com RLS ligada e **uma policy de leitura cada** (`ver`: equipe Naya e quem tem a permissão `configuracoes`). **Nenhuma policy de escrita**: só o servidor grava.
  - `evo_connectors`: a configuração e o estado da rodada diária. Guarda a data de início (E4), o link de reserva (E11), a hora (E8), se está ligado ou desligado e por quê (E10), as tentativas do dia e os contadores de requisições do dia e do mês (E2).
  - `evo_members`: o espelho mínimo dos alunos (E12). Guarda mês e dia do aniversário (sem o ano), última passagem, contrato (nome, início, fim, situação) e se o contrato foi assinado. **Nenhum telefone, documento, e-mail ou endereço.** Apagar o contato apaga a linha dele (LGPD).
- **O DNS e o token do EVO** ficam cifrados em `secrets` (`owner_kind 'integration'`, nomes `evo_dns` e `evo_token`). Nada muda na tabela.
- **Código junto:**
  - `src/lib/evo/` tem as regras puras (`rules.ts`), o cliente HTTP só de consulta (`api.ts`), a rodada (`sync.ts`) e a parte do servidor (`data.ts`);
  - o worker de 5 em 5 minutos roda, no máximo, **1 conector por volta**, depois da hora marcada;
  - a tela Configurações > Integrações ganha o bloco **"EVO (W12)"**: ligar, testar conexão, trocar DNS e token, religar, domínios e remover;
  - a Central de avisos mostra "Conector do EVO desligado";
  - a lista de Cobranças mostra ao dono as tentativas, o motivo da recusa e os débitos em aberto (E14). Isso nunca entra no texto;
  - o endereço de avisos da fatia 1 continua recusando integração sem chave de assinatura, e a do EVO nunca tem chave. Trocar a chave e mandar aviso de teste são recusados para ela.
- **O código tolera a ausência da migration:**
  - a tela não mostra o bloco do EVO com dados (o cadastro responde "ainda não disponível");
  - o worker não acha conector e segue;
  - a Central de avisos conta zero.
- **Arquivos:**
  - migration `supabase/migrations/20261214000020_conector_evo.sql` (67 linhas), `md5` **`0f0c8f4da2ae6dc69b10e7c2ddff40a2`**;
  - rollback `supabase/rollbacks/20261214000020_conector_evo.down.sql`, `md5` `499de7d59ca10f30dedd5784ded8b75d`.
- **Testes:**
  - `tests/unit/conector-evo.test.ts` (23): dia, hora e teto; dívidas e alunos no formato do ensaio; espelho sem dado sensível; aviso (E13, E11, E14); cliente HTTP (Basic, teto, 429, 423, 401, espera); rodada completa com EVO e banco falsos (novos, sem celular, sem repetir, pagos, teto no meio, 423, volta do espelho);
  - `tests/integration/conector-evo.test.ts` (11): leitura, isolamento, escrita só pelo servidor, integridade, mesma empresa, cascatas (LGPD) e rollback;
  - matriz da RLS: só as duas tabelas novas entram;
  - o teste de rollback da fatia 1 passa a descer o conector antes.

## 2. Estado de produção hoje (leitura de 27/10/2026, somente leitura)
| Item | Valor |
|---|---|
| Migrations aplicadas | **117** |
| Policies (todas as schemas) | **204**; `md5` da lista `schema.tabela.policy` ordenada: `f72def92137a3d735f1b652a4ce2c860` |
| Tabelas em `public` | **101**, todas com RLS ligada |
| `md5` das funções de `public` (nome, argumentos, ACL) | `57ee45e1a6088ca0753c689a8845a889` |
| `md5` do ACL das tabelas de `public` | `d2210129c2e89fcca249cdfd9b92730e` |
| Tabelas do conector e coluna `kind` | **não existem** |
| Integrações e avisos cadastrados | **0** e **0** |
| `integration_endpoints_tenant_key` e `contacts_tenant_key` | existem (2) |

Repetir a **mesma consulta** do plano da parte 2a (`docs/PLANO_APLICACAO_COBRANCA_LISTA.md`, seção 2) na pré-validação.

## 3. Antes de aplicar (pré-validação, somente leitura)
| # | Conferir | Esperado |
|---|---|---|
| P1 | `main` com CI verde e o deploy do código **no ar** | sim |
| P2 | Migrations | 117 |
| P3 | Policies (contagem e `md5`) | 204 e `f72def92…` |
| P4 | `md5` das funções e do ACL das tabelas | `57ee45e1…` e `d2210129…` |
| P5 | Tabelas do conector e coluna `kind` | não existem |
| P6 | `md5` do arquivo da migration na `main` | `0f0c8f4da2ae6dc69b10e7c2ddff40a2` |
| P7 | Avisos de segurança do Supabase | 42 (4 + 10 + 27 + 1), iguais depois |

**Parar se:** qualquer número diferente do esperado, ou deploy em andamento.

## 4. Aplicação
Uma chamada `apply_migration` com o SQL **exato** do arquivo da `main` (conferido o `md5` da P6), nome `conector_evo`. É transacional. A coluna nova tem valor padrão constante e a tabela `integration_endpoints` tem 0 linhas hoje: sem bloqueio relevante.

## 5. Depois de aplicar (pós-validação, somente leitura)
| # | Conferir | Esperado |
|---|---|---|
| V1 | As duas tabelas existem, com RLS ligada e **0 linhas**; `kind` existe com padrão `webhook` | sim |
| V2 | Policies de cada tabela nova | **1**: `ver` (`SELECT`), para `authenticated` |
| V3 | Policies no total e migrations | **206** e **118** |
| V4 | Tabelas em `public` e com RLS | **103** e **103** |
| V5 | Privilégios das tabelas novas | iguais aos das outras (`authenticated` e `service_role`, **sem `anon`**) |
| V6 | `md5` das funções | igual ao de P4 (nenhuma função nova) |
| V7 | Restrições: `evo_connectors_endpoint_id_key`, `evo_members_pkey`, as ligações `_tenant` do conector e do espelho, e os `check` de `kind`, `status`, `birth_md` e `fallback_link` | existem |
| V8 | `md5` do ACL **das outras tabelas** (sem as duas novas) | igual ao de P4 |
| V9 | Avisos de segurança | iguais aos de P7 |
| V10 | Simulação em transação desfeita (`set local role authenticated`): o dono lê; INSERT, UPDATE e DELETE são recusados (RLS ou 0 linhas) | sim |

> V10 inclui escritas **desfeitas e esperadas como recusadas**; precisa de autorização.

## 6. Ligar o conector e fumaça (precisa do dono; eu não entro com senha)
1. Em Configurações > Integrações > **EVO (W12)**, informar o DNS e o token do EVO, criado em 27/10/2026, só com Contas Receber - Consulta e Cliente - Consulta. **Data de início: hoje** (E4). O link de reserva é opcional. O token é digitado na tela, nunca no chat.
2. **Testar conexão**: deve dizer "O EVO respondeu". Isso gasta 1 requisição, que aparece no contador.
3. A primeira leitura acontece no **dia seguinte, às 7h**. Como a data de início é hoje, entram só as dívidas que vencerem a partir de hoje. Se nenhuma vencer, a lista continua vazia, e isso é o esperado.
4. Depois da primeira leitura, conferir:
   - em Integrações, o resumo: dívidas novas, sem celular, pagas, alunos atualizados e requisições usadas, no máximo 10;
   - em Marketing Digital > **Cobranças**, os nomes, valores, vencimentos e links contra o relatório de Inadimplência do EVO;
   - que as tentativas e o motivo da recusa só aparecem para o dono.
5. Conferir que **nenhuma mensagem** saiu: a parte 2b, de envio, não existe ainda.
6. Para desligar a qualquer momento: "Desligar e remover o conector", que apaga o DNS, o token e os avisos que vieram do EVO.

## 7. Rollback
`supabase/rollbacks/20261214000020_conector_evo.down.sql`, testado no teste de integração. **Apaga o espelho, os conectores, as integrações do tipo evo, com os avisos delas, e o DNS e o token.** Os itens da lista que apontavam para esses avisos ficam sem aviso. Os contatos criados pelo conector **não** são apagados, porque podem já ter conversas. Antes, contar os avisos do EVO (consulta no começo do arquivo). Depois do rollback, conferir: 204 policies, 101 tabelas, `md5` das funções e do ACL iguais a P4. O registro da migration continua no histórico (118) e só sai à mão, com autorização expressa.

## 8. Riscos e limites
- **Baixo no banco:** tabelas novas e vazias, uma coluna com padrão e **nenhum envio de mensagem**.
- **No EVO:** o conector só faz consultas, com teto de 10 por dia e 300 por mês, intervalo de 1,2 s entre chamadas e parada no 423. A academia usava **0** requisições por mês (ensaio).
- **`/receivables/debtors` fora da tela de permissões:** ele respondeu no ensaio. Se a W12 mudar isso, a rodada falha com 401 ou 403, o conector desliga e a Central de avisos mostra. O caminho de reserva pelas contas a receber está no desenho, mas não está implementado nesta parte.
- **Criação de contatos (E6):** os alunos que devem viram contatos (origem `importado`, etiqueta "EVO"), pelo mesmo caminho único de criação de contatos (`resolveContact`). Quem já é contato é reaproveitado.
- **Ainda não feito (fica registrado):**
  - o **e-mail ao dono** quando o conector desliga (E10): nesta parte, o aviso é só pela Central de avisos;
  - a conferência de quem pagou **logo antes do envio** (E8): ela é da parte 2b;
  - o uso do espelho por outros gatilhos (E12): cada um terá a sua fatia.
- **Não verificado em produção:** a tela com login e a primeira leitura real. Os dois entram na fumaça.

## 9. O que precisa da sua autorização
1. Mesclar o PR (o código vai ao ar antes da migration e tolera a ausência dela).
2. **Aplicar a migration** (seção 4), depois da pré-validação.
3. A **simulação V10**.
4. **Ligar o conector** com o token do EVO (seção 6, passo 1; a parte da tela é sua).
