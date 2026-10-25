# Onboarding Inteligente: desenho funcional e técnico da F1

**Status: consolidação final para o dono, 24/10/2026. Nada implementado, nenhuma migration escrita ou aplicada, nada em produção.** Esta é uma revisão documental: não é parecer jurídico. A matriz de perguntas está em `docs/ONBOARDING_MODELO_ACADEMIA_PERGUNTAS.md`. A F1 **não bloqueia** o primeiro piloto, que segue com o questionário e a entrevista que já existem.

> **Princípio da F1:** coletar somente o necessário, explicar com transparência como as informações serão usadas e permitir que a empresa revise e aprove o conhecimento antes de aplicá-lo, **sem criar funcionalidades nem promessas de privacidade que o sistema ainda não consegue cumprir.**

## 1. Objetivo e limites
Quando uma empresa é criada, a pessoa responsável (com ajuda da equipe Naya, se autorizada) passa por uma **entrevista adaptativa**, guiada por lacunas e adaptada ao segmento (primeiro, academias). No fim, a IA prepara uma **proposta organizada para o Cérebro**, que um humano **revisa e aplica**. A IA organiza o que foi dito, **nunca inventa**, e nada entra sem aprovação.

**Fora da F1** (só em fases futuras, com proposta, revisão e aplicação explícita): cadastro de serviços, catálogo operacional, profissionais, horários ou agendas, reservas, configuração de máquinas, criação ou ativação de automações, disparo de mensagens ou campanhas, ativação de módulos, **leitura automática de documentos, sites ou redes sociais**, e qualquer mudança na fórmula de maturidade.

## 2. Decisões consolidadas
| # | Tema | Decisão (24/10/2026) |
|---|---|---|
| — | Segmento, escopo, participação | Academias; **exclusivamente o Cérebro**; responsável da empresa e equipe Naya, quando autorizada |
| — | IA | A **IA configurada pela própria empresa**, dentro do teto de gasto existente. Sem IA ou sem orçamento: continua manualmente e retoma depois |
| — | Revisão | **Aprovação humana obrigatória** antes de aplicar ao Cérebro ativo |
| — | Persona | A IA é **sempre a Naya**; tom o mais natural possível, **sem enganar o cliente** (seção 9) |
| **D1** | Preços no Cérebro | Podem ser registrados como **texto** na F1, **só se declarados ou confirmados pelo responsável** e aprovados antes da aplicação. Nunca inventar preço, taxa, desconto ou condição. **O catálogo operacional, quando existir com preço vigente, prevalece** na resposta ao cliente. O texto do Cérebro **não pode contradizer o catálogo em silêncio**: divergência é sinalizada para revisão e o preço conflitante **não conta como confirmado**. Estruturar preços em dados operacionais fica para fase futura (seção 8.3) |
| **D2** | Documentos e importação de sites | **Não reabrir na F1.** O onboarding coleta **links e referências**, mas **não promete** que serão lidos ou incorporados. Qualquer leitura automatizada será avaliada em **etapa própria**, com segurança, proteção de dados, limites de acesso, rastreabilidade e testes (seção 5) |
| **D3** | Redes sociais | Coletar os **links oficiais como referências institucionais**: site, Instagram, Facebook, TikTok, YouTube, LinkedIn, Perfil da Empresa no Google ou Google Maps, WhatsApp comercial, link de matrícula ou aula experimental. **Sem leitura automática** de redes nem de páginas com login |
| **D4** | Maturidade do Cérebro | **Não alterar** a fórmula, a meta de 60% nem o cálculo global. A F1 **não depende de migration** para isso. Funcionamento, impacto e riscos estão documentados na seção 10 |
| **D5** | Responsabilidade e autorização | **Preencher e confirmar o questionário é obrigação do dono da empresa**, ou do **gerente dele com autorização do dono registrada no sistema**. A **equipe Naya pode atuar se o dono a autorizar no sistema**. Em todos os casos vale a permissão `cerebro` e os controles existentes; acesso administrativo **não** equivale a autorização, e não se ampliam permissões globais. Registro mínimo e regras na seção 8.4 |
| **D6** | Aula experimental e reservas | Registrar no Cérebro **gratuidade ou cobrança, condições, duração, necessidade de agendamento, regras e restrições**. **Não criar** reservas, agendas, horários operacionais nem agendamentos |

