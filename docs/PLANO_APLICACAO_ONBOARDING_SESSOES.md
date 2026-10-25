# Plano de aplicação em produção: tabela `onboarding_sessions` (migration `20261214000015_onboarding_sessoes.sql`)

**Status: rascunho para revisão do dono, 25/10/2026. NADA aplicado em produção.** A migration está na `main` (#203), e o código que a usa também (#204 a #208, com a tela em `/c/[slug]/onboarding`, **sem menu nem link**). Este plano só descreve como aplicar, validar e desfazer. Aplicar exige autorização expressa do dono.

## 1. O que muda
- **Uma tabela nova**, `public.onboarding_sessions`, com a RLS ligada, **uma policy** (`ver`, leitura por `cerebro` e equipe Naya), dois índices e as restrições de integridade. Nada mais.
- **Nenhuma tabela, função, view, policy ou privilégio existente é alterado.** Não há dado migrado, nem backfill, nem função nova, nem mudança de comportamento do que roda hoje.
- A **escrita** é só do servidor (`service_role`): **não há** policy de INSERT, UPDATE nem DELETE para `authenticated`, de propósito (quem tem `cerebro` não pode se auto-autorizar pela API). Teste: `tests/integration/onboarding-sessoes.test.ts`.
- Arquivo: `supabase/migrations/20261214000015_onboarding_sessoes.sql` (51 linhas), `md5` **`b881f680d4441a6bc43ad5c82a09aa2d`**. Rollback: `supabase/rollbacks/20261214000015_onboarding_sessoes.down.sql` (`drop table`), `md5` `ce55ea6ef02dd5df87cec48c036a46a8`.

## 2. Estado de produção hoje (leitura de 25/10/2026, somente leitura)
| Item | Valor |
|---|---|
| Migrations aplicadas | **112** (a de maior versão por texto é `20261213000003`; as aplicadas pelo painel têm versão de data, por isso "maior versão" não é "mais recente") |
| Policies | **192**; `md5` da lista `0e03a50b95b0b629976f5503222d1c3b` |
| Tabelas em `public` | **92**, todas com RLS ligada |
| Funções em `public` | **137**; `md5` `c960b1867fd9f1023ffe8b22149099bb` |
| Privilégios das tabelas de `public` (`md5` do ACL) | `3fff8c49227a79cb212ec12452ec8d53` |
| `onboarding_sessions` | **não existe** |
| Privilégios padrão do `postgres` em `public` (tabelas) | `authenticated=arwdxtm`, `service_role=arwdDxtm`, **sem `anon` e sem TRUNCATE** (já endurecidos em 23/10): a tabela nova nasce assim |
| Empresas | só `studio-exemplo` (segmento `outro`, `on`, Agenda desligada) |

## 3. Antes de aplicar (pré-validação, somente leitura)
| # | Conferir | Esperado |
|---|---|---|
| P1 | `main` com CI verde e o deploy do último commit **no ar** (a tela já responde "indisponível" sem a tabela; não aplicar com um deploy em andamento) | sim |
| P2 | Tabela `onboarding_sessions` | não existe |
| P3 | Migrations | 112 |
| P4 | Policies (contagem e `md5`) | 192 e `0e03a50b…` |
| P5 | `md5` das funções do `public` | `c960b186…` |
| P6 | `md5` do ACL das tabelas do `public` | `3fff8c49…` |
| P7 | Avisos de segurança do Supabase | 4 + 10 + 27 + 1 (iguais aos de 24/10) |
| P8 | `md5` do arquivo da migration na `main` | `b881f680d4441a6bc43ad5c82a09aa2d` |

**Parar se:** qualquer número diferente do esperado (alguém mudou o banco), ou deploy em andamento.

## 4. Aplicação
Uma chamada `apply_migration` com o SQL **exato** do arquivo da `main` (conferido o `md5` da P8). Transacional: se falhar, nada muda. Nome: `onboarding_sessoes`. A operação cria uma tabela vazia: sem bloqueio relevante e sem efeito sobre o tráfego.

## 5. Depois de aplicar (pós-validação, somente leitura)
| # | Conferir | Esperado |
|---|---|---|
| V1 | Tabela existe, com RLS ligada e **0 linhas** | sim |
| V2 | Policies da tabela | **1**: `ver`, `SELECT`, permissiva, para `authenticated`; **nenhuma** de escrita |
| V3 | Policies no total e migrations | **193** e **113** |
| V4 | Tabelas em `public` e com RLS | **93** e **93** |
| V5 | Privilégios da tabela nova | `authenticated=arwdxtm`, `service_role=arwdDxtm`, **sem `anon`, sem TRUNCATE** |
| V6 | `md5` das funções e do ACL **das outras tabelas** (excluindo a nova) | **iguais** a P5 e P6 |
| V7 | Índices e restrições | chave primária e os índices `onboarding_sessions_aberta_idx` (único parcial) e `onboarding_sessions_client_idx`, as 3 restrições nomeadas e os `check` de status, JSON, custo e modelo; 3 chaves estrangeiras (`clients` em cascata; `created_by` e `privacy_notice_ack_by`, de `auth.users`, com `set null`) |
| V8 | Avisos de segurança | **iguais** (4 + 10 + 27 + 1); a tabela tem policy, então não gera "RLS sem policy" |
| V9 | Simulação como **dono não-equipe** em transação desfeita (`set local role authenticated`): leitura devolve 0 linhas; **INSERT é recusado** pela RLS; **UPDATE e DELETE afetam 0 linhas** | sim |
| V10 | Logs da API e do Postgres (30 min): erros novos em `/c/*/onboarding`, `permission denied`, 5xx | nenhum novo |

> V9 inclui tentativas de escrita **desfeitas e esperadas como recusadas**; precisa de autorização para o classificador do modo automático não bloquear.

## 6. Fumaça (precisa do dono; eu não entro com senha)
**Pré-requisito:** a `studio-exemplo` tem segmento `outro`, então a tela dela diz "Ainda não há onboarding para este tipo de empresa". **O primeiro uso real exige uma empresa de academia.** Duas opções:
1. **Recomendada: uma empresa de teste** (por exemplo, "Academia Teste", segmento *Academia ou estúdio*), criada por você no painel Naya, com a Agenda desligada e sem nada de cliente real. A fumaça roda nela e ela pode ficar como empresa de teste. *Cria dados em produção: precisa da sua autorização.*
2. A própria empresa piloto, depois de cadastrada. Mais arriscado: o primeiro uso real de uma tela nova com dados de cliente.

**Roteiro (dono logado, na empresa de teste):** abrir `/c/<slug>/onboarding` e ver "Iniciar"; iniciar; ler o aviso; responder a triagem e 2 a 3 perguntas (uma com CPF de teste para ver o alerta); gerar a proposta (sem IA na empresa de teste, será a básica); decidir os itens (aprovar um comum, recusar outro, confirmar um reforçado); aplicar; conferir no Cérebro que só o aprovado entrou e que o histórico mostra o seu usuário. Autorizar um gerente (ou a equipe Naya) pelo e-mail, entrar com ele e conferir que preenche mas **não** autoriza nem confirma. Revogar e conferir que perde o acesso.

**Ensaio com IA real (opcional, custa centavos):** com uma chave de IA configurada na empresa de teste, gerar a proposta de novo e conferir o nível "ia", o custo registrado e que itens com dado pessoal não foram enviados. **É a única parte nunca exercitada de ponta a ponta com um provedor de verdade** (os testes usam um provedor simulado).

## 7. Observação
Como nenhum menu leva à tela, o tráfego esperado é só o da fumaça. Em 30 minutos conferir: erros 5xx em `/c/*/onboarding`, `permission denied` no Postgres, e que o worker e o resumo diário seguem normais (nada deveria mudar).

## 8. Rollback
`supabase/rollbacks/20261214000015_onboarding_sessoes.down.sql` (`drop table public.onboarding_sessions`), testado em `tests/integration/onboarding-sessoes.test.ts`. **Apaga as sessões gravadas**: antes, ver quantas há e exportar o que importar (`select count(*)` e, se houver, copiar). **Depois do rollback o app continua funcionando:** a tela volta a responder "O onboarding ainda não está disponível" (coberto por teste), sem erro. O rollback não precisa de deploy. Conferir depois: `md5` das funções e do ACL iguais a P5 e P6, **192 policies e 92 tabelas**. O registro da migration **continua** no histórico do painel (113); só se remove à mão, com autorização expressa, se for preciso refazer a aplicação com o mesmo nome.

## 9. Riscos e limites
- **Baixo.** Tabela nova, vazia, sem nenhum objeto existente alterado, com o código que a usa já no ar e preparado para a ausência dela.
- **Não verificado em navegador:** a aparência da tela (os testes cobrem estrutura e regras, não cores e espaçamento) e o fluxo com um provedor de IA real. Ambos entram na fumaça (seção 6).
- **O aviso de privacidade da tela é um rascunho** (`PRIVACY_NOTICE_VERSION = 2026-10-rascunho`). Aplicar a migration **não** liga o onboarding a nenhuma empresa nem publica o aviso: antes de uma empresa real usar, a pendência **O5** (aviso com informações confirmadas) e a **regra do catálogo** (T5, PR separado) precisam estar resolvidas.
- A retenção das sessões **não está definida** (pendência T4): nenhum prazo é prometido, e nenhuma rotina apaga sessões abandonadas.
- Esta aplicação **não** libera o onboarding para o piloto (B1) nem altera estado de módulo ou de empresa.

## 10. O que precisa da sua autorização
1. **Aplicar a migration** (seção 4), depois da pré-validação.
2. A **simulação V9** (tentativas de escrita desfeitas).
3. **Criar a empresa de teste** (seção 6) e, se quiser o ensaio com IA, configurar uma chave nela.
4. Em outra etapa, e só depois de O5 e T5: **colocar um link** para a tela.
