# Onboarding Inteligente: perguntas do modelo "academia" (para revisão do dono)

**Status: proposta para revisão, 24/10/2026. Nada implementado.** Desenho geral: `docs/DESENHO_ONBOARDING_INTELIGENTE.md`. Eu não conheço a operação de uma academia por dentro: **esta lista é um ponto de partida para o dono cortar, mudar e acrescentar.**

## Como revisar
Para cada pergunta, responda no chat com o número e uma letra: **M** manter · **C** cortar · **A** alterar (diga como) · e liste o que **falta**. Pode responder só as que mudam; o resto eu considero mantido.

## Regras que valem para todas as perguntas
- **Só o Cérebro** (F1). **Preços não entram nas respostas**: eles vêm do catálogo (F2). O Cérebro guarda *o que inclui* cada plano, não *quanto custa*; a regra já existe na entrevista de hoje.
- **A Agenda é desligada neste piloto**, então não há perguntas de agendamento por horário. "Aula experimental" e "grade de aulas" entram como **informação** (quem atende e onde consultar), não como agenda do sistema.
- **Sem dados pessoais de alunos.** Cada pergunta tem uma dica na tela; o que ficar em branco continua em branco ("falta informar").
- Camadas do Cérebro: `identity` (quem somos), `voice` (jeito de falar), `operations` (como funciona), `policy` (regras), `limit` (o que a IA não faz), `faq` (perguntas frequentes). **Peso** 1 a 3: quanto maior, mais cedo a pergunta aparece.
- "Existe" = a pergunta já está no questionário atual do Cérebro (mesma chave); "Novo" = só para este modelo (chave nova, a criar na F1).

## 1. A academia
| # | Chave | Camada | Peso | Pergunta | Dica na tela | Origem |
|---|---|---|---|---|---|---|
| 1 | sobre | identity | 2 | O que a academia oferece? | Modalidades principais, desde quando existe, quantas unidades. | Existe |
| 2 | diferenciais | identity | 1 | Por que escolher vocês? | Estrutura, equipamentos, equipe, método, ambiente, prêmios. | Existe |
| 3 | publico | identity | 1 | Quem são os alunos? | Faixa etária, objetivo mais comum, de onde chegam (Instagram, indicação, empresa). | Existe |
| 4 | endereco | operations | 1 | Onde fica e como chegar? | Endereço, pontos de referência, estacionamento, transporte, acessibilidade. | Existe |
| 5 | contatos | operations | 1 | Contatos e redes | Telefone, WhatsApp, site, Instagram. | Existe |
| 6 | estrutura | operations | 1 | Estrutura e áreas | Musculação, salas, piscina, vestiários, armários, bicicletário, área infantil. | Novo |

## 2. Planos e matrícula
| # | Chave | Camada | Peso | Pergunta | Dica na tela | Origem |
|---|---|---|---|---|---|---|
| 7 | planos | operations | 2 | Quais planos existem e o que cada um inclui? | Nome de cada plano e o que dá direito (modalidades, unidades, horários). **Não escreva preços.** | Novo |
| 8 | matricula | operations | 2 | Como é a matrícula? | Documentos, taxa de adesão (se houver), idade mínima, avaliação física, presencial ou online. | Novo |
| 9 | experimental | operations | 2 | Existe aula ou dia experimental? | Quem pode, por quanto tempo, como pedir, o que levar. | Novo |
| 10 | fidelidade | policy | 1 | Fidelidade e renovação | Prazo mínimo, o que acontece ao fim do prazo, renovação automática. | Novo |
| 11 | pagamento | operations | 2 | Formas de pagamento | Pix, cartão, recorrente, boleto, dia de vencimento, parcelamento. | Existe |
| 12 | convenios | operations | 1 | Convênios e plataformas de benefício | Quais aceita e para quais planos (ou "não aceitamos"). | Existe |
| 13 | promocoes | operations | 1 | Promoções em vigor | O que vale agora e até quando; em branco se não houver. | Existe |

## 3. Modalidades, aulas e equipe
| # | Chave | Camada | Peso | Pergunta | Dica na tela | Origem |
|---|---|---|---|---|---|---|
| 14 | modalidades | operations | 2 | Quais modalidades e aulas existem? | Para cada uma: o que é, nível, público (crianças, idosos, gestantes). | Novo |
| 15 | grade | operations | 1 | Onde o aluno vê a grade de aulas? | Onde consultar (app, recepção, mural) e com que frequência muda. **Não cole a grade inteira.** | Novo |
| 16 | reserva_aula | policy | 1 | Regras de aula coletiva | Lotação, reserva de vaga, lista de espera, tolerância de atraso. | Novo |
| 17 | instrutores | identity | 1 | Quem são os instrutores? | Funções e especialidades, como a academia apresenta a equipe. | Novo |
| 18 | quem_atende | operations | 2 | Quem atende cada assunto? | Recepção, comercial, financeiro, gerência: quem é, em que horário, como acionar. Serve para a IA saber para onde passar. | Novo |

## 4. Horários
| # | Chave | Camada | Peso | Pergunta | Dica na tela | Origem |
|---|---|---|---|---|---|---|
| 19 | horarios | operations | 2 | Horário de funcionamento | Dias e horários, feriados; se o da recepção é diferente do da sala. | Existe |
| 20 | picos | operations | 1 | Horários mais cheios e mais tranquilos | Para a IA sugerir quando é melhor ir. | Novo |

