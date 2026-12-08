# Desenho do conector EVO (W12): avisos de cobrança vindos do sistema da academia

**Status (27/10/2026): só documento, sem código, migration ou produção.** O dono decidiu não usar o Webhook PRO (pago), então o conector usa só a API Plus, que já vem no EVO Black. A tela de permissões do EVO não listava o endpoint de débitos (`/receivables/debtors`), mas o **ensaio E-a mostrou que ele responde** com o token da Naya (seção 0), e com isso volta o link de cada cobrança. As decisões E1 a E12 foram aprovadas pelo dono em 27/10/2026, conforme a recomendação. As decisões novas E13, E5b e E14 (seção 0) também foram aprovadas em 27/10/2026, conforme a recomendação, assim como G1 a G4 (seção 9c; a G3 foi revista para "sem etiqueta") e H1 a H7 (aprovadas em 27/10/2026, conforme a recomendação). **Todas as decisões estão aprovadas.** A parte E-b (o conector) já está em produção; as próximas fatias estão no fim da seção 9c. Continua o `docs/DESENHO_DISPARO_COBRANCA.md`, PR #221. A parte 2a já monta a lista de cobrança a partir dos avisos `cobranca.falhou` e `cobranca.paga`, e este conector produz esses avisos lendo o EVO.

## 0. Resultado do ensaio E-a (27/10/2026, academia piloto)
Feito com o token "Naya" (só "Contas Receber - Consulta" e "Cliente - Consulta"), lido do Keychain do dono. Foram **5 requisições**, todas de consulta. Nenhuma credencial e nenhum dado de aluno saíram da máquina do dono: o script mostrou só status, contagens, nomes de campos e formatos.

| Chamada | Resultado |
|---|---|
| `GET /receivables?accountStatus=4` (vencimento nos últimos 30 dias) | 200. **162 contas atrasadas.** O aluno vem em `idMemberPayer`, não em `idMember` como diz a documentação. `status` e `paymentType` vêm como objeto `{id, name}`. Não há link. |
| `GET /receivables?accountStatus=2,3&receivingDateStart=<ontem>` | 200. Total de 2.202, alto demais para um dia. O filtro de data de recebimento pode não estar sendo aplicado: **a confirmar** antes de usar essa consulta. |
| `GET /receivables/debtors?debtStatus=1` | **200: responde com este token**, mesmo sem aparecer na tela de permissões. Traz `memberId`, `debtAmount`, `dueDate`, `daysLate`, `debtStatus` (texto, como `open`), `memberStatus`, `idMemberMembership`, **`checkoutLink`** e **`checkoutLinkFullDebt`** (diferentes entre si), **`chargeAttemptsCount`** (4 a 6 nos exemplos) e **`lastAcquirerDeclineReason`**. Os links são todos de `evo-totem.w12app.com.br`. Os primeiros devedores eram alunos **inativos**, com dívidas antigas, o que confirma a necessidade da E4. |
| `GET /v2/members?idsMembers=...&showMemberships=true` | 200, os 3 membros numa chamada só. O telefone vem em `contacts[]` com `contactType: "Cellphone"`, **11 dígitos, sem DDI e sem máscara** (DDD + número): a Naya só acrescenta o 55. **Não existe `nickName`**: há `firstName`, `registerName` e `usePreferredName` (nome social). Vêm também `birthDate` (preenchido), `lastAccessDate` e `memberships[]` com `startDate`, `endDate`, `membershipStatus`, `valueNextMonth`, `loyaltyEndDate`, `signedTerms` e `contractSigningUrl`. Dados sensíveis (documento, endereço) também vêm e serão descartados. |

**O que muda no desenho por causa do ensaio:**
- **A fonte principal volta a ser o `/receivables/debtors`.** Ele traz numa chamada tudo o que a cobrança precisa: valor, vencimento, situação, tentativas, motivo da recusa e o **link de cada cobrança**.
  - As contas a receber (`/receivables`) ficam como reserva, caso o `debtors` deixe de responder.
  - Nas seções 3 e 4, onde está "`/receivables` com situação 4", vale o `debtors` com `debtStatus=1`.
  - Para saber quem pagou, vale o `debtors` com `debtStatus=2,3` e `paymentDateStart`.
- **A E11 vira reserva:** o `{link}` é o link de cada cobrança (decisão E13). O link fixo da academia só é usado se o `debtors` parar de responder.
- **Domínio a cadastrar** na integração da Naya: `evo-totem.w12app.com.br`.
- **E5 ajustada:** como não existe apelido, o `{nome}` é o nome social (`registerName`) quando `usePreferredName` for verdadeiro, senão o `firstName` (E5b).
- **Consumo:** a rodada diária fica em cerca de 3 requisições: devedores novos, telefones em lote e quem pagou.