## 3. O que existe hoje (verificado no código) e o que isso implica
| Fato verificado | Onde | Implicação para a F1 |
|---|---|---|
| O questionário atual tem **20** perguntas fixas em 5 seções | `src/lib/brain.ts` (`SECTIONS`) | O modelo da academia precisa de um **registro de perguntas por segmento** |
| Os trechos que a Naya consulta vêm só das chaves de `SECTIONS` | `knowledgeChunks`, `src/lib/brain-data.ts` | **Resposta com chave nova ficaria salva, mas a Naya não a usaria**; o registro por segmento precisa alimentar `knowledgeChunks` |
| Respostas rápidas por tópico usam uma lista fixa de 11 chaves | `TOPICS`, `src/lib/reply-data.ts` | Chaves novas não viram tópico rápido; a Naya as acha pela busca no Cérebro |
| A maturidade do Cérebro está **escrita no banco com as mesmas 20 chaves** | função `brain_maturity` | Ver seção 10 (D4) |
| O catálogo (`offerings`) entra nos trechos da Naya como "Serviços e preços (do catálogo)" **ao lado** do texto do Cérebro; **não existe regra de precedência** entre os dois, e o prompt diz só "use somente as informações da empresa" | `knowledgeChunks`; `buildInstructions` em `src/lib/ai-prompt.ts` | A regra do D1 (catálogo prevalece) **não existe hoje** e precisa ser implementada (pendência T5) |
| O questionário **sobrescreve em silêncio** respostas existentes e **apaga** o item quando a resposta fica em branco; a entrevista atualiza por chave sem conferir conflito | `saveAnswers`, `saveInterview` em `src/app/c/[slug]/cerebro/actions.ts` | A aplicação do Onboarding **não reaproveita esses caminhos como estão**: compara, mostra a diferença e nunca apaga por omissão |
| Há histórico e "desfazer" do Cérebro; o histórico guarda o usuário que fez a mudança | `brain_history`, `undoBrainChange` | Reaproveitados. **Não há** campo de "aprovador" nem de "em nome de", por isso a sessão do Onboarding os registra (seção 8.4) |
| FAQ são `brain_items` da camada `faq`, **sem chave** (sem unicidade) | `saveFaq`, `answerPending` | Aplicar duas vezes **duplicaria** FAQ: deduplicar pela pergunta normalizada |
| `brain_items.source` aceita `interview`, `manual`, `suggested`, `document`; há `approved` e `version` | `20260927000001_base.sql` | Origem detalhada fica na sessão do Onboarding |
| **Documentos e importação de site estão bloqueados** ("só para consulta") | `DOCUMENTS_READ_ONLY`, `cerebro/actions.ts` | **Continuam assim na F1** (D2). O leitor `fetchSiteText` existe, mas não é usado |
| "Ver como" só troca a perspectiva de perfil na tela; **não é** autorização para a equipe atuar em nome da empresa. As permissões da equipe Naya vêm de `is_staff()`, que passa em qualquer `has_perm` | `view-as-actions.ts`, `has_perm` | **Não existe hoje um registro de autorização** da empresa para a equipe atuar em nome dela: é pendência técnica T1 |
| A entrevista usa IA só com cadeia configurada **e** orçamento do dia; senão devolve o texto como foi escrito | `interviewAnswer`, `aiRuntime` | É o "nível básico" |
| As chaves de IA são **por empresa**, guardadas cifradas | `aiKeys` (tabela `secrets`), `openKey` | Empresa nova não tem IA: dois níveis (seção 7) |
| O registro de consumo de IA grava empresa, tarefa, provedor, modelo, tokens, custo e tempo, **sem o texto** | `ai_usage` (`src/lib/ai.ts`) | O custo é rastreável sem guardar conteúdo em log |
| Os Primeiros Passos já têm o passo "Cérebro" e pré-preenchem dados do cadastro | `src/lib/onboarding.ts` | O Onboarding vira o caminho desse passo |
| Com a Agenda desligada, o passo de agendamento online some | `isModuleOff` | O modelo não faz perguntas de agendamento |

## 4. As oito seções
Estrutura aprovada; as 42 perguntas (4 reutilizadas, 13 adaptadas, 25 novas), com os dez campos pedidos, estão na matriz.
1. **A academia:** nome e razão social, situação e inauguração, descrição, endereço, estrutura e diferenciais, público, contatos oficiais, **presença digital (links)**, outras unidades.
2. **Planos e matrícula:** planos e preços, taxas, matrícula, aula experimental, fidelidade e renovação, pagamento, convênios, promoções. **Nada de preço, desconto ou condição é inventado ou inferido** (D1).
3. **Modalidades, aulas e equipe:** modalidades, grade e regras de participação, equipe institucional, quem atende e como encaminhar. **Só Cérebro.**
4. **Horários:** funcionamento por dia e feriados, picos, diferenças entre unidades. *Horário de funcionamento* (seção 4), *grade de aulas* (seção 3) e *disponibilidade de profissionais* (não existe na F1) são coisas distintas.
5. **Regras da casa:** cancelamento, trancamento, convidados, menores, atestados (política geral), uso de espaços, convivência, restrições, reembolso. Confirmadas pelo dono (ou por quem receber dele a autorização, seção 8.4).
6. **Jeito de falar:** reaproveita `tom` e `evitar`; nenhuma pergunta nova.
7. **Perguntas frequentes:** dúvidas reais e respostas oficiais; a quantidade é referência, não exigência.
8. **Limites da IA:** o que não promete nem decide, quando passa a uma pessoa, cobrança, saúde e treino, urgências.

Regras fixas de comportamento (sistema, não perguntas): a Naya responde **só com o conhecimento aprovado**; na dúvida, diz que vai confirmar com a equipe; não inventa débito, não confirma pagamento sem fonte autorizada, não concede desconto não aprovado, não diagnostica lesão nem prescreve tratamento.

