# Plano de aplicação em produção: máquina "Cobrança recusada (EVO)" e contatos dos alunos (migration `20261214000021_evo_maquina_cobranca.sql`)

Fatia 1 das máquinas do EVO (`docs/DESENHO_CONECTOR_EVO.md`, seção 9c: decisões G1, G2 e H3, aprovadas em 27/10/2026). Nada disto foi aplicado: tudo aqui precisa da autorização do dono.

## 1. O que muda
**Banco (migration):**
- Novo tipo de máquina de sistema, `cobranca_evo`, com o nome "Cobrança recusada (EVO)". Ela não tem passos, pesquisa, "parar quando" ou intervalo, e nunca cria `automation_runs`.
- Um gatilho cria a máquina, **desligada**, quando um conector EVO é criado. As empresas que já têm conector também ganham a sua; hoje são 0.
- A coluna nova `evo_connectors.charge_since` guarda o dia em que a máquina foi ligada pela última vez, no fuso da empresa.
  - Só um gatilho a grava: o que dispara quando a máquina passa de desligada para ligada.
  - A sessão não a grava, porque `evo_connectors` só aceita escrita do servidor.

**Código:**
- **Worker do EVO:** com a máquina desligada, não lê dívidas nem cria avisos. Ligada, lê as dívidas que vencem a partir do **maior** entre `start_date` (E4) e `charge_since`. Ligar a máquina não traz de uma vez o que venceu enquanto ela estava desligada.
- A conferência de **quem pagou** continua com a máquina ligada ou desligada, para que quem pagou nunca fique na lista.
- **H3:** cada página do espelho, com até 500 alunos, vira contatos pelo `resolveContact`, como os devedores da E-b: nome, celular, origem `importado`, identidade `ext:evo`. Valem estes limites:
  - só quem tem celular e ainda não está ligado a um contato;
  - até 200 por rodada, 4 de cada vez, com no máximo 20 s;
  - o que sobrar entra na próxima volta do espelho.

  Nenhuma requisição a mais ao EVO. Quem pediu para sair continua fora, porque o contato é reaproveitado.
- **Máquinas:**
  - O quadro mostra a máquina em Relacionamento só na empresa que a tem.
  - O cartão diz que ela monta a lista e não envia.
  - A página da máquina leva à lista de Cobranças.
  - Ligar e desligar mostram o que muda.
- **Integrações:** o cartão do EVO mostra quantos contatos foram ligados e avisa quando a máquina está desligada.

**Testes:**
- `tests/unit/conector-evo.test.ts`: 5 testes novos (corte, máquina desligada, data do corte e contatos H3).
- `tests/unit/maquinas-quadro.test.ts`: 2 testes novos.
- `tests/integration/evo-maquina-cobranca.test.ts`: 9 testes:
  - a máquina nasce com o conector e é uma só por empresa;
  - ligar marca o corte e desligar não muda;
  - permissões e isolamento entre empresas;
  - a sessão não cria nem promove a máquina;
  - as restrições;
  - o rollback.
- Snapshot de RLS: `automations` passa de 8 para 9 linhas por empresa da fixture, que tem conector EVO. Nenhuma outra célula muda.

## 2. Estado de produção hoje (leitura de 27/10/2026, somente leitura)
| Item | Valor |
|---|---|
| Migrations aplicadas | **118** |
| Policies | **206** |
| Tabelas em `public` | **103** |
| Conectores EVO / linhas do espelho | **0** / **0** |
| Máquinas `cobranca_evo` / coluna `charge_since` | **não existem** |
| `automations_kind_check` | 11 tipos, sem `cobranca_evo` |

## 3. Antes de aplicar (pré-validação, somente leitura)
Repetir a consulta da seção 2 e conferir que nada mudou: 118 migrations, 206 policies, 103 tabelas e 0 conectores EVO. Se já houver conector EVO, cada empresa com conector deve ganhar uma máquina desligada na pós-validação.

## 4. Aplicação
1. Mesclar o PR. O deploy na Vercel publica o código novo.
2. Aplicar `20261214000021_evo_maquina_cobranca.sql` pelo `apply_migration`, com o mesmo conteúdo do arquivo (conferir o `md5` antes).

Até a migration entrar, a coluna `charge_since` não existe. Nesse intervalo a leitura dos conectores falha e o worker não roda nenhum conector. É seguro, porque hoje não há conector.

## 5. Depois de aplicar (pós-validação, somente leitura)
- 119 migrations, 206 policies (nenhuma policy nova) e 103 tabelas.
- `automations_kind_check` com 12 tipos, incluindo `cobranca_evo`; `automations_cobranca_evo_check` existe.
- Os gatilhos `evo_connectors_cobranca_machine` e `automations_cobranca_evo_on` existem. As funções deles não podem ser executadas por `anon` nem por `authenticated`.
- 0 máquinas `cobranca_evo`, ou uma por empresa com conector, desligada.
- **V10, simulação dentro de transação com rollback:** como `authenticated` sem permissão, `insert` de `cobranca_evo` é recusado; `update evo_connectors set charge_since` afeta 0 linhas.

## 6. Quando a academia piloto for configurada
1. Ligar o conector, como na seção 6 do plano da E-b. A máquina aparece desligada em Máquinas.
2. Deixar uma leitura rodar com a máquina desligada e conferir em Integrações:
   - 0 dívidas na lista;
   - o espelho andando;
   - os contatos sendo ligados.
3. Conferir uns contatos importados em Contatos.
4. Ligar a máquina só quando o dono quiser. As dívidas que vencem a partir daquele dia entram na lista, e o envio continua dependendo da aprovação da lista.

## 7. Rollback
- **Primeiro**, voltar o código (reverter o PR). O código novo lê `charge_since`; sem ela, o worker para de rodar os conectores.
- **Depois**, aplicar `supabase/rollbacks/20261214000021_evo_maquina_cobranca.down.sql`. Ele remove:
  - os gatilhos;
  - as máquinas `cobranca_evo` (o gatilho de proteção fica desligado só durante esse delete);
  - a restrição;
  - a coluna;
  - o tipo novo.
- Os contatos criados pelo H3 **ficam**, porque já podem ter conversas.

## 8. Riscos e limites
- **Contatos em massa:**
  - Uma academia com 2.000 alunos leva cerca de 10 dias de leitura até todos com celular virarem contatos (200 por dia).
  - "Possível duplicidade" cria um contato novo, como na importação (E6). A equipe confere em Contatos.
- **Contato apagado:** quando um contato é apagado (LGPD), a linha dele no espelho também sai. Na volta seguinte do espelho, se ele ainda for aluno do EVO, o contato volta a ser criado. Isso vale para alunos ativos. Quem quer só parar de receber mensagens deve **pedir para sair**, e não ser apagado.
- **Etiqueta "EVO":** os contatos vindos do conector levam a etiqueta "EVO", de origem. Com o H3, todos os alunos a têm, então ela não revela quem deve (G3).
- **Tela não conferida no navegador:** o quadro e a página da máquina foram cobertos por testes, typecheck e build, mas não abri a tela logado. A conferência visual fica para a fumaça da seção 6.

## 9. O que precisa da sua autorização
1. Mesclar o PR.
2. Aplicar a migration em produção com a pré e a pós-validação e a V10.