## 5. Regras da casa
| # | Chave | Camada | Peso | Pergunta | Dica na tela | Origem |
|---|---|---|---|---|---|---|
| 21 | cancelamento | policy | 2 | Cancelamento do plano | Como pedir, prazo de aviso, multa (se houver), o que acontece com o pagamento. | Existe |
| 22 | trancamento | policy | 2 | Trancamento e pausa | Quando pode, por quanto tempo, documentos (ex.: viagem, saúde). | Novo |
| 23 | convidado | policy | 1 | Aluno trazer convidado | Pode? Quantas vezes? Como funciona. | Novo |
| 24 | menores | policy | 2 | Menores de idade | Idade mínima, autorização do responsável, acompanhante. | Novo |
| 25 | saude | policy | 1 | Atestado e avaliação de saúde | O que a academia exige e quando. **Sem orientar ninguém sobre saúde.** | Novo |
| 26 | uso_espacos | policy | 1 | Uso dos espaços | Vestiário, armário, toalha, objetos perdidos, o que é proibido. | Novo |
| 27 | garantia | policy | 1 | Reembolso ou devolução | Se houver: prazos e condições. Em branco se não houver. | Existe |

## 6. Jeito de falar
*(Decisão do dono, 24/10/2026: **a IA é sempre a Naya**; não há pergunta sobre o nome. A configuração do nome da assistente continua existindo no sistema, mas o Onboarding não a oferece.)*

| # | Chave | Camada | Peso | Pergunta | Dica na tela | Origem |
|---|---|---|---|---|---|---|
| 28 | tom | voice | 3 | Como a Naya deve soar? | Como falaria uma pessoa da recepção: tom (descontraído ou mais formal), uso de emoji, você ou senhor(a), expressões da casa, frases curtas como no WhatsApp. Dê 2 ou 3 exemplos de frases suas. | Existe (reforçada) |
| 29 | evitar | voice | 1 | Palavras e promessas proibidas | O que nunca escrever (ex.: \"resultado garantido\", gírias, falar de concorrentes). | Existe |

### Regra fixa da persona (decisão do dono, 24/10/2026; não é pergunta, vale para toda empresa)
A IA é **sempre a Naya**. O objetivo é a **melhor experiência possível, com a naturalidade de uma conversa com uma pessoa, sem enganar o cliente**:
- **Natural:** frases curtas, vocabulário da casa, sem tom de robô e sem avisos repetidos ("sou um robô") em cada mensagem.
- **Apresentação leve, só no primeiro contato:** por exemplo "Oi, aqui é a Naya, assistente da <empresa>".
- **Honesta quando perguntam:** se o cliente perguntar de verdade se fala com uma pessoa, a Naya diz que é a assistente virtual da empresa, com simpatia, e oferece chamar alguém da equipe. **Nenhuma resposta do questionário pode instruir a Naya a negar que é IA** (a regra é aplicada na geração da proposta: esse tipo de instrução é descartado e anotado).
- **Passar para uma pessoa** em reclamação, cobrança e assunto delicado (já existe).

## 7. Perguntas que mais chegam
| # | Chave | Camada | Peso | Pergunta | Dica na tela | Origem |
|---|---|---|---|---|---|---|
| 30 | faq | faq | 2 | As 10 perguntas que mais chegam e como responder | Pergunta e resposta, uma por uma. Vira as perguntas frequentes (FAQ) do Cérebro. | Novo (formato) |

## 8. Limites da IA
| # | Chave | Camada | Peso | Pergunta | Dica na tela | Origem |
|---|---|---|---|---|---|---|
| 31 | nunca | limit | 3 | O que a IA nunca deve fazer ou dizer | Ex.: prometer resultado, passar preço fora da tabela, dar desconto. | Existe |
| 32 | transferir | limit | 3 | Quando passar para uma pessoa | Reclamação, pedido de desconto, cancelamento, assunto delicado, pedido do aluno. | Existe |
| 33 | cobranca | limit | 3 | Cobrança e inadimplência | O que a IA pode dizer e quando passa a pessoa. **Nunca cobrar ou ameaçar.** | Novo |
| 34 | saude_treino | limit | 3 | Dúvidas de saúde, lesão, dieta e treino personalizado | O que a IA não responde e para quem encaminhar (instrutor, profissional de saúde). | Novo |
| 35 | urgencias | limit | 1 | Urgências | Mal-estar ou acidente na academia: o que orientar e quem avisar. | Existe |

## Perguntas que deixei de fora de propósito
- **Preços e descontos:** vêm do catálogo na F2, nunca de texto livre.
- **Resultados e promessas** ("emagreça em X dias"): ficam como limite, não como conteúdo.
- **Dados de alunos** (nome, saúde, pagamento): não são coletados aqui.
- **Agendamento de aulas e horários no sistema:** a Agenda é desligada neste piloto.
- **Canais, integrações e chaves:** têm tela própria e segredo próprio.

## O que eu preciso de você
1. Marque **M / C / A** nas perguntas (ou diga só as exceções).
2. O que **falta** de importante na sua experiência com academias (por exemplo, personal, avaliação física, aulas para crianças, app da academia, catraca, check-in, controle de acesso).
3. Quais perguntas **você acha que o dono da academia não vai saber responder** (assim eu deixo opcionais).
4. Se o **linguajar** das dicas combina com como vocês falam com o dono de uma academia.
