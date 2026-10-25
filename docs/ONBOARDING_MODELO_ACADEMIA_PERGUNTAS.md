# Onboarding Inteligente: matriz de perguntas do modelo "academia" (F1)

**Status: revisão consolidada, 24/10/2026. Documento de desenho; nada implementado.** Desenho funcional e técnico: `docs/DESENHO_ONBOARDING_INTELIGENTE.md`. Esta matriz substitui a lista anterior (36 perguntas) e valida cada pergunta contra o código.

## Resumo
- **41 perguntas** em 8 seções: **4 reutilizadas**, **13 adaptadas** e **24 novas**.
- **Obrigatoriedade:** 17 essenciais, 11 condicionais e 13 opcionais. Ninguém precisa responder tudo: o fluxo é guiado por lacunas (seção 7 do desenho).
- **Confirmação humana:** 23 perguntas pedem **confirmação reforçada** (confirmação explícita do responsável ou fonte oficial aprovada); as outras 18 passam pela revisão normal da proposta. **Toda** resposta passa por aprovação humana antes de entrar no Cérebro ativo.
- **Decisões D1 a D6 aplicadas (24/10/2026):** preços como texto só se confirmados pelo responsável, e o catálogo operacional prevalece (D1); **sem leitura automática** de documentos, sites ou redes: só links e referências (D2, D3); a fórmula de maturidade **não muda** (D4); aplicar exige `cerebro` e autorização rastreável (D5); aula experimental só como informação (D6).
- **Privacidade:** cada pergunta de texto livre traz a orientação de não incluir dados pessoais de terceiros; as perguntas de maior risco estão em "Perguntas com risco de dado pessoal", ao fim. **Nenhuma pergunta nova foi criada** por esta revisão.
- **A Naya é sempre a Naya** (decisão do dono): não há pergunta sobre o nome. Regra fixa de persona: natural, sem enganar (seção 9 do desenho).

## Legenda
- **Classe:** *Reutilizada* = pergunta e chave do questionário atual, sem mudança de sentido; *Adaptada* = mesma chave com texto e dica ajustados para academia, ou mecanismo existente com formato novo; *Nova* = não existe hoje.
- **Destino:** `chave` e camada do Cérebro (`brain_items`). Chave nova só passa a valer depois que o modelo de perguntas por segmento for implementado (seção 3 do desenho: a Naya hoje só consulta as chaves cadastradas no código).
- **Obrigatoriedade:** *Essencial* = sem ela a Naya não atende o básico; *Condicional* = só se aplica a certas academias (a pergunta de triagem vem antes); *Opcional* = melhora o atendimento, pode ficar em branco.
- **Confirmação:** *Padrão* = revisão da proposta; *Reforçada* = envolve dinheiro, regra, promessa, saúde ou segurança: precisa de confirmação explícita **do dono** (ou de quem receber dele o escopo "confirmar itens reforçados" no sistema); sem isso o item fica pendente e a Naya não o usa.
- **Regra geral:** campo sem resposta fica em branco ("falta informar"). A IA nunca preenche preço, desconto, política ou condição comercial que ninguém informou.


## 1. A academia