## 5. Presença digital: links como referência (D2 e D3)
- **A pergunta A08** coleta os links oficiais por tipo. Eles são **guardados como referência institucional** e podem ser mostrados à equipe e usados pela Naya como **endereço a informar ao cliente** (por exemplo, "nosso Instagram é…", "matrícula online em…"), **depois de aprovados**.
- **A F1 não lê, não importa nem consulta** o conteúdo desses endereços, nem de documentos enviados. O texto da tela **não promete** leitura: diz que os links ficam registrados como referência.
- **Não se presume** que redes sociais, Google Maps ou páginas com login sejam legíveis, nem que uma página pública seja fonte atualizada.
- O leitor de páginas públicas `fetchSiteText` e o envio de documentos **não são usados na F1**.
- **Etapa própria futura** (leitura automatizada), com requisitos mínimos: avaliação de segurança (rede interna, redirecionamentos, tamanho, tipo de arquivo), avaliação de proteção de dados (finalidade, base legal, retenção, dados pessoais em páginas e documentos), limites de acesso e de frequência, rastreabilidade da origem e da data de leitura, tratamento de divergência com o que o responsável declarou, e testes.
- Como não há leitura, **as origens possíveis de uma informação na F1** são: declarada pelo responsável, declarada pela equipe Naya, já existente no Cérebro, sugerida pela IA e pendente de confirmação.

## 6. Matriz de perguntas
Ver `docs/ONBOARDING_MODELO_ACADEMIA_PERGUNTAS.md`: 42 perguntas, a validação das 36 originais contra o código (17 existentes e 19 novas, confirmadas), as duplicações eliminadas e a lista de perguntas com risco de dado pessoal.

## 7. Fluxo conversacional adaptativo
0. **Aviso de privacidade antes de qualquer pergunta** (seção 11.2 e 11.10): o responsável lê o aviso curto, com acesso à versão completa, e confirma que leu. Registra-se **quem**, **quando** e **qual versão** do aviso. Essa confirmação **não é consentimento**.
1. **Abertura.** Pré-preenche o que já existe: cadastro da empresa (nome, endereço, telefone), respostas já aprovadas no Cérebro e FAQ. **Não repete** o que já está registrado e válido (resposta aprovada com pelo menos 3 caracteres, como a maturidade já considera).
2. **Triagem curta** que ramifica o restante: em funcionamento ou em preparação, outras unidades, aula experimental, aulas coletivas, menores. Respostas negativas **dispensam** as condicionais dependentes. Em preparação, preços e horários ficam marcados como **previstos**.
3. **Uma pergunta por vez**, as mais importantes primeiro. Resposta livre; opções estruturadas só onde ajudam (tipo de link, dias da semana). **Antes de todo campo aberto**, a orientação de não incluir dados pessoais de terceiros (seção 11.4).
4. **Interromper e retomar** em qualquer ponto; cada resposta fica salva na sessão. Perguntas puladas voltam ao fim; as opcionais podem ser ignoradas sem bloquear a conclusão.
5. **Sem formulário gigante:** a tela mostra a pergunta atual, o progresso e o que já foi preenchido.
6. **Contradições:** compara cada resposta com as outras respostas, com o que já existe no Cérebro e com o **catálogo operacional** (D1), e **pede confirmação** quando divergir. Não há comparação com fontes públicas na F1.
7. **Quem preenche:** o **dono**, ou o **gerente** ou a **equipe Naya** **somente com autorização do dono registrada no sistema** (seção 8.4). **Só o dono inicia o onboarding e concede a autorização** (a autorização fica dentro da sessão), então o dono entra **uma vez** no sistema para iniciar e autorizar; a partir daí o gerente ou a equipe Naya podem preencher sem o dono presente, enquanto a autorização valer. Cada resposta guarda **quem preencheu** e quando, e **sob qual autorização**. Sem autorização registrada, a pessoa vê o fluxo mas **não preenche nem aplica**.
8. **Dois níveis de IA**, sem refazer o questionário:
   - **Básico (sem IA):** a proposta é a cópia organizada do que foi escrito, como a entrevista faz hoje sem IA.
   - **Com IA** (IA configurada e orçamento do dia): a IA organiza, sugere FAQ **a partir das respostas e do Cérebro existente**, e aponta lacunas e conflitos. Sem IA ou com o teto atingido, o fluxo segue no básico e a geração pode ser **retomada depois**.

## 8. Geração, revisão e aplicação

### 8.1 Proposta
Uma chamada de IA por geração, com o teto da empresa. JSON validado por esquema, com, para cada item: **texto proposto, destino (chave e camada), origem, estado (novo, igual, diverge do existente, diverge do catálogo, pendente de confirmação)** e as respostas que o originaram. Traz identidade, serviços e modalidades descritos, planos, preços e condições **confirmados**, horários e regras, tom de voz, perguntas frequentes, limites da IA, **informações ausentes ou conflitantes**.

### 8.2 Revisão humana e quem confirma o quê
Aprovar, editar ou recusar, item a item; **gerado, revisado e efetivamente salvo aparecem separados**. A IA **nunca converte uma sugestão em política oficial** sem aprovação explícita.
- O **dono** preenche e aprova, ou **autoriza no sistema** o gerente ou a equipe Naya a preencher e a aplicar, conforme o escopo da autorização (8.4).
- Os **itens de confirmação reforçada** (preços, taxas, matrícula, fidelidade, cancelamento e trancamento, menores, atestados, reembolso, cobrança, saúde e treino, limites da IA, urgências, FAQ) são confirmados **pelo dono** ou por quem tiver recebido do dono o **escopo "confirmar itens reforçados"**. Quem confirma fica registrado.
- Sem confirmação do dono (ou de quem tiver o escopo), o item **fica pendente** e a Naya **não o usa**. Itens pendentes aparecem como "falta confirmar" nos Primeiros Passos.

