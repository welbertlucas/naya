# Desenho do conector EVO (W12): avisos de cobrança vindos do sistema da academia

**Status: decisões E1 a E10 aprovadas pelo dono em 27/10/2026, todas conforme a recomendação. Próximo passo: o ensaio E-a. Só documento: nenhum código, nenhuma migration, nada em produção.** Continua o `docs/DESENHO_DISPARO_COBRANCA.md`, PR #221. A parte 2a já monta a lista de cobrança a partir de avisos `cobranca.falhou` e `cobranca.paga` assinados no formato da Naya. O EVO não manda nesse formato, e por isso este conector existe. As decisões estão na seção 9.

## 1. Em palavras simples
- Quando uma cobrança falha no EVO, o próprio EVO avisa a Naya pelo **Webhook PRO**. O aviso traz quem é a pessoa, o telefone, o plano e o link de pagamento.
- A Naya **não acredita no aviso sozinho**: antes de pôr a pessoa na lista, ela **confere na API do EVO** se a dívida existe e está aberta, e pega dali o valor e o vencimento.
- Uma vez por dia (de madrugada), a Naya confere de novo, na API, quem da lista já pagou. Quem pagou sai da lista.
- O resto não muda: a lista continua sendo revisada e aprovada pelo dono, com o texto fixo e as regras C1 a C10.