| ID | Pergunta | Equivalente no sistema atual | Mecanismo reaproveitado | Classe | Resposta esperada | Destino no Cérebro | Obrigatoriedade | Confirmação |
|---|---|---|---|---|---|---|---|---|
| A01 | Nome comercial e razão social | Parcial: nome da empresa no cadastro (`clients.name`); razão social não existe | Pré-preencher com o cadastro (passo "Dados da empresa") | Nova | Nome pelo qual é conhecida; razão social se for diferente | `nome_comercial` (identity) | Essencial | Padrão |
| A02 | Apresentação da academia (os serviços ficam em M01) | Sim: `sobre` | Questionário do Cérebro | Adaptada | Poucas frases: o que é, desde quando, para quem | `sobre` (identity) | Essencial | Padrão |
| A03 | Situação atual e data de inauguração | Não | — | Nova | "Em funcionamento" ou "em preparação" e a data; define se preços e horários são fatos ou previsões | `situacao` (identity) | Essencial | Padrão |
| A04 | Endereço e localização | Sim: `endereco`; o cadastro também guarda CEP e rua | Questionário + pré-preenchimento do cadastro | Adaptada | Endereço, referências, estacionamento, acessibilidade | `endereco` (operations) | Essencial | Padrão |
| A05 | Estrutura e diferenciais | Sim: `diferenciais` (a `estrutura` da proposta anterior foi unificada aqui) | Questionário do Cérebro | Adaptada | Áreas, equipamentos, método, ambiente, o que a destaca | `diferenciais` (identity) | Opcional | Padrão |
| A06 | Perfil de público | Sim: `publico` | Questionário do Cérebro | Reutilizada | Faixa etária, objetivos mais comuns, de onde chegam | `publico` (identity) | Opcional | Padrão |
| A07 | Contatos oficiais | Sim: `contatos` (hoje mistura contatos e redes) | Questionário do Cérebro | Adaptada | Telefone, WhatsApp, e-mail; as redes passam para A08 | `contatos` (operations) | Essencial | Padrão |
| A08 | Presença digital: links oficiais | Parcial: citada em texto livre em `contatos`; a importação de site existe mas está bloqueada e continua assim na F1 | Pergunta estruturada por tipo. **Só guarda os links como referência (D2 e D3): a F1 não lê nem importa o conteúdo** | Nova | Links por tipo: site, Instagram, Facebook, TikTok, YouTube, LinkedIn, Google Maps/Perfil da Empresa, WhatsApp comercial, matrícula/aula experimental, outros | `presenca_digital` (operations) | Opcional (recomendada) | Padrão |
| A09 | Outras unidades e particularidades desta unidade | Não | — | Nova | Se há outras unidades e o que muda nesta | `unidades` (identity) | Condicional (se houver) | Padrão |

## 2. Planos e matrícula

| ID | Pergunta | Equivalente no sistema atual | Mecanismo reaproveitado | Classe | Resposta esperada | Destino no Cérebro | Obrigatoriedade | Confirmação |
|---|---|---|---|---|---|---|---|---|
| P01 | Planos e preços (nome, valor, periodicidade e o que cada plano inclui) | Parcial: o catálogo (`offerings`, tipo plano) existe, mas a F1 não o cadastra | Texto no Cérebro; catálogo fica para a F2 | Nova | Por plano: nome, preço **só se o responsável informou ou confirmou**, periodicidade, itens inclusos. Preço do Cérebro nunca prevalece sobre o catálogo operacional (D1) | `planos` (operations) | Essencial | Reforçada |
| P02 | Taxas adicionais | Não | — | Nova | Matrícula, anuidade, avaliação, armário: o quê, quanto, quando incide | `taxas` (operations) | Condicional | Reforçada |
| P03 | Processo de matrícula | Não | — | Nova | Passo a passo, documentos, idade mínima, presencial ou online | `matricula` (operations) | Essencial | Reforçada |
| P04 | Aula experimental e visitas | Não | — | Nova | Se é **gratuita ou cobrada**, condições de participação, duração (se aplicável), **se exige agendamento**, regras e restrições. Só informação: não cria reserva nem agenda (D6) | `experimental` (operations) | Condicional | Reforçada |
| P05 | Fidelidade e renovação | Não (`cancelamento` cobre sair, não fidelidade) | — | Nova | Prazo mínimo, renovação automática, o que acontece ao fim do prazo | `fidelidade` (policy) | Condicional | Reforçada |
| P06 | Formas de pagamento | Sim: `pagamento` | Questionário do Cérebro | Adaptada | Pix, cartão, recorrente, boleto, vencimento, parcelamento | `pagamento` (operations) | Essencial | Reforçada |
| P07 | Convênios e condições comerciais | Sim: `convenios` | Questionário do Cérebro | Adaptada | Plataformas de benefício, empresas parceiras e para quais planos | `convenios` (operations) | Condicional | Reforçada |
| P08 | Promoções vigentes e regras | Sim: `promocoes` | Questionário do Cérebro | Reutilizada | O que vale, regras e validade; vazio se não houver | `promocoes` (operations) | Condicional | Reforçada |

## 3. Modalidades, aulas e equipe