| # | Decisão nova | Aprovado (27/10/2026, conforme a recomendação) |
|---|---|---|
| E13 | Qual link vai no `{link}` | O **`checkoutLink`** da própria cobrança, porque ele bate com o `{valor}` da mensagem. Se a pessoa tiver mais de uma dívida aberta (E7), a lista mostra "N débitos em aberto", e o dono pode preferir o link da dívida total. Só valem links de `evo-totem.w12app.com.br`. |
| E5b | `{nome}` sem apelido no EVO | Nome social (`registerName`) quando `usePreferredName` for verdadeiro, senão o primeiro nome (`firstName`). |
| E14 | Usar o número de tentativas e o motivo da recusa | **Só na tela da lista**, para o dono ver, por exemplo, "6 tentativas, cartão recusado". **Nunca no texto da mensagem**, porque o motivo da recusa do cartão é dado financeiro da pessoa. |

## 1. Em palavras simples
- Uma vez por dia, de manhã, a Naya **consulta o EVO** e pega as contas a receber **atrasadas** que ainda não viu, com valor e vencimento.
- Na mesma rodada, a Naya busca o telefone e o plano dessas pessoas (**uma chamada para todas**) e vê quem **pagou** desde ontem. Quem pagou sai da lista.
- Quem entra vai para a lista da parte 2a, como hoje. O dono revisa e aprova, com o texto fixo e as regras C1 a C10.
- **Custo zero para a academia:** a API Plus já está incluída no EVO Black. A Naya fica sabendo **no dia seguinte**, o que basta, porque o envio já depende da aprovação do dono.
- **O que muda:** a API liberada nesta conta **não dá o link de pagamento de cada cobrança**. O `{link}` passa a ser um link **fixo da academia**, cadastrado pelo dono (decisão E11).