## 2. O que o EVO oferece (conferido na documentação em 27/10/2026)
Fontes: [Integração EVO API](https://evohelp.w12app.com.br/pt-BR/articles/11830973-integracao-evo-api), [Webhooks no CRM](https://evohelp.w12app.com.br/pt-BR/articles/15023884-configurar-e-enviar-webhooks-no-crm), [Planos](https://evohelp.w12app.com.br/pt-BR/articles/13620371-planos-api-evo) e a referência técnica em [api.abcevo.com](https://api.abcevo.com/). São três peças diferentes:

| Peça | O que faz | Plano | Serve para |
|---|---|---|---|
| **Webhook PRO (CRM 2.0)** | O EVO faz um POST em JSON quando uma regra da Automação dispara. Entre os eventos estão a cobrança recorrente recusada, o débito em conta recusado, o boleto de venda online não pago e o vencimento de saldo devedor. O corpo traz `eventType`, `organization`, `person` (nome, **telefone**, e-mail, `idMember`), `membership` (nome do plano) e `links.checkout`. | API Pro | **gatilho**: saber na hora que uma cobrança falhou |
| **API REST** (`/api/v1/receivables/debtors`) | Lista os débitos com o **valor**, o **vencimento**, os dias de atraso, a **situação** (aberta, recuperada ou cancelada), o link de pagamento (`checkoutLinkFullDebt`), o número de tentativas e o último motivo de recusa. Filtra por membro e por situação. | Plus e Pro | **conferência**: confirmar a dívida e saber quem pagou |
| **Webhook da API** (`/api/v1/webhook`, evento `ClearedDebt`) | Avisa quando um saldo vencido é quitado. Manda só ids e um endereço para consultar. | a confirmar | **aviso de pagamento** imediato (opcional) |

Limites que importam:
- **API Plus** (já incluída no EVO Black): **1.000 requisições por mês e 100 por dia**, divididas com as integrações que a academia já usa (há 3 tokens ativos hoje).
- **API Pro**: mínimo de **R$ 39,90 por mês**, sem limite diário, e as primeiras 1.000 requisições do mês não entram na cobrança por consumo. O envio do webhook também conta como requisição. Dá para configurar um **teto de gasto**: com 90% vem um aviso, e com 100% as chaves param.
- **Para todos**: 5 requisições por segundo por IP e 10.000 por hora por chave. O código 423 bloqueia a chave por "consumo excessivo", e aí é preciso **parar** e falar com o suporte.
- A autenticação é **Basic**: o usuário é o DNS da academia e a senha é o token. O token vale por 2 anos e cada um tem as suas permissões por endpoint.
- **O webhook do EVO não é assinado.** Dá para acrescentar **cabeçalhos fixos** (por exemplo, um segredo), mas o EVO não assina o corpo. O formato também não é o da Naya, e por isso o recebimento atual recusaria esses avisos com 401.

## 3. Proposta: o webhook avisa, a API confirma
```
EVO (Automação: "Cobrança recorrente recusada" → ação Webhook "Naya")
  └─ POST https://app.naya.ia.br/api/integracoes/evo/<id>   cabeçalho x-naya-evo-key: <segredo>
       1. confere o segredo e o limite por minuto (como a fatia 1)
       2. lê só os campos conhecidos (seção 4); guarda o aviso como recebido, sem agir
       3. consulta a API: GET /receivables/debtors?membersIds=<idMember>&debtStatus=1
          ├─ há dívida aberta → vira o aviso cobranca.falhou da Naya (valor, vencimento e link vêm da API)
          └─ não há → registra "não confirmado pela API" e não entra na lista
       4. daí em diante é a parte 2a: cobranca_aplicar_aviso → lista → dono revisa
Toda madrugada (das 0h às 5h, faixa de requisição mais barata e isenta dos limites por hora):
  GET /receivables/debtors?membersIds=<quem está na lista>&debtStatus=2,3
  └─ recuperada ou cancelada → vira cobranca.paga (o contato sai da lista)
```
- **Por que confirmar:** o webhook não é assinado. Com a confirmação, um aviso falso, mesmo com o segredo vazado, **não põe ninguém na lista** se o EVO não tiver a dívida aberta. Valor, vencimento e link vêm sempre da API, nunca do corpo do webhook.
- **Por que conferir de madrugada:** a C4 exige saber quem pagou. O Webhook PRO não tem evento de pagamento. Uma consulta por dia, de até 50 membros por página, custa poucas requisições.
- **Sem a API Pro (alternativa B):** só a conferência diária pela API Plus. A Naya busca as dívidas abertas e procura o telefone de cada membro novo. Isso custa 1 requisição por pessoa, com teto de 100 por dia, dividido com o que já existe. Serve só para academia pequena e chega com até um dia de atraso. **Não recomendo como caminho principal.**

## 4. Do EVO para a Naya
| Na Naya | Vem de | Observação |
|---|---|---|
| `id` do aviso | `eventType` + `idMember` + `receivableId` da API | o mesmo débito avisado duas vezes não duplica |
| contato | `person.phone` (normalizado para 55 + DDD + número) | conferido contra o contato da Naya, como hoje (seção 5) |
| `{nome}` | `person.firstName` ou `person.nickName` | decisão E5 |
| `{plano}` | `membership.nameMembership` | |
| `{valor}` | `debtAmount` da API | nunca do webhook |
| `{vencimento}` | `dueDate` da API | |
| `{link}` | `checkoutLinkFullDebt` da API | continua passando pela lista de domínios. O domínio real dos links do EVO só se confirma no ensaio |
| `empresa` | nome da empresa na Naya | como hoje |

Tudo o mais que vem do EVO **é descartado**: `communication.message` (o texto é o da empresa na Naya, C3), e-mail, gênero, status, PAR-Q e os outros links. Fica só o que a lista precisa.

## 5. Segurança e dados
- **Token da API do EVO:** fica cifrado na tabela `secrets`, como a chave de assinatura das integrações. Ele nunca volta para a tela, para log ou para erro. O dono cola o token numa tela da Naya, e o token **não passa pelo chat**. As permissões pedidas são **mínimas** e só de leitura: `GET receivables/debtors`. Nenhuma permissão de escrita (E3).
- **Segredo do webhook:** gerado pela Naya e conferido em tempo constante. Pode ser trocado na tela. O endereço tem o id da integração, então quem não conhece o endereço e o segredo não chega à confirmação.
- **Conferência da organização:** o `organization.idW12` e o `idBranch` do aviso precisam ser os cadastrados na integração. Aviso de outra academia é recusado.
- **Consumo da API:** no máximo 1 consulta por aviso confirmado, com fila e espaçamento (menos de 5 por segundo). Ao receber 429, a Naya espera. Ao receber 423, **desliga o conector e avisa o dono**, sem insistir. Um contador mensal aparece na tela, com teto configurável abaixo do teto de gasto do EVO.
- **Contatos:** a maioria dos alunos da academia ainda **não é contato** da Naya. Se eles não forem criados, quase todo aviso vira "contato desconhecido" (decisão E6).
- **LGPD:** a academia é a controladora e a Naya opera em nome dela. A cobrança de um contrato vigente se apoia na execução do contrato. O opt-out (`opted_out_at`) continua valendo sempre.

## 6. Quanto custa (estimativa para uma academia com 200 cobranças recusadas por mês)
| Item | Requisições por mês |
|---|---|
| Envios do webhook (contam no Pro) | cerca de 200 |
| Confirmação de cada aviso | cerca de 200 |
| Conferência de madrugada (30 dias, 4 páginas de 50) | cerca de 120 |
| **Total** | **cerca de 520**: cabe nas 1.000 do mês, então a conta fica no mínimo de **R$ 39,90** |

O valor é cobrado pela W12 da academia, não pela Naya. Decidir quem paga é a decisão E1.

## 7. O que não muda
A parte 2a continua igual: a lista, quem fica de fora e por quê, o dono tira e devolve contatos, o texto é fixo. As decisões C1 a C10 do envio (parte 2b) também. O conector só **produz** os avisos `cobranca.falhou` e `cobranca.paga`, os mesmos que um sistema qualquer poderia mandar.

## 8. Entrega em partes (cada uma com PR em rascunho, testes, plano de aplicação e rollback)
- **E-a. Ensaio, sem código:** com um token de leitura da academia, chamar `debtors` uma vez à mão, pelo terminal do dono. O objetivo é confirmar os campos reais, o domínio do link e o formato do telefone. Cadastrar no EVO um webhook apontando para um endereço de teste e disparar o "envio individual" do Relacionamento, para ver o corpo verdadeiro. **Nada disso envia mensagem.**
- **E-b. Conector:** tela de cadastro (token, DNS, filial, segredo), recebimento do webhook, confirmação pela API, aviso no formato da Naya, conferência de madrugada, contador de requisições e trava no 423. A migration acrescenta o tipo de integração e o estado da conferência.
- **E-c. Teste real** na academia, com a parte 2b ainda **desligada**: os avisos entram na lista e o dono confere se os nomes, valores e links batem com o EVO.

## 9. Decisões do dono (aprovadas em 27/10/2026, todas conforme a recomendação)
| # | Decisão | Aprovado |
|---|---|---|
| E1 | Contratar a **API Pro** (mínimo de R$ 39,90 por mês, cobrado pela W12) e quem paga | **Sim, a academia contrata**, com teto de gasto de **R$ 60**. Sem o Pro não há webhook, e a alternativa B é lenta e disputa o limite de 100 por dia. |
| E2 | Quais eventos do EVO viram `cobranca.falhou` | **Cobrança recorrente recusada**, **débito em conta recusado** e **boleto de venda online não pago**. O vencimento de boleto (antes de vencer) e o link de cobrança manual ficam fora da versão 1. |
| E3 | Permissões do token da API | **Só leitura**, e só `receivables/debtors` (mais o perfil do membro, se o ensaio mostrar que é preciso). Um token **novo e exclusivo da Naya**, sem reaproveitar os 3 que existem. |
| E4 | Pôr na lista sem confirmar na API (quando a API estiver fora do ar) | **Não.** Sem confirmação, o aviso fica "aguardando conferência" e a Naya tenta de novo depois (até 3 vezes em 24 h). Nunca entra só pelo webhook. |
| E5 | Qual nome usar em `{nome}` | O **apelido**, se houver, senão o **primeiro nome**. |
| E6 | Criar o contato na Naya quando o aluno ainda não é contato | **Sim**, com nome e telefone, origem `importado` e a marca "EVO". Se a pessoa pedir para sair, isso vale para sempre. Sem isso o conector quase não serve. |
| E7 | Mais de uma dívida aberta da mesma pessoa | **Uma mensagem só**, com a dívida mais recente e o link dela. A lista mostra "N débitos em aberto" para o dono decidir. |
| E8 | Quando conferir quem pagou | **Todo dia às 4h** (fora do horário de envio, dentro da faixa isenta de limite por hora). Antes de cada envio da 2b, a Naya **confere de novo** só quem vai receber. |
| E9 | Usar também o `ClearedDebt` (aviso imediato de pagamento) | **Depois do ensaio**, se o plano da academia permitir. A conferência diária já cobre a C4. |
| E10 | Comportamento no 423 ou com o teto de gasto atingido | **Desligar o conector e avisar o dono** na Central de avisos e por e-mail. Religar só pelo botão do dono. |

## 10. Riscos e o que só o ensaio confirma
- **Campos reais:** a documentação mostra um modelo do corpo e diz que os campos variam por evento. Os nomes exatos e o formato do telefone (com ou sem +55) só se confirmam com um aviso de verdade (E-a).
- **Domínio do link:** o link de exemplo era `evo-totem.w12app.com.br`, mas o `checkoutLinkFullDebt` pode vir de outro domínio. Ele precisa estar cadastrado, senão a pessoa fica "fora: link fora dos domínios".
- **Webhook do PRO em lote:** a Segmentação do EVO dispara em massa (`crm.segmentation.batch`). A versão 1 **ignora** esses avisos, para não virar um caminho de disparo em massa fora da aprovação.
- **Mudanças na W12:** os planos, os preços e os limites mudaram há poucas semanas (o artigo foi atualizado há mais de 3 semanas). É bom conferir de novo antes de contratar.
- **Multiunidade:** cada filial tem o seu webhook e a sua confirmação. A versão 1 trata **uma filial por integração**.