| ID | Pergunta | Equivalente no sistema atual | Mecanismo reaproveitado | Classe | Resposta esperada | Destino no Cérebro | Obrigatoriedade | Confirmação |
|---|---|---|---|---|---|---|---|---|
| M01 | Modalidades e serviços oferecidos | Parcial: `sobre` (genérico) | — | Nova | Lista com descrição institucional curta, nível e público de cada uma | `modalidades` (operations) | Essencial | Padrão |
| M02 | Grade de aulas e regras de participação (a `grade` e a `reserva_aula` da proposta anterior foram unificadas) | Não | — | Nova | Onde consultar a grade ou o resumo dela; lotação, reserva, tolerância de atraso. Não cria agenda | `grade_aulas` (operations) | Condicional (se houver aulas coletivas) | Reforçada |
| M03 | Instrutores e equipe (institucional) | Parcial: `professionals` (catálogo, não alimentado na F1) | — | Nova | Funções, especialidades e como a academia apresenta a equipe | `equipe_institucional` (identity) | Opcional | Padrão |
| M04 | Quem atende cada assunto e como encaminhar | Parcial: `transferir` (quando); resumo diário (`notification_targets`) tem outro fim | — | Nova | Área, função do responsável, horário e canal de contato. Os critérios de transferência ficam em L02 | `quem_atende` (operations) | Essencial | Reforçada |

## 4. Horários

| ID | Pergunta | Equivalente no sistema atual | Mecanismo reaproveitado | Classe | Resposta esperada | Destino no Cérebro | Obrigatoriedade | Confirmação |
|---|---|---|---|---|---|---|---|---|
| H01 | Horário de funcionamento (por dia da semana e feriados) | Sim: `horarios` | Questionário do Cérebro | Adaptada | Por dia, feriados, e se o da recepção difere do da sala. Não é grade de aulas nem disponibilidade | `horarios` (operations) | Essencial | Reforçada |
| H02 | Horários de pico e mais tranquilos | Não | — | Nova | Quando costuma lotar e quando é mais tranquilo | `picos` (operations) | Opcional | Padrão |

## 5. Regras da casa

| ID | Pergunta | Equivalente no sistema atual | Mecanismo reaproveitado | Classe | Resposta esperada | Destino no Cérebro | Obrigatoriedade | Confirmação |
|---|---|---|---|---|---|---|---|---|
| R01 | Cancelamento do plano | Sim: `cancelamento` | Questionário do Cérebro | Adaptada | Como pedir, aviso, multa, o que acontece com o pagamento | `cancelamento` (policy) | Essencial | Reforçada |
| R02 | Trancamento | Não | — | Nova | Quando pode, por quanto tempo, documentos | `trancamento` (policy) | Condicional | Reforçada |
| R03 | Acesso de convidados | Não | — | Nova | Pode? Quantas vezes? Como funciona | `convidados` (policy) | Opcional | Padrão |
| R04 | Regras para menores | Não | — | Nova | Idade mínima, autorização do responsável, acompanhante | `menores` (policy) | Condicional | Reforçada |
| R05 | Atestados e procedimentos administrativos | Não | — | Nova | Política geral: o que a academia exige (atestado, avaliação) e quando. **Sem identificar pessoas e sem dados de saúde de alunos.** Sem orientar sobre saúde | `atestados` (policy) | Condicional | Reforçada |
| R06 | Utilização de equipamentos e espaços | Não | — | Nova | Vestiário, armário, toalha, equipamentos, objetos perdidos | `uso_espacos` (policy) | Opcional | Padrão |
| R07 | Regras de convivência | Não | — | Nova | Conduta, vestuário, celular e fotos, o que é proibido | `convivencia` (policy) | Opcional | Padrão |
| R08 | Restrições e exceções aplicáveis | Não | — | Nova | Casos especiais e quem pode autorizar | `excecoes` (policy) | Opcional | Reforçada |
| R09 | Reembolso ou devolução | Sim: `garantia` | Questionário do Cérebro | Adaptada | Prazos e condições; vazio se não houver | `garantia` (policy) | Condicional | Reforçada |

## 6. Jeito de falar