### 8.3 Preços e catálogo (D1)
- O preço entra no Cérebro como **texto declarado**, com origem e confirmação do responsável. **Nunca** é inventado, estimado ou deduzido de outra informação.
- **Detecção de conflito:** se a empresa tem catálogo ativo com preço, a proposta compara os **valores em reais citados no texto** com os preços do catálogo. Divergência ou impossibilidade de comparar marca o item como **"diverge do catálogo"** e **não confirmado**; ele só é aplicado depois de o responsável resolver (corrigir o texto, corrigir o catálogo ou remover o preço do texto). A comparação por texto é heurística e **limitada**: quando não consegue casar o plano com o catálogo, mostra o item para um humano decidir.
- **Precedência na resposta:** com catálogo vigente, a resposta ao cliente usa o catálogo. Essa regra **não existe hoje** e é requisito da implementação (T5).
- Item de preço aplicado leva o rótulo "declarado, a migrar para o catálogo", para a fase em que os preços virarem dados operacionais.

### 8.4 Aplicação, autorização e registro (D5)
Ação de servidor que confere de novo empresa, permissão `cerebro` e módulo, e **nunca amplia permissões globais**.
- **Nunca sobrescreve em silêncio** conteúdo já aprovado: item divergente aparece com a diferença e exige escolha (manter, substituir ou editar).
- **Nunca apaga por omissão** (resposta em branco ou incompleta preserva o conteúdo aprovado).
- **Idempotente:** chave com unicidade é atualizada, não duplicada; FAQ é deduplicada pela pergunta normalizada.
- Cada item grava `source` (`interview` para o declarado, `suggested` para o sugerido), passa pelo histórico do banco e fica **desfazível**.
- **Autorização do dono (decisão de 24/10/2026):** a obrigação de preencher é do dono. **Só o Dono concede** autorização, **nominal** (um gerente da empresa ou um usuário da equipe Naya), com **escopo** (`preencher`, `aplicar`, `confirmar itens reforçados`), **validade** e possibilidade de **revogação**; o registro guarda quem concedeu, a quem, quando, o escopo e a validade. **Acesso administrativo (`is_staff`) não basta**, e ter o perfil Gerente ou a permissão `cerebro` também **não** autoriza sozinho o Onboarding. A autorização vale **só para o Onboarding** e não amplia permissões. O dono preenche sem autorização extra. O mecanismo **não existe hoje** (T1) e é implementado na F1.
- **Registro de cada aplicação** (na sessão do Onboarding, além do histórico existente): empresa afetada; responsável pela **aprovação**; responsável pela **aplicação**, quando diferente; **conteúdo aprovado** e **conteúdo efetivamente aplicado** (diferença entre os dois, se houver); **data e resultado** (sucesso, parcial, falha); ids criados ou alterados, para desfazer.
- Estados da sessão: `rascunho` → `respondido` → `proposto` → `revisado` → `aplicado` (ou `descartado`). Nada vai direto de proposto a aplicado.

## 9. Rastreabilidade, segurança, persona e consumo de IA
- **Texto de pessoa e saída da IA são tratados como não confiáveis**: o texto é dado, nunca instrução; a saída é validada por esquema (chaves permitidas, tipos, tamanhos, números não negativos); o que fugir é descartado e anotado.
- **Rastreabilidade:** quem respondeu, quem aprovou, quem aplicou, quando, de qual origem, qual versão do aviso e qual versão do conteúdo.
- **Persona fixa (decisão do dono):** a IA é **sempre a Naya**. Tom o mais natural possível (frases curtas, jeito da casa, sem avisos repetidos). **Sem enganar o cliente:** apresentação leve só no primeiro contato e resposta honesta se perguntarem se é uma pessoa. **Nenhuma resposta pode instruir a Naya a negar que é IA**: esse tipo de instrução é descartado e anotado.
- **Consumo de IA:** cada chamada confere o teto do dia da empresa; teto atingido ou erro da IA **degrada para o nível básico**, sem perder respostas. O custo da sessão fica em `ai_usage`. **O custo por sessão não foi medido.**
- **Isolamento entre empresas** por RLS e teste na matriz de visibilidade; escrita só por ações de servidor com permissão conferida.

## 10. Maturidade do Cérebro (D4): documentação, sem alteração
**Funcionamento atual.** A função `brain_maturity` (banco) calcula um `score` de 0 a 100: até **70 pontos** pelas **20 chaves fixas** do questionário atual, ponderadas (soma dos pesos: 30), contando só item **aprovado** com pelo menos 3 caracteres; mais até **10** pelas FAQ aprovadas (1 ponto cada, máximo 10), até **10** por documentos ativos prontos (5 cada, máximo 2), **5** se há serviço ativo e **5** se há profissional ativo. A meta de **60%** do passo "Cérebro" nos Primeiros Passos usa esse `score`.

**Impacto potencial das novas chaves.** As chaves novas do modelo da academia **não entram no cálculo**. O modelo também não pergunta quatro chaves que contam hoje (`nome_ia`, porque a Naya é fixa, e `como_agendar`, `atraso` e `preparo`, que não se aplicam). Resultado: uma academia chega a ~58 pontos pelo questionário e precisa de **pelo menos 2 FAQs aprovadas** para passar de 60. Com catálogo e profissionais, o `score` sobe mais 10, mas a F1 não os cadastra. Ou seja, **o Onboarding não eleva a meta por si só** além das chaves e FAQ que já contam, e isso é aceitável nesta fase.