## 2. O que o EVO oferece (conferido em 27/10/2026)
Fontes: [Integração EVO API](https://evohelp.w12app.com.br/pt-BR/articles/11830973-integracao-evo-api), [Planos](https://evohelp.w12app.com.br/pt-BR/articles/13620371-planos-api-evo) e a referência técnica em [api.abcevo.com](https://api.abcevo.com/) ([contas a receber](https://api.abcevo.com/get-receivables-32242770e0.md), [membros](https://api.abcevo.com/get-members-32242676e0.md), [limites](https://api.abcevo.com/limites-de-requisi%C3%A7%C3%B5es-1797981m0.md)). As permissões foram lidas na tela "Novo token" do EVO da academia piloto, sem criar token nenhum.

**Permissões que esta conta libera** (leitura, das que importam aqui):
| Permissão no EVO | Endpoints | Uso aqui |
|---|---|---|
| Contas Receber - Consulta | `GET /api/v1/receivables` | contas atrasadas e quem pagou |
| Cliente - Consulta | `GET /api/v2/members` (lista e em lote por `idsMembers`), perfil do membro | telefone e plano dos novos, **numa chamada só** |
| Cliente - Consulta sem dados sensíveis | só informação básica, buscando por e-mail, documento ou telefone | não serve: não busca pelo id do membro |

O endpoint de débitos (`/receivables/debtors`, com link de pagamento e motivo da recusa) **não aparece** em nenhuma permissão desta conta. A tela avisa que a conta está na "versão legada" da API.

**`GET /api/v1/receivables`:** filtra por vencimento, data de recebimento, data de cobrança, data de atualização, membro, tipo de pagamento e situação (`accountStatus`: **1 em aberto, 2 recebido, 3 cancelado, 4 atrasado**). Devolve `idReceivable`, `idMember`, valor (`ammount`), valor pago, vencimento, data de recebimento, tipo de pagamento, parcela e descrição. **Não traz link de pagamento.**

Limites:
- **API Plus:** **1.000 requisições por mês e 100 por dia**, divididas com as integrações que a academia já usa. Na academia piloto, a aba Consumo mostrou **0 requisições em outubro de 2026** somadas nos 3 tokens existentes.
- **Para todos:** 5 requisições por segundo e 40 por minuto por IP. O código 423 bloqueia a chave por "consumo excessivo", e aí é preciso **parar** e falar com o suporte.
- A autenticação é **Basic**: o usuário é o DNS da academia e a senha é o token. O token tem data de expiração e as suas próprias permissões. Criar token exige o login e a senha do EVO (só o dono faz).

## 3. Proposta: uma rodada por dia, só leitura
```
Todo dia às 4h (horário da empresa; era 7h até 07/12/2026), no worker que já roda a cada 5 min:
  1. GET /receivables?accountStatus=4&dueDateStart=<data em que o conector foi ligado>   (páginas de 50)
     └─ novos = idReceivable que a Naya ainda não viu
  2. GET /members?idsMembers=<idMember dos novos>&showMemberships=true                  (1 chamada por 50 pessoas)
     └─ telefone celular → contato da Naya (cria se não existir, E6); plano ativo → {plano}
     └─ cada conta nova vira um aviso cobranca.falhou da Naya → cobranca_aplicar_aviso → lista
  3. GET /receivables?accountStatus=2,3&receivingDateStart=<ontem>                       (quem pagou ou foi cancelado)
     └─ se o membro está na lista em aberto → aviso cobranca.paga (sai da lista)
Antes de cada envio da parte 2b:
  GET /receivables?accountStatus=2,3&receivingDateStart=<hoje>                          (quem pagou hoje sai antes do envio, E8)
```
- **Carga inicial do espelho (decisão do dono, 08/12/2026):** a rodada diária só importa umas 2 páginas de 50 alunos (cada página leva ~4 s no EVO e ~9 s para virar contatos; a rota tem 60 s). Enquanto a primeira volta completa da lista não termina (`evo_connectors.mirror_loaded` falso), o worker faz também **passagens só do espelho das 2h30 às 5h**, uma por volta (a cada 5 min), com teto de **30 consultas no dia**, guardando 10 para a rodada das 4h até ela fechar o dia. O teto do mês (300) continua, e a carga guarda 10 para cada rodada diária que ainda falta no mês (em dezembro de 2026 isso deixa umas 60 consultas para a carga; o que faltar continua em janeiro). Quando a lista acaba (só com uma resposta em formato de lista; formato estranho não encerra a carga), `mirror_loaded` vira verdadeiro e o conector volta a 10 por dia. As passagens não leem dívidas nem quem pagou e não contam como tentativa da rodada diária (reserva própria em `mirror_tick_at`). O token do Itapoã é da versão legada da API (sem custo por consulta na tela do EVO, conferido em 08/12/2026).
- **Nada no EVO é alterado:** o token pede só permissões de consulta.
- **Sem repetir:** cada `idReceivable` vira um aviso uma vez só, com o id `evo:<idReceivable>`. O recebimento atual já ignora o mesmo id.
- **Se a rodada falhar** (EVO fora do ar ou 429): tenta de novo na próxima volta do worker, até 3 vezes no dia. A data da última rodada só avança quando tudo deu certo.
- **"Atrasado" no lugar de "cobrança recusada":** a API liberada não diz por que a conta não foi paga, só que passou do vencimento sem pagamento. Para a cobrança isso basta. O ensaio confere se a recorrência recusada no cartão aparece mesmo como "atrasado" no dia seguinte.

## 4. Do EVO para a Naya
| Na Naya | Vem de | Observação |
|---|---|---|
| `id` do aviso | `evo:` + `idReceivable` | não duplica |
| contato | telefone celular dos contatos do membro, normalizado (55 + DDD + número) | sem celular: a pessoa fica fora ("contato sem telefone") |
| `{nome}` | apelido do membro, senão o primeiro nome | E5 |
| `{plano}` | contrato ativo do membro (`showMemberships`) | se não vier, o texto não deve usar `{plano}` |
| `{valor}` | `ammount` menos `ammountPaid` | o que falta pagar |
| `{vencimento}` | `dueDate` | |
| `{link}` | **link fixo da academia**, cadastrado na integração | E11. Continua passando pela lista de domínios |
| `empresa` | nome da empresa na Naya | como hoje |

Do EVO a Naya guarda **só** isso. A permissão "Cliente - Consulta" devolve também dados sensíveis (documento, endereço), que **são descartados** assim que o telefone e o plano são lidos. Nada disso vai para o banco, para log ou para a tela.

## 5. Segurança e dados
- **Token da API do EVO:** fica cifrado na tabela `secrets`, como a chave de assinatura das integrações. Ele nunca volta para a tela, para log ou para erro. O dono cola o token numa tela da Naya, e o token **não passa pelo chat**. É um token **novo e exclusivo da Naya**, com as permissões da E3 e mais nenhuma.
- **Consumo:** a Naya conta as próprias requisições e tem **teto próprio** (E2). Ela respeita o limite por segundo e espera no 429. No 423, **desliga o conector e avisa o dono** (E10).
- **Contatos:** o conector cria o contato com nome e telefone, origem `importado` e a marca "EVO" (E6). Quem pediu para sair continua de fora para sempre.
- **LGPD:** a academia é a controladora e a Naya opera em nome dela. A cobrança de um contrato vigente se apoia na execução do contrato. Só os campos da seção 4 são guardados.

## 6. Quanto consome (estimativa para uma academia com 200 contas atrasadas por mês)
| Item | Por dia | Por mês |
|---|---|---|
| Contas atrasadas desde a ligação (1 a 3 páginas) | 1 a 3 | cerca de 60 |
| Telefones e planos dos novos (1 chamada para até 50) | 1 | cerca de 30 |
| Quem pagou desde ontem | 1 | cerca de 30 |
| Conferência antes do envio (2b) | 0 a 1 | cerca de 25 |
| **Total** | **3 a 6** | **cerca de 145**, de 1.000 |

**Custo para a academia: R$ 0.** A busca de atrasadas cresce com o tempo, porque inclui tudo o que venceu desde a ligação e não foi pago. Se passar de 3 páginas, a rodada olha só os últimos 60 dias de vencimento, e as contas mais antigas que já estão na lista continuam lá.

## 7. O que não muda
A parte 2a continua igual: a lista, quem fica de fora e por quê, o dono tira e devolve contatos, o texto é fixo. As decisões C1 a C10 do envio (parte 2b) também. O conector só **produz** os avisos `cobranca.falhou` e `cobranca.paga`, os mesmos que um sistema qualquer poderia mandar.

## 8. Entrega em partes (cada uma com PR em rascunho, testes, plano de aplicação e rollback)
- **E-a. Ensaio, sem código e sem mensagem:** o dono cria o token com as permissões da E3. Pelo terminal dele, com o token fora do chat, fazemos **3 chamadas**: atrasadas (só a primeira página), os membros de 2 ou 3 delas e quem pagou ontem. O objetivo é confirmar os campos reais, o formato do telefone, se a recorrência recusada aparece como "atrasado" e o link fixo da E11. Entra também **uma 4ª chamada**, ao `/receivables/debtors` (primeira página): a tela de permissões não lista esse endpoint, mas a chamada mostra se ele responde ou se é recusado. Se responder, o `{link}` passa a ser o **link de cada cobrança** (`checkoutLinkFullDebt`), e o link fixo da E11 fica só como reserva.
- **E-b. Conector:** tela de cadastro (DNS, token, filial, data de início e link de pagamento), rodada diária no worker, **espelho diário mínimo dos alunos** (E12, seção 9b), criação de contatos, avisos no formato da Naya, contador e teto de requisições, e trava no 423. A migration acrescenta o tipo de integração, o link fixo, o estado da rodada e a tabela do espelho. Só a cobrança fica ligada.
- **E-c. Teste real** na academia, com a parte 2b ainda **desligada**: os avisos entram na lista e o dono confere se os nomes, valores e vencimentos batem com o EVO.

## 9. Decisões do dono
Todas aprovadas pelo dono em 27/10/2026, conforme a recomendação. A E3 revista e a E11 foram aprovadas depois da leitura das permissões.

| # | Decisão | Situação |
|---|---|---|
| E1 | Plano do EVO | Aprovado: **API Plus**, já incluída. **Sem** API Pro e **sem** Webhook PRO. |
| E2 | Teto de requisições da Naya | Aprovado: **10 por dia e 300 por mês**. Ao chegar no teto, a rodada para e avisa o dono. Exceção aprovada pelo dono em 08/12/2026: até **30 por dia** durante a carga inicial do espelho (seção 3). |
| E3 | Permissões do token | Aprovado: um token **novo e exclusivo da Naya**, com **"Contas Receber - Consulta"** e **"Cliente - Consulta"**, e mais nenhuma. A segunda devolve dados sensíveis, que a Naya descarta (seção 4). A versão sem dados sensíveis não busca pelo id do membro. |
| E4 | De quando para frente as contas entram | Aprovado: só as **com vencimento a partir do dia em que o conector for ligado**. |
| E5 | Qual nome usar em `{nome}` | Aprovado: o **apelido**, se houver, senão o **primeiro nome**. |
| E6 | Criar o contato na Naya quando o aluno ainda não é contato | Aprovado: **sim**, com nome e telefone, origem `importado` e a marca "EVO". |
| E7 | Mais de uma conta atrasada da mesma pessoa | Aprovado: **uma mensagem só**, com a conta mais recente. A lista mostra "N contas em atraso". |
| E8 | Horário da rodada | Aprovado: **7h**; mudado pelo dono para **4h** em 07/12/2026 (janela de 0h a 5h indicada pelo suporte do EVO, depois da carga noturna do Atlas). Antes de cada envio da 2b, a Naya confere quem pagou hoje. |
| E9 | Usar o `ClearedDebt` (aviso imediato de pagamento) | Aprovado: **não na versão 1**. |
| E10 | Comportamento no 423 ou com o limite esgotado | Aprovado: **desligar o conector e avisar o dono**. Religar só pelo botão do dono. |
| E11 | De onde vem o `{link}`, já que a API liberada não dá o link de cada cobrança | Aprovado: um **link fixo de pagamento da academia**, cadastrado pelo dono na integração (por exemplo, a página do aluno no site ou totem do EVO, onde ele entra e paga). O link passa pela lista de domínios e é o mesmo para todos. Se a academia não tiver essa página, o texto fica **sem link** e diz para responder a mensagem ou procurar a recepção. |

## 9b. Além da cobrança: os outros gatilhos do EVO (decisão E12, aprovada em 27/10/2026)
O dono mostrou a lista de gatilhos da Automação do CRM do EVO (43 regras: sem presença, vencimento de contrato, aniversário, PAR-Q, avaliação física, boleto, cobrança recusada do débito recorrente, saldo devedor, rematrícula, cancelamento etc.). No EVO, essas regras só chamam um sistema de fora pelo **Webhook PRO**, que é pago. Sem ele, a Naya pode **montar os mesmos gatilhos lendo a API** uma vez por dia, desde que o dado exista nos endpoints liberados nesta conta.

O que a documentação mostra nos endpoints das permissões da E3, mais as de consulta que a conta libera:
| Gatilho do EVO | Dado na API | Onde | Situação |
|---|---|---|---|
| Aniversário do cliente (ativo e inativo) | `birthDate` | `GET /members` (Cliente - Consulta) | **disponível** |
| Sem presença | `lastAccessDate` (última passagem) | `GET /members`. Também há `Get Entries` (Entradas - Consulta) | **disponível** |
| Antes e depois do vencimento do contrato, renovação, não renovados | `memberships[].startDate`, `endDate`, `membershipStatus`, `idMemberMembershipRenewed`. A busca filtra por fim de contrato (`membershipEndDateStart/End`) | `GET /members?showMemberships=true`. Também há `Get non-renewed Clients` (Contratos - Consulta) | **disponível** |
| Contrato assinado ou não | `signedTerms`, e o link para assinar (`contractSigningUrl`) | `GET /members` e contrato por id (Contratos de Clientes - Consulta) | **disponível** (o link, no contrato por id) |
| Multa de cancelamento | `cancellationFine` (valor da multa) e `remainingValue` (quanto falta pagar), com `minPeriodStayMembership` e o fim da fidelidade (`loyaltyEndDate`) | resumo de contratos (`/api/v3/membermembership`) e contrato por id (Contratos de Clientes - Consulta) | **parcial**: a permissão desta conta libera o resumo só dos contratos **cancelados**. Ali a multa é a que **foi cobrada** no cancelamento, e serve para avisar depois de cancelar. A multa que um aluno **ativo** pagaria se cancelasse hoje não vem pronta. Calculá-la seria inventar regra da academia, e a Naya não faz isso. O ensaio confere se o resumo de um contrato ativo traz `cancellationFine` preenchido |
| Cancelamento agendado e cancelamento | `cancelDate`, `cancelDateOn` | contrato por id | **disponível** |
| Vencimento da avaliação física | `assessmentEndDate` | contrato por id | **a confirmar** no ensaio |
| Atraso no pagamento e saldo devedor | contas a receber com situação 4 | `GET /receivables` | **disponível** (é a cobrança da versão 1) |
| Tentativas de cobrança sem recebimento, motivo da recusa | `chargeAttemptsCount`, `lastAcquirerDeclineReason` | só no `/receivables/debtors` | **não liberado** nesta conta |
| PAR-Q preenchido ou vencido | não aparece em nenhum endpoint liberado | | **não disponível** |
| Vencimento e não pagamento de boleto | contas a receber por tipo de pagamento e vencimento. Também há `Boletos PjBank - Consultar` | `GET /receivables` | **disponível** |
| Oportunidade (cadastro, visita, aniversário) | `Get prospects` | Oportunidade - Consulta | **disponível**, com outra permissão |

**Proposta:** o conector guarda um **espelho diário e mínimo dos alunos**, com só os campos acima que algum gatilho usa: nascimento (dia e mês), última passagem, início, fim e situação do contrato e se está assinado. O telefone já vem na mesma chamada da cobrança, então isso **quase não custa requisição a mais**. A busca de membros devolve até 10.000 por chamada e aceita "atualizados desde" (`updateDate`). A carga inicial é feita uma vez, de madrugada.

**Cada gatilho novo continua sendo uma fatia própria**, com o texto aprovado pelo dono e as mesmas regras de envio: o espelho só **disponibiliza** o dado. A Naya já tem as máquinas de aniversário e de follow-up, e elas podem passar a usar o EVO como fonte.

| # | Decisão | Aprovado (27/10/2026, conforme a recomendação) |
|---|---|---|
| E12 | Escopo do conector | Construir na E-b **o espelho diário dos alunos** (campos acima, mínimos), com **só a cobrança ligada**. Aniversário, vencimento de contrato, contrato não assinado e sem presença entram depois, um por vez, cada um com a sua aprovação. A E3 continua valendo: as duas permissões cobrem o espelho. Contrato por id, entradas e oportunidades só entram com a permissão certa quando o gatilho que precisa delas for aprovado. |

## 9c. Ligar e desligar os gatilhos: máquinas, etiqueta e lista (decisões G1 a G4, aprovadas em 27/10/2026)
O dono perguntou como cada gatilho do EVO é ligado e desligado dentro da Naya, se usa máquinas ou etiquetas, e onde fica a etiqueta. A regra é **separar a fonte da ação**:
- o **conector** (Configurações > Integrações) só traz os dados do EVO;
- **o que a Naya faz** com esses dados fica nas **Máquinas**, cada uma com o seu botão de ligar e desligar.

| # | Decisão | Aprovado (27/10/2026, conforme a recomendação) |
|---|---|---|
| G1 | Onde se liga e desliga cada gatilho | Cada gatilho do EVO vira **uma máquina própria** no quadro de Automações, com Ligar e Desligar. A primeira é **"Cobrança recusada (EVO)"** (gatilhos 21 e 25 do EVO). **Nasce desligada.** Desligada, o conector continua lendo o EVO (espelho e etiqueta), mas **ninguém entra na lista de Cobranças**. Desligar o conector inteiro continua em Integrações. |
| G2 | A máquina de cobrança envia sozinha? | **Não.** Ligada, ela só **monta a lista**. O envio sai sempre com a aprovação do dono, lista por lista (C2). Envio automático, sem aprovação, só numa fatia futura e se o dono pedir. |
| G3 | Etiqueta: na Naya ou no EVO? | **Revista em 27/10/2026: sem etiqueta.** Ela repetiria a lista de Cobranças e exporia quem deve a todos que veem os contatos. As listas do EVO ficam no Radar (H1). Nada é escrito no EVO (E3). |
| G4 | Lista de transmissão para quem está devendo | A **mensagem de cobrança sai só pela tela de Cobranças**, com texto fixo, aprovação, intervalo de 7 dias, teto diário e respeito a quem pediu para sair. Outras mensagens para listas do EVO (ativos, inativos, contrato vencendo) saem por Campanhas, com o público vindo do Radar (H1). |

### Listas do EVO no Radar, máquinas configuráveis e imagem (decisões H1 a H7)
O dono sugeriu levar as listas do EVO para o **Radar** e para as **Campanhas** em vez de usar etiqueta, e pediu duas coisas: a máquina **"Ativos sem passagem"** com o número de dias definido por ele, e **imagem nas máquinas** (por exemplo, para quem faltou: primeiro a imagem, depois o texto).

| # | Decisão | Situação |
|---|---|---|
| H1 | Onde ficam as listas do EVO | **Aprovado (27/10/2026):** no **Radar, como condições novas**: devendo no EVO, situação no EVO (ativo ou inativo), contrato vence em até N dias e sem passagem há N dias. O aniversário passa a usar também a data do EVO. A lista pode ser salva como filtro e usada como público das **Campanhas** (Marketing Digital). Sem etiqueta. |
| H2 | Quem vê "Devendo no EVO" | **Aprovado:** só o dono e quem tem a permissão `campanhas`. Quem só tem `radar` vê as outras condições, mas não a de dívida, porque é informação financeira. |
| H3 | Trazer todos os alunos do EVO como contatos | **Aprovado:** sim, com nome e celular, origem `importado`, pelo caminho único de criação de contatos (`resolveContact`). Os dados vêm na mesma leitura do espelho, sem requisição a mais. Quem pedir para sair sai de tudo. Sem isso, campanha para ativos e inativos não alcança ninguém. |
| H4 | Recomendações do Cérebro | **Aprovado:** as listas do EVO viram **sugestões de ação no Radar** (por exemplo, "23 alunos com contrato vencendo esta semana: quer criar uma campanha?"), mas **nunca disparam sozinhas**. |
| H5 | "Ativos sem passagem" | **Aprovado (27/10/2026):** uma **máquina** (G1), desligada ao nascer, só para alunos **ativos** no EVO. Na configuração, o dono define **quantos dias sem passagem** disparam a mensagem (de 3 a 90; sugestão: 14). A lista "sem passagem há N dias" continua no Radar (H1), para campanhas pontuais. |
| H6 | A máquina "Ativos sem passagem" envia sozinha? | **Aprovado:** sim, como as outras máquinas de relacionamento da Naya (aniversário, por exemplo), depois que o dono a liga. As regras: **uma mensagem por ausência** (só volta a valer depois que o aluno passar na catraca de novo); dentro do horário de funcionamento e fora do silêncio; respeita quem pediu para sair, o teto diário do WhatsApp por QR (C8) e o modo de teste. Diferente da cobrança, não precisa de lista aprovada, porque não fala de dinheiro. |
| H7 | Imagem nas máquinas | **Aprovado:** toda máquina pode ter **uma imagem** (JPG ou PNG, até 5 MB), enviada **antes do texto**. A imagem fica no armazenamento da Naya, com prévia na tela da máquina. Por canal: no **WhatsApp por QR**, entra uma rota nova de envio de imagem no gateway, liberada no proxy; no **WhatsApp oficial**, fora da janela de 24 h só vai por modelo aprovado com imagem (dentro da janela, vai direto); o **Instagram** já envia. É uma fatia própria, para todas as máquinas, não só as do EVO. |

**O que isso muda no código (antes de ligar o conector numa empresa real):**
- Máquina **"Cobrança recusada (EVO)"** no quadro de Automações, desligada ao nascer (G1 e G2).
- Contatos para os alunos do EVO a partir do espelho (H3).
- **Pendência conhecida, de antes:** o processamento da fila de campanhas de WhatsApp precisa ser conferido antes da primeira campanha com listas do EVO.

**Ordem sugerida das próximas fatias**, cada uma com PR em rascunho, testes e plano:
1. Máquina "Cobrança recusada (EVO)" e contatos dos alunos (H3).
2. Condições do EVO no Radar (H1 e H2) e público das Campanhas (feita no PR rascunho `feat/evo-condicoes-radar-campanhas`, com a migration 24 e o plano em `docs/PLANO_APLICACAO_EVO_CONDICOES_RADAR.md`). Decisão confirmada pelo dono em 28/10/2026: filtro com "Devendo no EVO" não serve de público de campanha nem de máquina de e-mail, porque a cobrança sai só pela tela de Cobranças (G4).
3. Máquina "Ativos sem passagem" (H5 e H6) (feita no PR rascunho `feat/evo-ativos-sem-passagem`, com a migration 25 e o plano em `docs/PLANO_APLICACAO_EVO_ATIVOS_SEM_PASSAGEM.md`; decisão do dono em 28/10/2026: a Naya não abre conversa nova; só fala com quem já escreveu (o primeiro contato fica registrado em `contacts.first_contact_at`, migration 26). Decisões da implementação, a confirmar: o corte pelo dia em que a máquina foi ligada e o teto de 100 por dia com 20 a 40 s entre mensagens).
4. Imagem nas máquinas (H7), começando pelo WhatsApp por QR.
5. Sugestões do Cérebro no Radar (H4).

## 10. Riscos e o que só o ensaio confirma
- **Link genérico:** a pessoa recebe um link para a área de pagamento da academia, não o checkout da cobrança dela. Na API desta conta, o link de cada cobrança só existe no `/receivables/debtors` (`checkoutLink` e `checkoutLinkFullDebt`). Nenhum outro endpoint liberado devolve ou gera esse link: carrinho e Pix exigem permissão de edição e criariam uma venda nova, o que a Naya não faz. O link também não pode ser montado pela Naya, porque o código no fim dele (`/site/checkout/<código>`) é gerado e cifrado pelo EVO. Caminhos para ter o link de cada cobrança: a 4ª chamada do ensaio, pedir ao suporte da W12 que libere o `debtors` para o token, ou o Webhook PRO, que o dono descartou. É um passo a mais para ela. Se a W12 liberar o `/receivables/debtors` nesta conta no futuro, o conector passa a usar o link de cada cobrança, sem mudar o resto.
- **"Atrasado" e recorrência recusada:** é preciso confirmar no ensaio que a mensalidade recusada no cartão vira "atrasado" e quando isso acontece.
- **Dados sensíveis no caminho:** a permissão "Cliente - Consulta" devolve mais do que o necessário. O código lê só o telefone e o plano, e um teste garante que nada além disso é gravado.
- **Limite dividido:** hoje o consumo das outras integrações é zero. O contador da Naya (E2) protege o resto.
- **Multiunidade:** a versão 1 trata **uma filial por integração**, com um token de filial. Atenção: o link de checkout do teste era da unidade 16 (unidade diferente), e a tela lida foi a da unidade 7. O token precisa ser criado na unidade certa.

## Anexo: os gatilhos da Automação do EVO, um por um (capturas do dono, 27/10/2026)
Os IDs e os nomes são os da tela do EVO. A Naya usa os **mesmos nomes** quando montar cada gatilho, para a academia reconhecer. "Liberado" quer dizer que o dado está nas permissões da E3 (Contas Receber - Consulta e Cliente - Consulta). "Outra permissão" quer dizer que o dado existe na API, mas o gatilho só entra com mais uma permissão de consulta, aprovada junto com ele (E12). As IDs 20 e 27 não apareceram nas capturas.

| ID | Gatilho no EVO | Dado na API | Situação |
|---|---|---|---|
| 1 | Sem presença | última passagem (`lastAccessDate`) | liberado |
| 2 | Antes do vencimento do contrato | fim do contrato (`memberships[].endDate`) | liberado |
| 3 | Após o vencimento do contrato | idem | liberado |
| 4 | Antes do vencimento da avaliação física | `assessmentEndDate` do contrato | outra permissão (Contratos de Clientes - Consulta); a confirmar |
| 5 | Após o vencimento da avaliação física | idem | outra permissão; a confirmar |
| 6 | Antes do vencimento do treino | treinos do aluno | outra permissão (Treinos - Consultar); a confirmar |
| 7 | Após a matrícula | início do contrato (`startDate`) | liberado |
| 8 | Após a renovação do contrato | contrato renovado (`idMemberMembershipRenewed`) | liberado |
| 9 | Aniversário do cliente ativo | `birthDate` e situação do aluno | liberado |
| 10 | Aniversário do cliente inativo | idem | liberado |
| 11 | Aniversário da oportunidade | dados da oportunidade | outra permissão (Oportunidade - Consulta); a confirmar |
| 12 | Após cadastro da oportunidade | cadastro da oportunidade | outra permissão (Oportunidade - Consulta) |
| 13 | Antes do vencimento do exame dermatológico | não aparece na API | não disponível |
| 14 | Após o vencimento do exame dermatológico | não aparece | não disponível |
| 15 | Antes do vencimento da avaliação nutricional | não aparece | não disponível |
| 16 | Após o vencimento da avaliação nutricional | não aparece | não disponível |
| 17 | Após o vencimento do exame médico | não aparece | não disponível |
| 18 | Antes do vencimento do exame médico | não aparece | não disponível |
| 19 | Após a realização da avaliação física | avaliações físicas do aluno | outra permissão (Avaliação Física - Consulta); a confirmar, porque a tela não listou endpoint nessa permissão |
| 21 | Após cobrança recusada do débito recorrente | conta a receber atrasada (situação 4) | liberado, **ligado na versão 1** (aproximação: "atrasado", sem o motivo da recusa) |
| 22 | Após rematrícula | contratos do aluno | liberado |
| 23 | Antes agendamento | agenda de atividades | outra permissão (Atividade - Consulta); a confirmar |
| 24 | Antes da data de cancelamento agendado | `cancelDate` do contrato | outra permissão (Contratos de Clientes - Consulta) |
| 25 | Após o vencimento de um saldo devedor | contas a receber atrasadas; os dias de atraso saem do vencimento, então dá para fazer "N dias após" como no EVO | liberado (mesma leitura do 21). O link de cada cobrança depende do `debtors` (seção 10) |
| 26 | Após o cancelamento do contrato | situação do contrato | liberado |
| 28 | Antes do próximo nível | não aparece | não disponível |
| 29 | Após mudança de nível | não aparece | não disponível |
| 30 | Antes do cancelamento por não pagamento do boleto na venda online | contas a receber de boleto | parcial: dá para ver o boleto em aberto, não a data em que o EVO vai cancelar |
| 31 | Após cancelamento por não pagamento do boleto na venda online | conta a receber cancelada (situação 3) de boleto | liberado; a confirmar |
| 32 | Antes do vencimento do boleto | contas a receber por tipo de pagamento e vencimento | liberado |
| 33 | Após vencimento do boleto | idem | liberado |
| 34 | Antes do vencimento do boleto | idem (o EVO tem dois tipos de boleto; o ensaio mostra a diferença) | liberado |
| 35 | Após vencimento do boleto | idem | liberado |
| 36 | Após cadastro na página de campanha | oportunidades | outra permissão (Oportunidade - Consulta); a confirmar |
| 37 | Após contrato não renovado por limite de idade | não aparece | não disponível |
| 38 | Após aulas finalizadas | sessões de atividade do aluno | outra permissão (Atividade - Consulta); a confirmar |
| 39 | Antes do vencimento do Par-Q | não aparece | não disponível |
| 40 | Após visita da oportunidade | oportunidades | outra permissão; a confirmar |
| 41 | Antes do vencimento de crédito ilimitado de personal | não aparece | não disponível |
| 42 | Antes do vencimento de cartão do aluno ativo | cartões do aluno (existe na documentação, mas não está em nenhuma permissão desta conta) | não liberado |
| 43 | Após aula experimental realizada | atividades | outra permissão (Atividade - Consulta); a confirmar |

Resumo: dos 41 gatilhos que apareceram, **16 já têm dado nas permissões da E3** e 1 tem dado parcial (o 30). **12 precisam de mais uma permissão de consulta**. **12 não têm dado na API desta conta**: exames, níveis, PAR-Q, crédito de personal, limite de idade e cartão.