| ID | Pergunta | Equivalente no sistema atual | Mecanismo reaproveitado | Classe | Resposta esperada | Destino no Cérebro | Obrigatoriedade | Confirmação |
|---|---|---|---|---|---|---|---|---|
| V01 | Como a Naya deve soar (tom, formalidade, emoji, expressões preferidas) | Sim: `tom` (a lacuna de "expressões preferidas" se resolve na dica, sem pergunta nova) | Questionário do Cérebro | Adaptada | Descrição do jeito de falar da casa e 2 ou 3 frases de exemplo | `tom` (voice) | Essencial | Padrão |
| V02 | Expressões, promessas e abordagens a evitar | Sim: `evitar` | Questionário do Cérebro | Reutilizada | O que nunca escrever | `evitar` (voice) | Opcional (recomendada) | Padrão |

## 7. Perguntas frequentes

| ID | Pergunta | Equivalente no sistema atual | Mecanismo reaproveitado | Classe | Resposta esperada | Destino no Cérebro | Obrigatoriedade | Confirmação |
|---|---|---|---|---|---|---|---|---|
| F01 | Perguntas frequentes e respostas oficiais | Sim: perguntas e respostas do Cérebro (`saveFaq`) e "Ensine a Naya" (`brain_pending`) | Mecanismo de FAQ e de sugestão existentes | Adaptada | Pares pergunta e resposta, em qualquer quantidade (dez é só referência); a IA pode sugerir, com origem | `faq` (camada faq, sem chave) | Opcional | Reforçada |

## 8. Limites da IA

| ID | Pergunta | Equivalente no sistema atual | Mecanismo reaproveitado | Classe | Resposta esperada | Destino no Cérebro | Obrigatoriedade | Confirmação |
|---|---|---|---|---|---|---|---|---|
| L01 | O que a Naya não pode prometer nem decidir | Sim: `nunca` | Questionário do Cérebro | Adaptada | Promessas, descontos, confirmações de pagamento e decisões fora da alçada | `nunca` (limit) | Essencial | Reforçada |
| L02 | Quando passar para uma pessoa; reclamações e conflitos | Sim: `transferir` | Questionário + transferência para humano | Adaptada | Gatilhos de transferência; como tratar reclamação e conflito | `transferir` (limit) | Essencial | Reforçada |
| L03 | Quando pedir esclarecimentos antes de responder | Não (hoje é regra do prompt) | — | Nova | Casos em que a Naya deve perguntar em vez de responder | `esclarecer` (limit) | Opcional | Padrão |
| L04 | Dúvidas de cobrança | Não | — | Nova | O que a Naya pode dizer, o que nunca faz (inventar débito, confirmar pagamento sem fonte) e quando passa a uma pessoa | `cobranca` (limit) | Essencial | Reforçada |
| L05 | Dúvidas de saúde, lesão e treino | Não (o prompt só proíbe pedir ou comentar dados de saúde) | — | Nova | O que não responde (diagnóstico, tratamento, treino individual) e para quem encaminhar. **Descreva regras, não casos de pessoas** | `saude_treino` (limit) | Essencial | Reforçada |
| L06 | Urgências | Sim: `urgencias` | Questionário do Cérebro | Reutilizada | O que orientar e quem avisar em mal-estar ou acidente | `urgencias` (limit) | Opcional (recomendada) | Reforçada |

## Validação das 36 perguntas originais (levantamento do código)
**A contagem original está correta:** das 36 perguntas, **17** existem no questionário atual (`src/lib/brain.ts`) e **19** eram específicas de academia. O questionário atual tem **20** perguntas; três delas não entram neste modelo por não se aplicarem (`como_agendar`, porque a Agenda é desligada neste piloto, `atraso` e `preparo`, que falam de serviço agendado). A diferença para a matriz acima vem do roteiro de revisão do dono, não de erro de contagem.