**Riscos de alterar a métrica.** Mudar a fórmula ou a lista de chaves **muda a nota de todas as empresas existentes**: o passo "Cérebro" pode passar a "não concluído" ou a "concluído" sem que a empresa tenha mudado nada; a lista do banco e a do código (`SECTIONS`) precisariam ficar sincronizadas; uma função de banco precisa de migration, rollback e teste de regressão; qualquer painel ou relatório que mostre a maturidade mudaria de valor.

**Decisão.** **Não alterar na F1.** Qualquer mudança exige **decisão técnica** (por exemplo, métrica por modelo de segmento, sem afetar as empresas atuais) e **testes de regressão** com as empresas existentes antes de qualquer migration. **A F1 não depende de migration para a maturidade.**

## 11. LGPD e proteção de dados pessoais no onboarding
> **Aviso:** esta seção organiza requisitos de produto a partir dos princípios da Lei nº 13.709/2018 (LGPD), em especial **finalidade, adequação, necessidade, transparência, segurança, prevenção e responsabilização**. **Não é parecer jurídico.** Papéis, bases legais, retenção e contratos estão **fora do escopo deste documento** (decisão do dono, 24/10/2026).

### 11.0 Dados da empresa e dados de pessoas naturais
| Tipo | Exemplos no onboarding | Tratamento |
|---|---|---|
| **Dados da empresa** (informação institucional e comercial) | nome comercial, endereço comercial, canais oficiais, planos, preços, políticas, horários, regras | Objeto principal do onboarding |
| **Dados pessoais do responsável** | nome, e-mail e telefone profissionais de quem responde; registro de quem aprovou e aplicou | Mínimos e necessários para a operação e a rastreabilidade |
| **Dados pessoais de terceiros** (alunos, clientes, colaboradores, instrutores) | podem aparecer **por engano** em campos abertos, em FAQ ou em exemplos | **Não devem ser solicitados**; orientar a evitar e prever remoção antes da aprovação |
| **Dados pessoais sensíveis** (saúde, atestados, lesões) | podem surgir em regras de academia | **Não solicitados**; política geral sem identificar pessoas (11.5) |

### 11.1 Dados que podem ser solicitados
Só o necessário para configurar o atendimento: nome comercial e dados institucionais; endereço comercial e canais oficiais; produtos, serviços, preços e políticas; **nome e contato profissional** do responsável, quando necessários; preferências de atendimento e orientações institucionais. **Não solicitar** documentos pessoais, CPF, endereço residencial, dados bancários, senhas ou dados excessivos sem necessidade demonstrável e justificativa. **Um campo ser tecnicamente possível não significa que deva ser coletado.** Cada pergunta nova do modelo precisa justificar a necessidade.

### 11.2 Aviso de privacidade antes do preenchimento
Antes da primeira pergunta, um aviso **curto, claro e acessível**, com acesso à versão completa. Deve explicar, conforme o funcionamento real:
- quem é o **controlador** dos dados pessoais tratados **naquele fluxo**, e como a Naya e a empresa participam, **sem presumir os papéis jurídicos**;
- quais dados serão coletados, para quais **finalidades**, e como as respostas preparam o Cérebro e configuram o atendimento;
- **se e como provedores externos de IA** podem receber dados, e as **categorias de terceiros** que participam;
- por quanto tempo os dados são mantidos, ou os **critérios** de retenção;
- como o titular exerce seus direitos e quais são os canais de contato;
- onde está a política completa.

**Não inventar** nome de controlador, endereço de contato, prazo, provedor, local de armazenamento ou prática operacional que não esteja confirmada. O aviso só traz **informações confirmadas**; o que não estiver confirmado **não é afirmado** e fica como campo a preencher (O5, seção 16).

**O que já está documentado e o que não está.** A política pública atual (`/privacidade`, atualizada em 28/09/2026) foi escrita para o **cliente final que conversa com a empresa**: diz que a empresa é controladora e a Naya operadora, cita provedores de IA como exemplos, declara servidores em São Paulo e retenção "enquanto a empresa usar a Naya.ia ou até você pedir para apagar". **Ela não cobre o onboarding** (dados do responsável) e **não informa encarregado nem canal próprio de titular**. Por isso o aviso do onboarding deve ser escrito com informações confirmadas (O5).

### 11.3 Consentimento e bases legais
- O aceite de **leitura** do aviso **não é consentimento universal** para todas as operações.
- Cada **finalidade** precisa ter sua **base legal** identificada conforme o contexto real (LGPD, art. 7º).
- **Quando houver finalidade que dependa de consentimento:** livre, informado, inequívoco, para finalidade determinada; **ação afirmativa específica, sem caixa pré-marcada**; recusar finalidade opcional **não bloqueia** as funcionalidades essenciais quando o tratamento não for necessário para elas; **revogação** explicada e viável.
- **Não pedir consentimento genérico** para usos futuros. **Se uma finalidade não depende de consentimento, não colocar uma caixa por formalidade**; o aviso continua necessário.
- **Na F1 não há finalidade opcional prevista** (como melhoria de modelos): por isso, **nenhuma caixa de consentimento está prevista**. Se surgir uma, ela passa por esta regra.

### 11.4 Dados de terceiros inseridos nas respostas
Orientação **visível antes de todo campo aberto** (e do envio de documentos, quando existir):

