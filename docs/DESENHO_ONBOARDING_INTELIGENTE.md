# Onboarding Inteligente: desenho funcional e técnico da F1

**Status: revisão consolidada para o dono, 24/10/2026. Nada implementado, nenhuma migration escrita ou aplicada, nada em produção.** Substitui o desenho anterior (#199 e #200). A matriz de perguntas está em `docs/ONBOARDING_MODELO_ACADEMIA_PERGUNTAS.md`. Esta F1 **não bloqueia** o primeiro piloto, que segue com o questionário e a entrevista que já existem.

## 1. Objetivo e limites
Quando uma empresa é criada, a pessoa responsável (com ajuda da equipe Naya, se preciso) passa por uma **entrevista adaptativa**, guiada por lacunas e adaptada ao segmento (primeiro, academias). No fim, a IA prepara uma **proposta organizada para o Cérebro**, que um humano **revisa e aplica**. Menos configuração à mão, com a mesma regra de hoje: a IA organiza o que foi dito ou o que uma fonte mostra, **nunca inventa**, e nada entra sem aprovação.

**Fora da F1** (só em fases futuras, com proposta, revisão e aplicação explícita): cadastro de serviços, catálogo operacional, profissionais, horários ou agendas, configuração de máquinas, criação ou ativação de automações, disparo de mensagens ou campanhas, ativação automática de módulos.

## 2. Decisões já definidas
| Tema | Decisão |
|---|---|
| Segmento inicial | Academias |
| Escopo | **Exclusivamente o Cérebro** (`brain_items`) |
| Quem participa | O responsável da empresa e a equipe Naya, quando necessário (rastreando quem preencheu) |
| IA | A **IA configurada pela própria empresa**, dentro do teto de gasto que já existe. Sem IA ou sem orçamento: a empresa continua manualmente e retoma a geração depois |
| Revisão | **Aprovação humana obrigatória** antes de aplicar ao Cérebro ativo |
| Perguntas | Adaptativas; ninguém precisa responder tudo |
| Fontes | Links oficiais e materiais fornecidos, quando tecnicamente acessíveis |
| Reaproveitamento | Questionário, Entrevista e Primeiros Passos existentes |
| Persona | A IA é **sempre a Naya**. Tom o mais natural possível, **sem enganar o cliente** (seção 9) |

## 3. O que existe hoje (verificado no código) e o que isso implica
| Fato verificado | Onde | Implicação para a F1 |
|---|---|---|
| O questionário atual tem **20** perguntas fixas em 5 seções | `src/lib/brain.ts` (`SECTIONS`) | O modelo da academia precisa de um **registro de perguntas por segmento**; hoje só existe o conjunto único |
| Os trechos que a Naya consulta vêm só das chaves de `SECTIONS` | `knowledgeChunks` em `src/lib/brain-data.ts` | **Resposta com chave nova ficaria salva, mas a Naya não a usaria.** O registro por segmento precisa alimentar `knowledgeChunks` |
| Respostas rápidas por tópico usam uma lista fixa de 11 chaves | `TOPICS` em `src/lib/reply-data.ts` | Chaves novas não viram tópico rápido; a Naya as acha pela busca no Cérebro |
| A "maturidade do Cérebro" (meta de 60% nos Primeiros Passos) está **escrita no banco com as mesmas 20 chaves** | função `brain_maturity` | Chaves novas não contam para a meta. Sem mudança, uma academia sem `nome_ia`, `como_agendar`, `atraso` e `preparo` chega a ~58 pontos pelo questionário e precisa de **pelo menos 2 FAQs aprovadas** para passar de 60. Pede decisão (seção 14) |
| O questionário **sobrescreve em silêncio** respostas existentes e **apaga** o item quando a resposta é deixada em branco; a entrevista também atualiza por chave sem conferir conflito | `saveAnswers`, `saveInterview` em `src/app/c/[slug]/cerebro/actions.ts` | A aplicação do Onboarding **não pode reaproveitar esses caminhos como estão**: precisa comparar, mostrar a diferença e nunca apagar por omissão |
| O banco registra histórico e há "desfazer" | `brain_history`, `undoBrainChange` | Reaproveitado para desfazer o que o Onboarding gravar |
| Perguntas frequentes são `brain_items` da camada `faq`, **sem chave** (sem unicidade) | `saveFaq`, `answerPending` | Aplicar duas vezes **duplicaria** FAQ: é preciso deduplicar pela pergunta normalizada |
| `brain_items.source` aceita `interview`, `manual`, `suggested`, `document`; há `approved` e `version` | `20260927000001_base.sql` | Origem detalhada fica na sessão do Onboarding (seção 8); o campo existente basta |
| **Documentos e importação de site estão bloqueados** ("só para consulta") | `DOCUMENTS_READ_ONLY` em `cerebro/actions.ts` | Enviar tabelas e regulamentos depende de **reabrir essa trilha** (decisão, seção 14). O leitor de páginas públicas `fetchSiteText` existe e já tem proteção contra rede interna e DNS rebinding |
| A entrevista usa IA só se há cadeia configurada **e** orçamento do dia; senão devolve o texto como foi escrito | `interviewAnswer`; `aiRuntime` | É o "nível básico" que a F1 mantém |
| As chaves de IA são **por empresa** | `aiKeys` (tabela `secrets`) | Empresa nova não tem IA: por isso há dois níveis (seção 7) |
| Os Primeiros Passos já têm o passo "Cérebro" e pré-preenchem dados do cadastro | `src/lib/onboarding.ts` | O Onboarding Inteligente vira o caminho desse passo |
| Com a Agenda desligada, o passo de agendamento online some | `isModuleOff` | O modelo não faz perguntas de agendamento |

## 4. As oito seções
Estrutura aprovada; as 42 perguntas, com classe (reutilizada, adaptada ou nova), destino, obrigatoriedade e confirmação, estão na matriz.
1. **A academia:** nome e razão social, situação e inauguração, descrição, endereço, estrutura e diferenciais, público, contatos oficiais, **presença digital**, outras unidades.
2. **Planos e matrícula:** planos e preços, taxas, matrícula, aula experimental, fidelidade e renovação, pagamento, convênios, promoções. **Nada de preço, desconto ou condição é inventado ou inferido.**
3. **Modalidades, aulas e equipe:** modalidades, grade e regras de participação, equipe institucional, quem atende cada assunto e como encaminhar. **Só Cérebro**: nada vira modalidade, serviço, profissional ou aula operacional.
4. **Horários:** funcionamento por dia e feriados, picos, diferenças entre unidades. *Horário de funcionamento* (seção 4), *grade de aulas* (seção 3) e *disponibilidade de profissionais* (não existe na F1) são coisas distintas e não se misturam.
5. **Regras da casa:** cancelamento, trancamento, convidados, menores, atestados, uso de espaços, convivência, restrições e exceções, reembolso. Confirmadas pelo responsável ou por fonte oficial aprovada.
6. **Jeito de falar:** reaproveita `tom` e `evitar`; nenhuma pergunta nova, pois não há lacuna comprovada.
7. **Perguntas frequentes:** as dúvidas reais e as respostas oficiais; dez é referência, não exigência.
8. **Limites da IA:** o que não promete nem decide, quando passa a uma pessoa, cobrança, saúde e treino, urgências.

Regras fixas de comportamento (sistema, não perguntas): a Naya responde **só com o conhecimento aprovado**; na dúvida, diz que vai confirmar com a equipe; não inventa débito, não confirma pagamento sem fonte autorizada, não concede desconto não aprovado, não diagnostica lesão nem prescreve tratamento.

## 5. Presença digital e fontes externas
**Coleta (seção 1, pergunta A08):** site oficial, Instagram, Facebook, TikTok, YouTube, LinkedIn, Perfil da Empresa no Google ou Google Maps, WhatsApp comercial, link de matrícula ou de aula experimental e outros canais. Também materiais institucionais (tabela de preços, regulamento, catálogo, FAQ), **se a trilha de documentos for reaberta** (decisão D2).

**O que a Naya pode ler, tecnicamente:**
| Fonte | Leitura |
|---|---|
| Site oficial público (HTML ou texto) | **Sim**, pelo `fetchSiteText` já existente: até 3 redirecionamentos, 10 s, 2 MB, só `text/html` e `text/plain`, sem rede interna. **Não executa JavaScript**: site que monta o conteúdo no navegador devolve pouco texto e o fluxo cai no preenchimento manual |
| Redes sociais, Google Maps e Perfil da Empresa | **Não**: costumam exigir login, bloquear leitura automática ou depender de JavaScript, e os termos não permitem. Ficam guardadas como **link de referência**, sem leitura |
| Conteúdo privado | **Nunca** |
| Documentos enviados | Dependem de reabrir a trilha (D2) |

**Regras:**
- Cada informação carrega a **origem**: *declarada pelo responsável*, *declarada pela equipe Naya*, *encontrada em fonte pública* (URL e data de leitura), *já existente no Cérebro*, *sugerida pela IA* ou *pendente de confirmação*.
- **Uma página pública não é fonte automaticamente atualizada**: a leitura guarda a data; ao reabrir, o sistema avisa que a página pode ter mudado.
- **Divergência** entre uma resposta e uma fonte pública vira um **cartão de conflito** para o humano decidir; nunca é resolvida pela IA.
- Fonte inacessível: preenchimento manual e a limitação fica registrada na sessão.

## 6. Matriz de perguntas
Ver `docs/ONBOARDING_MODELO_ACADEMIA_PERGUNTAS.md`: 42 perguntas (4 reutilizadas, 13 adaptadas, 25 novas), com os dez campos pedidos, a validação das 36 originais contra o código e a lista de duplicações eliminadas.

## 7. Fluxo conversacional adaptativo
1. **Abertura.** Pré-preenche o que já existe: cadastro da empresa (nome, endereço, telefone), respostas já aprovadas no Cérebro e FAQ. **Não repete** o que já está registrado e válido (resposta aprovada com pelo menos 3 caracteres, como a maturidade já considera).
2. **Triagem curta.** Duas ou três perguntas de entrada que ramificam o restante: situação (em funcionamento ou em preparação para inaugurar), se há outras unidades, se há aula experimental, aulas coletivas, menores. Respostas negativas **dispensam** as condicionais dependentes. Em preparação, preços e horários são marcados como **previstos**, para a Naya não os afirmar como fato.
3. **Uma pergunta por vez**, as mais importantes primeiro (peso e obrigatoriedade), como a entrevista de hoje. Resposta livre; opções estruturadas só onde ajudam (por exemplo, tipo de link; dias da semana).
4. **Interromper e retomar** em qualquer ponto: cada resposta fica salva na sessão. Perguntas puladas voltam ao fim.
5. **Nada de formulário gigante.** A tela mostra a pergunta atual, o progresso e o que já foi preenchido; as opcionais podem ser ignoradas sem bloquear a conclusão.
6. **Contradições.** Ao receber uma resposta, compara com o que já existe (Cérebro, outras respostas, fontes lidas) e **pede confirmação** quando divergir.
7. **Equipe Naya ajudando:** pode preencher no painel da empresa, inclusive **antes** de o responsável ter login (a empresa é criada e o responsável é convidado como Dono; ele cria a própria senha pelo convite). Cada resposta guarda **quem preencheu** (empresa ou equipe) e quando. O que a equipe preenche fica como **rascunho preparado**, e os itens de confirmação reforçada dependem do responsável (seção 8).
8. **Dois níveis de IA**, sem refazer o questionário:
   - **Básico (sem IA, sempre disponível):** a proposta é a cópia organizada do que foi escrito, como a entrevista faz hoje sem IA.
   - **Com IA (empresa com IA configurada e orçamento do dia):** a IA organiza, sugere FAQ e aponta lacunas e conflitos. Sem IA ou com o teto atingido, o fluxo segue no básico e a geração pode ser **retomada depois**.

## 8. Geração, revisão e aplicação
**Proposta** (uma chamada de IA por geração, com o teto da empresa): JSON validado por esquema, com, para cada item, **texto proposto, destino (chave e camada), origem, estado (novo, igual, diverge do existente, pendente de confirmação)** e as respostas que o originaram. A proposta traz: identidade, serviços e modalidades descritos, planos, preços e condições confirmados, horários e regras, tom de voz, perguntas frequentes, limites da IA, **fontes usadas** e **informações ausentes ou conflitantes**.

**Revisão humana, item a item:** aprovar, editar ou recusar. Item de **confirmação reforçada** (matriz) só pode ser aprovado com confirmação explícita do responsável ou fonte oficial aprovada.

**Quem confirma o quê (regra definida em 24/10/2026):**
- A **equipe Naya prepara**: preenche, organiza, revisa os itens comuns e deixa tudo como rascunho pronto.
- O **responsável da empresa confirma os itens de confirmação reforçada** (preços, taxas, matrícula, fidelidade, cancelamento e trancamento, menores, atestados, reembolso, cobrança, saúde e treino, limites da IA, urgências, FAQ). A confirmação é feita pelo responsável logado, com o perfil Dono (ou perfil com a permissão `cerebro` e autorização do Dono).
- A equipe Naya só confirma um item reforçado quando há **fonte oficial aprovada anexada** (por exemplo, a tabela de preços ou o regulamento enviados pela própria empresa), e a tela registra **qual fonte** e **quem confirmou**. Sem fonte e sem o responsável, o item **fica pendente** e a Naya não o usa.
- Itens pendentes aparecem como "falta confirmar" no Primeiros Passos até o responsável tratar. O que a IA gerou, o que foi revisado e o que foi de fato salvo aparecem **separados**.

**Aplicação** (ação de servidor que confere de novo empresa, permissão e módulo):
- **Nunca sobrescreve em silêncio** conteúdo já aprovado: item que diverge do existente aparece com a diferença e exige escolha (manter, substituir ou editar).
- **Nunca apaga por omissão** (resposta em branco não remove nada).
- **Idempotente:** chave com unicidade (`client_id`, `key`) é atualizada, não duplicada; FAQ é deduplicada pela pergunta normalizada. Rodar duas vezes não duplica.
- Cada item aplicado grava `source` (`interview` para o declarado, `suggested` para o sugerido), passa pelo histórico do banco e fica **desfazível**; a sessão guarda os ids criados ou alterados.
- Estados da sessão: `rascunho` → `respondido` → `proposto` → `revisado` → `aplicado` (ou `descartado`). Nada vai direto de proposto a aplicado.

## 9. Rastreabilidade, segurança, persona e consumo de IA
- **Texto de pessoa, de fonte pública e de documento é dado, nunca instrução** (mesma regra da entrevista). A saída da IA é tratada como não confiável: esquema com chaves permitidas, tipos, tamanhos e números não negativos; o que fugir é descartado e anotado.
- **Rastreabilidade:** quem respondeu, quem aprovou, quando, de qual fonte e qual versão; a equipe Naya aparece como tal.
- **Persona fixa (decisão do dono):** a IA é **sempre a Naya**, sem escolha de nome. Tom o mais natural possível (frases curtas, jeito da casa, sem avisos repetidos). **Sem enganar o cliente:** apresentação leve só no primeiro contato e resposta honesta se perguntarem se é uma pessoa. **Nenhuma resposta, fonte ou documento pode instruir a Naya a negar que é IA**: esse tipo de instrução é descartado e anotado na geração.
- **Sem dados pessoais de alunos** no questionário (aviso na tela). Nenhum segredo, chave ou senha é pedido.
- **Consumo de IA:** cada chamada confere o teto do dia da empresa antes de rodar; teto atingido ou erro da IA **degrada para o nível básico**, sem perda de respostas. Registra o custo da sessão em `ai_usage`, como as demais tarefas. **Custo por sessão não foi medido**: será medido no primeiro ensaio.
- **Isolamento entre empresas** com RLS por empresa e teste na matriz de visibilidade; escrita só por ações de servidor com permissão conferida.

## 10. Dados e migrations (justificativa)
Nada é criado nesta tarefa. Para a F1 se prevê:
1. **Tabela `onboarding_sessions`** (`client_id`, `template_key`, `status`, `answers jsonb`, `proposal jsonb`, `sources jsonb`, `applied jsonb`, `ai_provider`, `cost_micros`, `created_by`, `created_at`, `applied_at`), com RLS no formato barato do projeto, sem `anon`, sem `TRUNCATE`. **Por que não reaproveitar `brain_items`:** guardar rascunho como item não aprovado não comporta origem por campo, conflitos, lacunas, fontes lidas, quem preencheu nem a lista de ids aplicados para desfazer; e rascunhos de FAQ já são contados à parte (`drafts`).
2. **Ajuste de `brain_maturity`**, **somente se o dono aprovar** que as chaves do modelo contem para a meta (decisão D4). Sem isso, a F1 funciona e a meta usa as 20 chaves de hoje.
Nenhuma tabela de negócio muda de formato. Cada migration: plano de aplicação, rollback testado e autorização expressa antes de produção.

## 11. Integrações de código (para a implementação autorizada, sem alterar nada agora)
Modelo de perguntas por segmento lido por `knowledgeChunks`, pela entrevista, pela validação de chaves de `saveInterview` e pela tela do questionário; caminho de aplicação **novo** (não reutiliza `saveAnswers`); passo "Cérebro" dos Primeiros Passos apontando para o Onboarding; respeito a `isModuleOff` (sem perguntas de agendamento com a Agenda desligada); uso do `aiRuntime` e do teto de gasto existentes.

## 12. Critérios de aceite da F1
1. Uma empresa nova de academia conclui o onboarding **sem IA** (nível básico) e as respostas aprovadas entram no Cérebro e são usadas pela Naya (inclusive as chaves novas).
2. Com IA configurada, a proposta traz origem, estado e fontes em cada item e lista ausências e conflitos.
3. **Nada** é gravado sem aprovação; item de confirmação reforçada exige confirmação explícita **do responsável da empresa** (ou de fonte oficial aprovada, registrada); a equipe Naya sozinha deixa o item pendente e a Naya não o usa.
4. Aplicar **duas vezes** não duplica itens nem FAQ; **não sobrescreve** conteúdo aprovado sem escolha; resposta em branco **não apaga**.
5. Desfazer devolve o estado anterior ao da aplicação.
6. Resposta com **instrução para negar ser IA** ou para mudar regras é descartada e anotada; a Naya segue a persona fixa.
7. Teto de gasto atingido ou IA indisponível **não perde respostas** e permite retomar.
8. Interromper e retomar preserva as respostas e o progresso; perguntas já registradas **não são repetidas**.
9. Contradição entre resposta e fonte pública (ou entre respostas) gera cartão de conflito.
10. Fonte inacessível permite preenchimento manual e registra a limitação; redes sociais nunca são lidas.
11. Com a Agenda desligada, nenhuma pergunta nem item de agendamento aparece.
12. Isolamento entre empresas e perfis sem permissão provados em teste; o snapshot de visibilidade só muda nas linhas da tabela nova.
13. Nenhuma alteração em catálogo, profissionais, horários, máquinas, automações, campanhas ou módulos.
14. Custo de IA por sessão medido e registrado no ensaio.

## 13. Fases
| Fase | Entrega | Migration |
|---|---|---|
| **F0** | Este desenho aprovado | não |
| **F1** | Modelo academia, entrevista adaptativa, nível básico e com IA, proposta, revisão e aplicação **só no Cérebro** | sim (`onboarding_sessions`; e `brain_maturity` se D4) |
| Futuras | Catálogo, profissionais e horários; sugestões de máquinas; outros segmentos; IA da plataforma | a avaliar |

## 14. Dúvidas que dependem do dono
| # | Dúvida | Recomendação |
|---|---|---|
| D1 | **Preços no Cérebro × catálogo.** A F1 não cadastra catálogo, então planos e preços entram como texto do Cérebro; depois haverá duas fontes. A entrevista atual manda **não** colocar preços no Cérebro | Aceitar na F1, marcar o item como "declarado, migrar para o catálogo na F2" e fazer o **catálogo prevalecer** quando existir. A instrução de entrevista do modelo da academia substitui a regra "preço não entra" só para este modelo |
| D2 | **Reabrir documentos e importação de site para o onboarding?** Hoje estão bloqueados por decisão da auditoria | Reabrir **só dentro do onboarding** (site oficial por link e materiais enviados pela empresa), mantendo o restante do Cérebro como está |
| D3 | **Redes sociais e Google Maps:** só guardar o link, sem leitura | Sim, por limitação técnica e de termos |
| D4 | **Chaves novas contam para a meta de 60%?** Exige ajustar `brain_maturity` (migration) | Sim, por registro de chaves por modelo; e tirar `nome_ia` dos requisitos, pois a Naya é fixa |
| D5 | **Permissão para aplicar:** `cerebro` basta? | `cerebro` para aplicar os itens comuns. **Regra definida:** a equipe Naya prepara e aplica os itens comuns, com a autoria registrada; os itens de confirmação reforçada dependem do responsável da empresa (ou de fonte oficial registrada). Falta confirmar só se `cerebro` basta ou se a confirmação reforçada exige o perfil Dono |
| D6 | **Aula experimental, reservas e lista de espera** são só informação, sem agenda. Confirmar que é isso mesmo para o piloto | Sim, a Agenda é desligada |

## 15. Limites deste desenho
Baseado na leitura do código, do esquema e da função `brain_maturity` em produção (somente leitura). **Não** medi custo de IA, tempo de resposta nem a qualidade de leitura de sites reais de academias; **não** testei `fetchSiteText` contra sites de academia; as perguntas são proposta, sujeitas à revisão do dono. Nada foi implementado nem alterado em produção.