| Origem | Qtde | Destino na matriz |
|---|---|---|
| Existentes mantidas (sobre, diferenciais, publico, endereco, contatos, horarios, pagamento, convenios, promocoes, cancelamento, garantia, tom, evitar, nunca, transferir, urgencias) | 16 | A02, A05, A06, A04, A07, H01, P06, P07, P08, R01, R09, V01, V02, L01, L02, L06 |
| Existente removida: `nome_ia` | 1 | Decisão do dono: a IA é sempre a Naya |
| Novas mantidas (planos, matricula, experimental, fidelidade, modalidades, grade, instrutores, quem_atende, picos, trancamento, convidado, menores, saude, uso_espacos, cobranca, saude_treino) | 16 | P01, P03, P04, P05, M01, M02, M03, M04, H02, R02, R03, R04, R05 (ex-`saude`), R06, L04, L05 |
| Nova reclassificada: `faq` | 1 | F01 (adapta o mecanismo de FAQ que já existe) |
| Novas unificadas: `estrutura` (em A05) e `reserva_aula` (em M02) | 2 | Sem pergunta própria |
| **Total** | **36** | |
| Novas vindas do roteiro de revisão: nome e razão social, situação e inauguração, presença digital, outras unidades (com o WhatsApp de cada uma), taxas, convivência, restrições e exceções, esclarecimentos | 8 | A01, A03, A08, A09, P02, R07, R08, L03 |

36 − 3 (unificadas ou removida) + 8 (novas) = **41 perguntas**.

**Pacote A (revisão do dono após a fumaça, 25/10/2026):** H03 (diferenças de horário entre unidades) saiu, e A09 passou a pedir o nome e o WhatsApp de cada outra unidade. A02 virou "Apresentação da academia" (os serviços ficam só em M01) e M02 passou a tratar só das regras das aulas coletivas, sem pedir a grade.

## Duplicações eliminadas
| Duplicação | Decisão |
|---|---|
| Cancelamento e trancamento apareciam nas seções 2 e 5 | Ficam **só na seção 5** (R01, R02). A seção 2 mantém apenas fidelidade e renovação (P05). |
| Encaminhamento para a equipe aparecia nas seções 3 e 8 | **M04** diz *quem* atende e *como* acionar; **L02** diz *quando* transferir. |
| Horário de aulas aparecia nas seções 3 e 4 | **M02** (grade e regras de participação); a seção 4 trata só de funcionamento e pico. |
| `estrutura` e `diferenciais`; `grade` e `reserva_aula` | Unificadas em A05 e M02. |
| "Contatos e redes" misturava contatos e links | A07 (contatos) e A08 (presença digital). |
| "Expressões preferidas" como pergunta nova | Cabe na dica de `tom` (V01); sem pergunta nova, pois não há lacuna comprovada. |
| `nome_ia` | Removida: a IA é sempre a Naya. |

## Perguntas com risco de dado pessoal (orientação visível antes do campo)
Texto padrão exibido antes de **todo campo aberto**: *"Informe apenas os dados necessários para descrever sua empresa e orientar o atendimento. Evite inserir CPF, documentos pessoais, dados de saúde, dados financeiros ou informações privadas de alunos, clientes e colaboradores. Se precisar descrever uma situação, prefira exemplos sem identificação de pessoas."*

| ID | Risco | Orientação específica |
|---|---|---|
| A01 | Razão social de empresário individual pode coincidir com o nome de uma pessoa | Pedir só o nome empresarial; não pedir CPF nem endereço residencial |
| A07 | Contato pessoal do responsável no lugar do contato da empresa | Só canais **profissionais** da empresa |
| M03 | Nomes e dados de instrutores (pessoas naturais) | Apenas informação institucional (função, especialidade, como a academia os apresenta); sem CPF, endereço, saúde ou vida privada; confirmar se a pessoa pode ser citada |
| M04 | Nome e contato dos responsáveis por cada atendimento | Função, horário e canal **profissional**; evitar telefone pessoal |
| R03, R04 | Casos de convidados ou menores | Descrever a **regra**, nunca casos nem dados de menores |
| R05, L05 | Dados de saúde, atestados, lesões (podem ser dados sensíveis) | Política geral, sem identificar pessoas e sem anexar atestados ou laudos |
| L04 | Situações de cobrança com nome de alunos | Regra geral de cobrança; sem lista nem exemplos identificados de inadimplentes |
| F01 | Perguntas e respostas copiadas de conversas reais | Reescrever sem nomes, telefones nem detalhes que identifiquem alguém; **não colar conversas reais** |
| L02, L06 | Relatos de reclamações e acidentes | Critérios de transferência e orientação geral, sem casos individuais |