> *"Informe apenas os dados necessários para descrever sua empresa e orientar o atendimento. Evite inserir CPF, documentos pessoais, dados de saúde, dados financeiros ou informações privadas de alunos, clientes e colaboradores. Se precisar descrever uma situação, prefira exemplos sem identificação de pessoas."*

- **Não usar dados reais de clientes, conversas privadas ou históricos individuais** como material do onboarding sem avaliação específica de finalidade, base legal, necessidade, transparência e controles de acesso.
- A matriz lista as perguntas de maior risco e a orientação específica de cada uma.
- **Detecção de apoio (pendência T3):** a revisão deve **alertar** quando a resposta parecer conter CPF, e-mail ou telefone pessoal, ou termos de saúde, **antes** da aprovação. É um alerta, não bloqueio nem garantia.

### 11.5 Dados sensíveis e informações de saúde
Academias lidam com lesões, condições de saúde, limitações e atestados, que podem ser **dados pessoais sensíveis** (LGPD, art. 11). Na F1:
- **Não solicitar** dados de saúde de alunos para o Cérebro institucional, nem atestados, laudos ou documentos médicos.
- Permitir **políticas gerais** sem identificar pessoas ("exigimos atestado para tal modalidade", sem casos).
- Se o responsável inserir dado sensível desnecessário, **orientar a removê-lo antes da aprovação**; o item sinalizado **não é aplicado** enquanto o dado permanecer.
- **Não incorporar** dados sensíveis de terceiros ao conhecimento geral da empresa, nem **reutilizar** informação de saúde para treinamento ou finalidades secundárias **sem avaliação jurídica e operacional específica**.
- Isto **não significa** que dado sensível seja proibido em qualquer contexto: o requisito é **evitar a coleta desnecessária** e exigir avaliação apropriada quando houver necessidade legítima.

### 11.6 Provedores externos de IA
A F1 usa **a IA configurada pela empresa** (as chaves são por empresa). Requisitos:
- **Informar** (no aviso) que respostas podem ser enviadas ao provedor externo para processamento.
- Reutilizar os **controles de consumo e segurança** existentes; **nunca expor chaves de API** ao responsável, a outras empresas ou a registros acessíveis indevidamente (hoje as chaves ficam cifradas e o código só lista os **nomes** dos provedores com chave salva, nunca o valor).
- **Não enviar dados pessoais desnecessários** à geração: enviar as respostas e o contexto mínimo, sem dados de cadastro de pessoas.
- **Não prometer** que o provedor não retém nem usa os dados se isso **não estiver comprovado**.
- **Separar** o uso dos dados para **executar a solicitação** do uso para **treinamento ou melhoria de modelos** ou outras finalidades; não são equivalentes e **não se presume** que o provedor configurado não use para a segunda.

### 11.7 Segurança, acesso e isolamento
Isolamento entre empresas; permissões e políticas de acesso aplicadas; proteção durante armazenamento e processamento; acesso restrito ao responsável e a usuários autorizados; **sem exposição acidental** em logs, mensagens de erro ou conteúdo de outra empresa; rastreabilidade de aprovações e alterações; **nenhuma publicação automática** de resposta não aprovada. **Não registrar dados pessoais completos em logs de diagnóstico** quando não forem necessários: o consumo de IA registra tokens e custo, não texto (verificado); **as mensagens de erro e logs do novo fluxo precisam seguir a mesma regra** (T7).

### 11.8 Retenção, exclusão e direitos dos titulares
A definir (nenhum prazo está documentado para o onboarding) e **não afirmar exclusão automática sem comprovação técnica**:
- prazo ou critério de retenção das respostas e das sessões;
- tratamento das **respostas abandonadas** (hoje não existe expurgo para elas);
- retenção das **versões aprovadas** do Cérebro (o histórico atual guarda versões anteriores);
- correção e exclusão (pelo próprio responsável e a pedido de titular);
- cópias, logs e **dados enviados a provedores externos**;
- canal para solicitações de titulares e responsáveis;
- responsabilidades entre a Naya e a empresa cliente.
Qualquer item que dependa de funcionalidade inexistente é **pendência** (seção 16), **não** promessa no aviso.

### 11.9 Transparência e rastreabilidade do conteúdo
O responsável distingue, na revisão: **o que ele respondeu**; **o que já existia no Cérebro**; **o que a IA sugeriu**; **o que está pendente de confirmação**; **o que foi aprovado**; **o que foi efetivamente aplicado**. (Leitura de fonte pública **não existe** na F1.) A aprovação é **explícita**; a IA **não** converte sugestão em política oficial.

### 11.10 Aviso sugerido para o início do questionário
> ⚠️ **PROPOSTA DE INTERFACE.** Conferir e preencher com informações confirmadas antes de publicar (O5, seção 16).
>
> **Privacidade e proteção de dados**
>
> Vamos utilizar as informações fornecidas para conhecer sua empresa e preparar uma proposta de conhecimento para a Naya, que será revisada por você antes de ser aplicada.
>
> Informe apenas o necessário para descrever o negócio e orientar o atendimento. Evite incluir dados pessoais, documentos, informações de saúde ou dados privados de clientes, alunos e colaboradores.
>
> Algumas informações poderão ser processadas pelo provedor de inteligência artificial configurado para sua empresa, conforme as condições aplicáveis ao serviço. Consulte nosso Aviso de Privacidade para entender como os dados são tratados, por quanto tempo são mantidos e como exercer seus direitos.
>
> Ao continuar, você confirma que leu este aviso. Essa confirmação não substitui um consentimento específico quando ele for exigido para uma finalidade de tratamento.

