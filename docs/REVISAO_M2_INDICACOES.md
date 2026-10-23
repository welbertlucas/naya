# Revisão do M2 (PR #175): recompensas, rastreabilidade e recuperação

Revisão pedida antes de aprovar a semântica "ignorar" do gatilho `referrals_on_appointment` quando a Agenda está desligada ou vencida em `on`.
**Decisão do dono (23/10/2026): aceitar a omissão silenciosa (a "alternativa mínima" da seção 5); o M2b (rastro e reconciliação) NÃO foi pedido.** O M2 (PR #175) foi mesclado e **aplicado em produção em 23/10/2026**, com autorização expressa do dono (ver `docs/PLANO_APLICACAO_M1_M2.md`). As perguntas 2 e 3 da seção 6 (Indicações depende da Agenda; escopo do piloto) seguem em aberto, e a omissão aceita só é adequada para um piloto sem agendamentos e sem programa de indicações em curso.

**Conclusão da revisão: a semântica é aceitável como defesa em profundidade, mas não deve ir para produção sozinha.** Ela deixa uma omissão **silenciosa e sem recuperação pela interface**. Antes de aplicar, recomendo (a) um rastro durável da omissão e (b) uma reconciliação das indicações, descritos na seção 5. **Não alterei a #175.** Nada foi aplicado em produção.
Evidências: código e migrations, testes da #175, e um **experimento local não versionado** (PGlite, banco montado com as migrations do M2), descrito na seção 3. Não autoriza liberar nenhuma empresa.

## 1. Como o gatilho funciona (comportamento atual de produção, sem o M2)

`referrals_on_appointment` (`SECURITY DEFINER`, `AFTER INSERT OR UPDATE OF status` em `appointments`; só `service_role` executa) faz, para o contato indicado:
1. Acha a indicação do contato (`referrals` com `referred_contact_id`, status diferente de `invalida`); sai se não há, ou se o agendamento é anterior à indicação.
2. Se o agendamento não é `cancelado` e a indicação está em `lead`, muda para `agendou`.
3. Se o status do agendamento é `compareceu` e a indicação está em `lead` ou `agendou`, muda para `compareceu`.
4. Cria a **recompensa do indicador** quando o programa está ativo e: (`trigger = 'agendou'` e a indicação está em `agendou` ou `compareceu`) **ou** (`trigger = 'compareceu'` e a indicação está em `compareceu`); **e** ainda não existe recompensa do indicador para essa indicação; **e** o indicador não atingiu `max_rewards`.

Em produção esse gatilho está presente e é a função original (P15 da auditoria de produção).

## 2. As nove perguntas

1. **Quais condições geram recompensas?** As do passo 4 acima. A **única** via que cria a recompensa do **indicador** é este gatilho: não há ação da interface nem outro código que a crie (`referral_rewards` só recebe `INSERT` da aplicação para a recompensa do **indicado**, no cadastro da indicação, em `indicacao/[code]/actions.ts` e `campanhas/indicacoes/actions.ts`). Ninguém avança o `status` da indicação pela interface: a aplicação só **insere** indicações.
2. **O gatilho pode deixar de criar uma recompensa legitimamente esperada?** Sim, **na janela em que a Agenda está desligada ou vencida em `on` e uma escrita em `appointments` consegue chegar à tabela**. Com o M1 e os gates da aplicação, isso só acontece por caminhos privilegiados (chave de servidor, correção de dados, importação). Pelo uso normal da aplicação **não há escrita em `appointments` nessa janela**, então o caso real é raro. **Cenário típico de preocupação:** Agenda vencida por pendência de cobrança enquanto a empresa continua atendendo; ela não consegue marcar `compareceu` no sistema (a escrita é recusada), e ao regularizar marca depois, quando o gatilho já volta a funcionar e **cria a recompensa normalmente** (a omissão não ocorre, porque o evento acontece depois).
3. **A omissão é temporária ou definitiva?** **Definitiva para o evento ignorado**, e só se o status daquele agendamento **nunca mais for tocado**. Se o status for gravado de novo com a Agenda ativa (mesmo com o mesmo valor, porque o gatilho dispara em `UPDATE OF status`), a indicação avança e a recompensa é criada. O M2 **não retroage de propósito** (mesmo princípio da reconciliação de tarefas).
4. **Existe reconciliação ou recuperação posterior?** **Não existe nenhuma.** Não há tela, ação ou função que reavalie indicações. A recuperação possível hoje é **tocar de novo o status** do agendamento (por `change_appointment` com o mesmo status) ou escrever em `referrals` e `referral_rewards` direto pela API por quem tem `campanhas`: ambos são paliativos, não recursos do produto.
5. **Como distinguir uma indicação ignorada de uma processada?** **Não há marca.** Dá para **detectar por consulta**: indicação em `lead` cujo contato tem agendamento não cancelado criado depois da indicação (no experimento, a consulta achou as 2 ignoradas). Mas é inferência, não registro. Em `shadow`, o M2 grava o evento `shadow_block` ("teria ignorado"); em `on`, **nada** é gravado.
6. **O registro de auditoria pode ser feito sem quebrar a transação original?** **Pode**, com cuidado: gravar dentro de um **bloco com tratamento de exceção** (subtransação do `plpgsql`), de modo que uma falha no registro **nunca** aborte a escrita do agendamento; e com **limite por hora** (como o `module_gate` já faz em `shadow`) para não inundar a tabela. Hoje o `CHECK` de `client_module_events.action` não aceita um valor para isso (aceita `shadow_block`, `reconciled`, `enforcement_changed` e outros), então exige **ampliar o `CHECK`** em migration própria.
7. **O comportamento é compatível com o contrato comercial do módulo de indicações?** **Não está definido.** Indicações é uma área própria (`campanhas`), mas o único jeito de a recompensa nascer depende da Agenda. Com a Agenda desligada, **o programa de indicações (com gatilho `agendou` ou `compareceu`) não consegue recompensar**, e não há caminho manual. Isso é uma **decisão de produto**: (a) aceitar a dependência (Indicações só funciona com Agenda), ou (b) oferecer avanço manual da indicação e da recompensa.
8. **`appointments_track` deve continuar registrando toda escrita efetivamente realizada?** **Sim.** É a trilha de auditoria do agendamento: deixar de gravar o histórico de uma escrita que aconteceu criaria alteração sem rastro. O M2 não o altera, e há teste na #175 (histórico gravado com a Agenda desligada).
9. **Há risco de duplicação ou perda de recompensa em reprocessamentos?** **Duplicação: não nas condições testadas.** O gatilho só cria a recompensa se `not exists` (recompensa do indicador para a indicação) e respeita `max_rewards`. No experimento: **reprocessar o mesmo agendamento 3 vezes gerou 1 recompensa**, e com `max_rewards = 1` um **segundo indicado** do mesmo indicador **não** gerou outra (ambos ficaram `compareceu`). **Perda:** a da pergunta 2. **Ressalva (não verificada):** não há índice único em `(referral_id, beneficiary)`; sob concorrência real (duas transações que não atualizam `referrals`) uma duplicata é teoricamente possível. Não reproduzi isso.

## 3. Experimento local (não versionado)
Banco PGlite montado com as migrations até o M2, enforcement `on`, Agenda desligada, programa com gatilho `compareceu` e `max_rewards = 1`, dois indicados:
- Escritas do servidor (agendamento criado e status `compareceu`) com a Agenda desligada: **as duas indicações ficaram em `lead` e nenhuma recompensa foi criada**; a consulta de detecção encontrou **2** indicações ignoradas.
- Com a Agenda religada e o status regravado: **1 recompensa** após 3 reprocessamentos do primeiro e 1 reprocessamento do segundo; ambas as indicações passaram a `compareceu`; o limite `max_rewards` foi respeitado.
Foi um teste temporário, removido depois; **não está em nenhuma PR**. Passá-lo a teste permanente fica para a proposta da seção 5.

## 4. Veredito sobre a semântica "ignorar"
| Pergunta | Resposta |
|---|---|
| É segura (não cria recompensa indevida)? | **Sim**, dentro do que foi testado |
| É coerente com a fila (que neutraliza em vez de recusar)? | **Sim** |
| Evita interromper operações legítimas (exclusão, cascata, escrita do servidor)? | **Sim**: não levanta erro e o gatilho não dispara em `DELETE` |
| Perde uma recompensa legítima de forma silenciosa? | **Pode**, em escritas privilegiadas na janela desligada, **sem rastro e sem recuperação** |
| Deve ir para produção como está? | **Não recomendo.** Aceitável como defesa em profundidade, mas precisa dos itens abaixo ou de uma decisão consciente do dono de aceitar a omissão silenciosa |

## 5. Proposta (nada implementado; a #175 não foi modificada)
**M2b, em PR separada, sobre a #175:**
1. **Rastro durável em `on`:** ampliar o `CHECK` de `client_module_events.action` com `ignored_by_module` e registrar a omissão **dentro de um bloco com tratamento de exceção**, com limite por hora por empresa e contexto (contexto `trigger:referrals_on_appointment`), sem nunca abortar a escrita original.
2. **Reconciliação das indicações:** função idempotente, acionada pela equipe Naya na tela de módulos (como a reabertura de tarefas), com **prévia** (quantas indicações e recompensas seriam criadas) e confirmação, que reaplica a regra do gatilho às indicações em `lead` ou `agendou` cujo contato tem agendamento válido, **só com a Agenda ativa**, sem duplicar (`not exists` e `max_rewards`) e registrando o evento `reconciled`.
3. **Teste permanente** do experimento da seção 3 (reprocessamento, `max_rewards`, detecção) e testes de concorrência da recompensa, se viável.
4. **Decisão de produto** sobre a pergunta 7 (Indicações depende da Agenda, ou ganha avanço manual).

**Consequências:** mais uma migration (o `CHECK`) e código na tela de módulos; custo pequeno por escrita (só fora de `allowed`); risco baixo de regressão, porque `off`, `shadow` e a Agenda ligada ficam como no M2. **Alternativa mínima:** aplicar o M2 como está **e** aceitar a omissão silenciosa, registrando a decisão (adequada só para um piloto sem agendamentos e sem programa de indicações em curso).

## 6. Decisões que dependem do dono
1. Aceitar a omissão silenciosa do M2 (alternativa mínima) ou pedir o **M2b** (rastro e reconciliação).
2. **Indicações depende da Agenda?** Se não, qual é o avanço manual desejado.
3. O gatilho de indicações entra no escopo do piloto? (Piloto sem programa de indicações ativo dispensa o tema.)

## 7. Limites
Análise de código e experimento local único, em PGlite; nenhuma leitura de dados de produção; concorrência da recompensa não testada; nada aplicado.
