# Desenho do conector EVO (W12): avisos de cobrança vindos do sistema da academia

**Status: revisado em 27/10/2026, depois da decisão do dono de não usar o Webhook PRO (a academia teria de pagar a API Pro). Agora o conector usa só a API Plus, que já vem no EVO Black. As decisões E1 a E10 foram refeitas para esse caminho e **aprovadas pelo dono em 27/10/2026, todas conforme a recomendação** (seção 9). Próximo passo: o ensaio E-a. Só documento: nenhum código, nenhuma migration, nada em produção.** Continua o `docs/DESENHO_DISPARO_COBRANCA.md`, PR #221. A parte 2a já monta a lista de cobrança a partir dos avisos `cobranca.falhou` e `cobranca.paga`. Este conector produz esses avisos lendo o EVO.

## 1. Em palavras simples
- Uma vez por dia, de manhã, a Naya **consulta o EVO** e pega as dívidas em aberto que apareceram desde a última consulta, cada uma com valor, vencimento e link de pagamento.
- Na mesma rodada, a Naya busca o telefone dessas pessoas (**uma chamada para todas**) e vê quem **pagou** desde ontem. Quem pagou sai da lista.
- Quem entra vai para a lista da parte 2a, como hoje. O dono revisa e aprova, com o texto fixo e as regras C1 a C10.
- **Custo zero para a academia:** a API Plus já está incluída no EVO Black. A diferença para o Webhook PRO é que a Naya fica sabendo **no dia seguinte**, não na hora. Para cobrança isso basta, porque o envio já depende da aprovação do dono.