### 11.11 Proteção de dados durante a geração do Cérebro
- **Não incorporar** informações pessoais desnecessárias ao conhecimento institucional.
- **Não inferir** fatos pessoais sobre clientes; **não transformar relatos individuais em políticas gerais**.
- **Não copiar automaticamente** dados pessoais de fontes externas (na F1 não há leitura de fontes externas).
- **Solicitar revisão** de conteúdo que pareça conter dado sensível ou identificador desnecessário.
- Permitir **corrigir e rejeitar** antes da aplicação.
- **Preservar o conteúdo já aprovado** quando a nova resposta estiver vazia ou incompleta.
- **Aprovar o texto não é autorização** para qualquer finalidade futura de tratamento.

### 11.12 Controles já existentes e requisitos ainda pendentes
| Já existe (verificado no código) | Ainda pendente |
|---|---|
| Isolamento por empresa (RLS) com testes de visibilidade; permissão `cerebro` para editar o Cérebro | Aviso de privacidade do onboarding e registro de versão e leitura |
| Histórico do Cérebro e "desfazer"; aprovação humana na entrevista | Autorização rastreável da equipe Naya em nome da empresa (T1) |
| Teto de gasto de IA e IA por empresa; chaves cifradas; `ai_usage` sem texto | Aviso do onboarding preenchido com informações confirmadas (O5) |
| Política de privacidade pública para o cliente final | Retenção e canal de titular **do onboarding** (T4, O2) |
| Documentos e importação de site bloqueados | Detecção de dados pessoais e sensíveis nas respostas (T3) |
| Persona e regras fixas do prompt (sem dado de saúde, sem inventar) | Retenção, expurgo e exclusão das sessões (T4); precedência do catálogo (T5) |

## 12. Dados e migrations (justificativa)
Nada é criado nesta tarefa. Para a F1 se prevê **apenas** uma tabela:
- **`onboarding_sessions`** (`client_id`, `template_key`, `status`, `answers jsonb` com autor e data por resposta, `proposal jsonb`, `applied jsonb` com aprovador, aplicador, conteúdo aprovado e aplicado, data e resultado, `privacy_notice_version`, `privacy_notice_ack_by`, `privacy_notice_ack_at`, `authorizations jsonb` (concessões do dono: pessoa, escopo, concedida por, quando, validade, revogada em), `ai_provider`, `cost_micros`, `created_by`, `created_at`, `applied_at`), com RLS no formato barato do projeto, **sem `anon`, sem `TRUNCATE`**.
- **Por que não reaproveitar `brain_items`:** rascunho como item não aprovado não comporta origem por campo, conflitos, lacunas, quem preencheu, autorização, versão do aviso nem a lista de ids aplicados.
- **Sem migration de maturidade** (D4). Cada migration: plano de aplicação, rollback testado e autorização expressa antes de produção. Os campos de retenção dependem das decisões da seção 16.

## 13. Integrações de código (para a implementação autorizada)
Modelo de perguntas por segmento lido por `knowledgeChunks`, pela entrevista, pela validação de chaves de `saveInterview` e pela tela do questionário; caminho de aplicação **novo** (não reutiliza `saveAnswers`); passo "Cérebro" dos Primeiros Passos apontando para o Onboarding; respeito a `isModuleOff`; uso do `aiRuntime` e do teto de gasto; regra de precedência do catálogo (T5); mensagens de erro e logs sem conteúdo das respostas (T7).

## 14. Critérios de aceite da F1
**Funcionais e de segurança**
1. Uma empresa nova de academia conclui o onboarding **sem IA** (nível básico) e as respostas aprovadas entram no Cérebro e são usadas pela Naya, inclusive as chaves novas.
2. Com IA, a proposta traz origem, estado e lista de ausências e conflitos.
3. **Nada** é gravado sem aprovação; item de confirmação reforçada exige o **dono** (ou quem tiver o escopo concedido por ele); sem isso o item fica pendente e a Naya não o usa.
4. Aplicar **duas vezes** não duplica itens nem FAQ; **não sobrescreve** conteúdo aprovado sem escolha; resposta em branco ou incompleta **não apaga**.
5. Desfazer devolve o estado anterior.
6. Resposta com **instrução para negar ser IA** ou mudar regras é descartada e anotada.
7. Teto de gasto atingido ou IA indisponível **não perde respostas** e permite retomar.
8. Interromper e retomar preserva respostas e progresso; perguntas já registradas **não são repetidas**.
9. Contradição entre respostas, com o Cérebro ou com o **catálogo** gera sinalização; **preço divergente do catálogo não é tratado como confirmado**.
10. Com a Agenda desligada, nenhuma pergunta nem item de agendamento aparece; **nenhuma** reserva, agenda ou horário operacional é criado (D6).
11. **Links** são guardados como referência; **nenhum** documento, site ou rede é lido, importado ou consultado (D2, D3), e a tela **não promete** leitura.
12. A fórmula e a meta de maturidade **permanecem inalteradas** (D4); nenhuma migration de maturidade.
13. **Gerente e equipe Naya só preenchem ou aplicam com autorização do dono registrada no sistema** (escopo, validade, revogável); sem ela, não preenchem nem aplicam. O registro de cada aplicação traz empresa, aprovador, aplicador, conteúdo aprovado e aplicado, data e resultado (D5).
14. Isolamento entre empresas e perfis sem permissão provados em teste; nenhuma alteração em catálogo, profissionais, horários, máquinas, automações, campanhas ou módulos.
15. Custo de IA por sessão medido e registrado no ensaio.

**Privacidade e LGPD (documentais)**
16. O **aviso de privacidade aparece antes** do preenchimento, com a versão e a leitura registradas.
17. O formulário **não exige dados pessoais desnecessários** (nenhum CPF, documento, endereço residencial, dado bancário ou senha).
18. Há **orientação contra dados de terceiros** antes de todo campo aberto.
19. **Dados de saúde e outros sensíveis não são solicitados** para o Cérebro institucional; item sinalizado com dado sensível não é aplicado.
20. O **uso de provedores externos de IA** é informado no aviso.
21. **Nenhuma promessa de retenção ou exclusão** sem comprovação técnica; o **canal e o responsável** pelos pedidos de titulares estão definidos (O2).
22. O conteúdo do Cérebro **permanece sujeito à aprovação humana**.
23. **Informações pessoais não são compartilhadas entre empresas**; logs e erros não carregam o conteúdo das respostas.
24. Esta documentação **distingue controles implementados de requisitos pendentes** (seção 11.12 e 16).

## 15. Fases
| Fase | Entrega | Migration |
|---|---|---|
| **F0** | Este desenho aprovado | não |
| **F1** | Modelo academia, entrevista adaptativa, níveis básico e com IA, proposta, revisão e aplicação **só no Cérebro**, com aviso de privacidade e autorização do dono. **Abertura autorizada em 24/10/2026**: PRs em rascunho; **merge e aplicação de migration em produção só com autorização expressa** | sim (`onboarding_sessions`) |
| Etapa própria | Leitura automatizada de documentos e sites (D2) | a avaliar |
| Futuras | Preços como dados operacionais; catálogo, profissionais e horários; métrica de maturidade por segmento; outros segmentos; IA da plataforma | a avaliar |

**A F1 só vai para produção depois de resolvidas as pendências marcadas "bloqueia produção" na seção 16.**

## 16. Pendências antes da produção
> **Nota:** as pendências jurídicas (papéis, bases legais, contratos, provedores de IA e transferência internacional, retenção formal) foram **retiradas deste documento por decisão do dono em 24/10/2026** e permanecem fora do seu escopo; esta revisão não as resolve nem as dá por resolvidas.

**Técnicas**
| # | Pendência | Bloqueia produção? |
|---|---|---|
| T1 | **Registro de autorização do dono** (nominal, com escopo, validade e revogação) para gerente e equipe Naya atuarem; mecanismo definido na seção 8.4, implementação na F1 | Sim |
| T2 | Registro da **versão do aviso** e da **leitura** (quem, quando) | Sim |
| T3 | **Alerta de dados pessoais e sensíveis** nas respostas antes da aprovação | Sim |
| T4 | **Retenção e expurgo** de sessões (inclusive abandonadas) e exclusão a pedido | Sim |
| T5 | **Precedência do catálogo** sobre texto de preço e **detecção de conflito** (D1) | Sim |
| T6 | Registro de **perguntas por segmento** alimentando `knowledgeChunks` | Sim |
| T7 | Logs e mensagens de erro **sem o conteúdo das respostas** | Sim |
| T8 | Decisão técnica e testes da **métrica de maturidade** (D4), se algum dia for alterada | Não |
| T9 | Correção, exportação e exclusão das respostas e versões (direitos do titular) | Conforme a retenção definida (T4) |

**Operacionais**
| # | Pendência | Bloqueia produção? |
|---|---|---|
| O1 | **Responsável** por manter o aviso e a política atualizados | Sim |
| O2 | **Canal e responsável** por atender pedidos de titulares | Sim |
| O3 | **Roteiro** para a equipe Naya preencher em nome da empresa (autorização, o que pode e não pode) | Sim |
| O4 | Primeiro ensaio com medição de **custo e qualidade** da geração | Não (antes de ampliar) |
| O5 | **Preencher o aviso do onboarding só com informações confirmadas** (quem trata os dados, contato, retenção, provedores). O que não estiver confirmado não é afirmado | Sim |

## 17. Decisões
**Tomadas em 24/10/2026**
1. **Autorização para atuar em nome da empresa:** obrigação do dono; gerente e equipe Naya só com autorização do dono registrada no sistema (seção 8.4).
2. **Confirmação reforçada:** o dono, ou quem receber dele o escopo "confirmar itens reforçados".
3. **Abertura da F1:** autorizada, em PRs em rascunho.

**Ainda exigem autorização expressa do dono**
- **Merge** de cada PR da F1 e deste desenho.
- **Aplicação de migration em produção** (`onboarding_sessions`), com plano, rollback e validações.
- **Publicar o aviso de privacidade** do onboarding (com informações confirmadas, O5).
- **Ligar o fluxo para uma empresa real.**

## 18. Limites deste desenho
Baseado na leitura do código, do esquema e da função `brain_maturity` em produção (somente leitura). **Não** é parecer jurídico. **Não** medi custo de IA, tempo de resposta nem a qualidade das propostas. Os contratos e as condições dos provedores de IA **não foram consultados**. O que a página `/privacidade` declara (servidores em São Paulo, provedores, retenção) **não foi verificado** por mim: está registrado como declarado. Nada foi implementado nem alterado em produção.