## 2. O que o EVO oferece (conferido na documentação em 27/10/2026)
Fontes: [Integração EVO API](https://evohelp.w12app.com.br/pt-BR/articles/11830973-integracao-evo-api), [Planos](https://evohelp.w12app.com.br/pt-BR/articles/13620371-planos-api-evo) e a referência técnica em [api.abcevo.com](https://api.abcevo.com/) ([débitos](https://api.abcevo.com/gets-a-list-of-debts-and-current-status-similar-to-the-collections-default-report-32242767e0.md), [membros](https://api.abcevo.com/get-members-32242676e0.md), [limites](https://api.abcevo.com/limites-de-requisi%C3%A7%C3%B5es-1797981m0.md)).

| Chamada | O que devolve | Uso aqui |
|---|---|---|
| `GET /api/v1/receivables/debtors` | Débitos com membro (`memberId`, nome), **valor** (`debtAmount`), **vencimento** (`dueDate`), dias de atraso, **situação** (`debtStatus`: 1 aberta, 2 recuperada, 3 cancelada), **link** (`checkoutLinkFullDebt`), data de pagamento, tentativas de cobrança e último motivo de recusa. Filtra por datas (vencimento, registro e pagamento), membros e situação. Até 50 por página. | achar dívidas novas e saber quem pagou |
| `GET /api/v2/members?idsMembers=1,2,3` | Os membros pedidos, com a lista de **contatos** (telefone e e-mail). Até 50 por página. | telefone de **todos** os novos numa chamada só |

Limites que importam:
- **API Plus:** **1.000 requisições por mês e 100 por dia**, divididas com as integrações que a academia já usa (há 3 tokens ativos hoje, e o consumo deles aparece na aba Consumo do EVO). Quando o limite acaba, a API para até o período virar.
- **Para todos:** 5 requisições por segundo e 40 por minuto por IP, e 10.000 por hora por chave. O código 423 bloqueia a chave por "consumo excessivo", e aí é preciso **parar** e falar com o suporte.
- A autenticação é **Basic**: o usuário é o DNS da academia e a senha é o token. O token vale por 2 anos e cada um tem as suas permissões por endpoint.
- **Fora daqui:** o Webhook PRO (exige API Pro paga). O webhook da API (`/api/v1/webhook`) não tem evento de cobrança recusada. O único evento financeiro útil dele é o `ClearedDebt`, de pagamento, e não sabemos se o plano Plus permite usá-lo (decisão E9).

## 3. Proposta: uma rodada por dia, só leitura
```
Todo dia às 7h (horário da empresa), no worker que já roda a cada 5 min:
  1. GET /receivables/debtors?debtStatus=1&registrationDateStart=<última rodada>   (páginas de 50)
     └─ só débitos com vencimento a partir da data em que o conector foi ligado (E4)
  2. novos = débitos que a Naya ainda não viu (chave: receivableId)
     GET /members?idsMembers=<memberIds dos novos>                                  (1 chamada por 50 pessoas)
     └─ telefone celular → contato da Naya (cria se não existir, E6)
     └─ cada débito novo vira um aviso cobranca.falhou da Naya → cobranca_aplicar_aviso → lista
  3. GET /receivables/debtors?debtStatus=2,3&paymentDateStart=<ontem>              (quem pagou ou foi cancelado)
     └─ se está na lista em aberto → aviso cobranca.paga (sai da lista)
Antes de cada envio da parte 2b:
  GET /receivables/debtors?debtStatus=1&membersIds=<quem vai receber>              (confere de novo, E8)
```
- **Nada no EVO é alterado:** o token pede só permissão de leitura.
- **Sem repetir:** cada `receivableId` vira um aviso uma vez só, com o id `evo:<receivableId>`. Rodar de novo não duplica (o recebimento atual já ignora o mesmo id).
- **Se a rodada falhar** (EVO fora do ar ou 429): tenta de novo na próxima volta do worker, até 3 vezes no dia. A data da última rodada só avança quando tudo deu certo, então nada se perde.

## 4. Do EVO para a Naya
| Na Naya | Vem de | Observação |
|---|---|---|
| `id` do aviso | `evo:` + `receivableId` | não duplica |
| contato | telefone celular de `contacts` do membro, normalizado (55 + DDD + número) | sem celular: "contato sem telefone", e a pessoa fica fora |
| `{nome}` | apelido do membro, senão o primeiro nome | E5 |
| `{plano}` | contrato do membro (`idMemberMembership` do débito) | se o ensaio mostrar que não vem barato, fica sem `{plano}` e o texto não o usa |
| `{valor}` | `debtAmount` | |
| `{vencimento}` | `dueDate` | |
| `{link}` | `checkoutLinkFullDebt` | passa pela lista de domínios. O domínio real só se confirma no ensaio |
| `empresa` | nome da empresa na Naya | como hoje |

Do EVO a Naya guarda **só** isso. Documento, e-mail, endereço e os outros dados do membro são descartados assim que o telefone é lido.

## 5. Segurança e dados
- **Token da API do EVO:** fica cifrado na tabela `secrets`, como a chave de assinatura das integrações. Ele nunca volta para a tela, para log ou para erro. O dono cola o token numa tela da Naya, e o token **não passa pelo chat**. É um token **novo e exclusivo da Naya**, só leitura, com permissão apenas para `receivables/debtors` e `members` (E3).
- **Consumo:** a Naya conta as próprias requisições e tem **teto próprio** (E2). Ela respeita o limite por segundo e espera no 429. No 423, **desliga o conector e avisa o dono** (E10).
- **Contatos:** a maioria dos alunos ainda não é contato da Naya. O conector cria o contato com nome e telefone, origem `importado` e a marca "EVO" (E6). Quem pediu para sair continua de fora para sempre.
- **LGPD:** a academia é a controladora e a Naya opera em nome dela. A cobrança de um contrato vigente se apoia na execução do contrato. Só os campos da seção 4 são guardados.

## 6. Quanto consome (estimativa para uma academia com 200 cobranças recusadas por mês)
| Item | Por dia | Por mês |
|---|---|---|
| Débitos novos (1 a 2 páginas) | 1 a 2 | cerca de 45 |
| Telefones dos novos (1 chamada para até 50) | 1 | cerca de 30 |
| Quem pagou desde ontem | 1 | cerca de 30 |
| Conferência antes do envio (2b) | 0 a 1 | cerca de 25 |
| **Total** | **3 a 5** | **cerca de 130**, de 1.000 |

**Custo para a academia: R$ 0.** O risco é o limite ser **dividido**: se as outras 3 integrações já gastarem quase tudo, a rodada da Naya pode encontrar o limite esgotado. O ensaio confere o consumo atual na aba Consumo.

## 7. O que não muda
A parte 2a continua igual: a lista, quem fica de fora e por quê, o dono tira e devolve contatos, o texto é fixo. As decisões C1 a C10 do envio (parte 2b) também. O conector só **produz** os avisos `cobranca.falhou` e `cobranca.paga`, os mesmos que um sistema qualquer poderia mandar.

## 8. Entrega em partes (cada uma com PR em rascunho, testes, plano de aplicação e rollback)
- **E-a. Ensaio, sem código e sem mensagem:** o dono cria o token de leitura. Pelo terminal dele, com o token fora do chat, fazemos **3 chamadas**: débitos em aberto (só a primeira página), os membros de 2 ou 3 desses débitos e quem pagou ontem. O objetivo é confirmar os campos reais, o formato do telefone, o domínio do link e o consumo das outras integrações.
- **E-b. Conector:** tela de cadastro (DNS, token, filial e data de início), rodada diária no worker, criação de contatos, avisos no formato da Naya, contador e teto de requisições, e trava no 423. A migration acrescenta o tipo de integração e o estado da rodada (última data e requisições do dia e do mês).
- **E-c. Teste real** na academia, com a parte 2b ainda **desligada**: os avisos entram na lista e o dono confere se os nomes, valores e links batem com o relatório de Inadimplência do EVO.

## 9. Decisões do dono (refeitas para o caminho só pela API Plus e aprovadas em 27/10/2026, todas conforme a recomendação)
| # | Decisão | Aprovado |
|---|---|---|
| E1 | Plano do EVO | **API Plus**, já incluída. **Sem** API Pro e **sem** Webhook PRO (decisão do dono em 27/10/2026). |
| E2 | Teto de requisições da Naya | **10 por dia e 300 por mês**, menos de um terço do limite. Ao chegar no teto, a rodada para e avisa o dono. A estimativa é de 3 a 5 por dia. |
| E3 | Permissões do token | Um token **novo e exclusivo da Naya**, **só leitura**, só `receivables/debtors` e `members`. |
| E4 | De quando para frente os débitos entram | Só os débitos **com vencimento a partir do dia em que o conector for ligado**. Dívidas antigas nunca entram sozinhas, para não cobrar de uma vez todo o histórico. |
| E5 | Qual nome usar em `{nome}` | O **apelido**, se houver, senão o **primeiro nome**. |
| E6 | Criar o contato na Naya quando o aluno ainda não é contato | **Sim**, com nome e telefone, origem `importado` e a marca "EVO". Se a pessoa pedir para sair, isso vale para sempre. |
| E7 | Mais de uma dívida aberta da mesma pessoa | **Uma mensagem só**, com a dívida mais recente e o link dela. A lista mostra "N débitos em aberto". |
| E8 | Horário da rodada | **7h**, depois do processamento noturno das cobranças recorrentes (a confirmar no ensaio). Antes de cada envio da 2b, a Naya **confere de novo** quem vai receber. |
| E9 | Usar o `ClearedDebt` (aviso imediato de pagamento) | **Não na versão 1.** A conferência diária e a de antes do envio já cobrem a C4. Só reavaliar se o ensaio mostrar que o plano Plus permite e que vale a pena. |
| E10 | Comportamento no 423 ou com o limite esgotado | **Desligar o conector e avisar o dono** na Central de avisos e por e-mail. Religar só pelo botão do dono. |

## 10. Riscos e o que só o ensaio confirma
- **Limite dividido:** era o maior risco. Na tela do EVO da World Gym (unidade 7), em 27/10/2026, a aba Consumo mostrou **0 requisições em outubro de 2026** somadas nos 3 tokens existentes, e a conta está na **versão legada** da API (sem Pro). O ensaio confere de novo. Se elas gastarem demais, as saídas são reduzir a rodada ou rever o plano com a academia.
- **Campos reais:** os nomes exatos, o tipo de contato do celular e se `registrationDateStart` pega mesmo as recusas do dia só se confirmam com chamadas de verdade.
- **Domínio do link:** o `checkoutLinkFullDebt` precisa estar num domínio cadastrado, senão a pessoa fica "fora: link fora dos domínios".
- **Atraso de até um dia:** quem paga entre a rodada e o envio ainda pode estar na lista. A conferência antes do envio (E8) cobre esse caso.
- **Multiunidade:** a versão 1 trata **uma filial por integração**, com um token de filial.
