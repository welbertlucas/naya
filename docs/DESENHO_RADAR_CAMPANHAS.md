# Desenho: Radar, Campanhas e Máquinas sem repetição

**Status (27/10/2026):** só documento, sem código. As decisões R1 a R6 (Radar e Campanhas) foram aprovadas pelo dono em 27/10/2026, conforme a recomendação. As decisões M1 a M6 (Máquinas, seções 6 e 7) também foram aprovadas em 27/10/2026, conforme a recomendação. A M7 (seção 8) foi pedida pelo dono em 27/10/2026. **Todas as decisões deste desenho estão aprovadas.** O código vem em fatias, cada uma com PR em rascunho e testes.

Este desenho conversa com as decisões H1 e H4 do `docs/DESENHO_CONECTOR_EVO.md` (seção 9c): as listas do EVO entram no Radar como condições, e o público delas é usado pelas Campanhas.

## 1. O problema
O dono pediu para conferir se há repetições entre o **Radar** e **Marketing Digital › Campanhas**. A leitura do código, em 27/10/2026, achou quatro:

| # | O que se repete | No Radar | Em Campanhas |
|---|---|---|---|
| 1 | Montar um público com condições (temperatura, etapa, canal, etiquetas, dias sem conversar ou sem vir, visitas, aniversário) | "Criar um filtro próprio", na Visão geral | "Criar um público agora", no passo 3 |
| 2 | Mandar uma mensagem para muita gente | Escolher uma lista, um modelo e clicar em "Colocar na fila da IA". Não tem nome, arte, agendamento nem resultado | O criador de campanha completo: texto, arte, público, disparo e resultado |
| 3 | Biblioteca de textos | "Modelos de mensagem" (modelos da Meta para o WhatsApp) | "Textos e copys" (biblioteca de legendas) |
| 4 | Acompanhar envios | "Fila de mensagens": mistura as mensagens da IA (inclusive as das campanhas) com os lembretes da equipe | O resultado de cada campanha |

Não são repetição, porque é a mesma informação usada em outro lugar:
- as listas prontas e os filtros salvos do Radar aparecem para **escolher** no passo 3 da campanha;
- as etiquetas são cuidadas em Radar › Etiquetas e só **escolhidas** na campanha.

## 2. A regra
- **Radar = quem.** Contatos, etiquetas, funil, listas prontas, filtros, sugestões do Cérebro (H4), lembretes para a equipe e resposta ao NPS.
- **Marketing Digital = o que e como enviar.** Campanhas, modelos do WhatsApp, textos e copys, artes, cobranças, e-mail marketing e indicações.

## 3. Decisões (aprovadas em 27/10/2026, conforme a recomendação)
| # | Decisão |
|---|---|
| R1 | **Um só lugar para montar público: o Radar.** "Criar um filtro próprio" continua no Radar. O passo 3 da campanha perde "Criar um público agora" e só **escolhe**: lista pronta, filtro salvo, etiquetas ou todos os contatos. No lugar do formulário, entra o link "Criar um filtro no Radar", que volta para a mesma campanha com o filtro novo já escolhido. As campanhas que já usam um público "criado agora" continuam valendo e mostram as condições; só não dá para criar outro desse jeito. |
| R2 | **Enviar para muita gente só por Campanhas.** O botão "Colocar na fila da IA" sai das listas do Radar. No lugar dele, entra **"Criar campanha com esta lista"**, que abre uma campanha nova com o público já escolhido. Assim, todo envio em massa ganha nome, arte, agendamento, resultado e as regras da campanha (quem pediu para sair fica fora, teto diário). |
| R3 | **"Lembrete para a equipe" fica no Radar.** Ligar ou chamar um cliente é trabalho de relacionamento, não de marketing. A lista do Radar continua permitindo marcar contatos e criar lembretes. |
| R4 | **"Modelos de mensagem" vão para Marketing Digital**, com o nome "Modelos do WhatsApp", ao lado de "Textos e copys". A diferença fica escrita na tela: modelo do WhatsApp é o texto que a Meta precisa aprovar para mandar fora da conversa; texto e copy é rascunho livre. O endereço antigo (`/radar?aba=modelos`) leva para o novo. |
| R5 | **A fila se divide pelo que é.** No Radar, "Fila de mensagens" vira **"Lembretes da equipe"** e mostra só os lembretes. As mensagens da IA vão para Marketing Digital como **"Fila de envios"**, com o nome da campanha de cada uma. As mensagens antigas, colocadas na fila pelo Radar antes desta mudança, aparecem lá como "Enviada pelo Radar". O endereço antigo (`/radar?aba=fila`) leva para os lembretes, com um link para a fila de envios. |
| R6 | **Nada é apagado.** Filtros, modelos, tarefas e campanhas continuam como estão no banco. A mudança é de tela e de caminho, sem migration que apague dados. As permissões ficam como estão: quem tem `radar` vê os lembretes e cria filtros; quem tem `campanhas` envia. Se faltar permissão para algum caminho novo, isso fica registrado no PR da fatia. |

## 4. Fatias sugeridas
1. **R2 e R3** (mescladas): "Criar campanha com esta lista" no Radar; tirar "Colocar na fila da IA". O servidor do Radar passa a criar só lembretes da equipe.
2. **R1** (mesclada): o passo 3 da campanha só escolhe, com o link para criar o filtro no Radar e voltar.
3. **R4** (feita no PR rascunho `feat/modelos-whatsapp-marketing`): Modelos do WhatsApp em Marketing Digital, com o redirecionamento. Editar continua exigindo o acesso ao Radar (a regra do banco não mudou); quem só tem Marketing Digital vê os modelos sem editar.
4. **R5** (feita no PR rascunho `feat/fila-lembretes-envios`): Lembretes da equipe no Radar e Fila de envios em Marketing Digital. O endereço `/radar?aba=fila` continua e agora mostra só os lembretes.

O menu (`src/lib/nav-areas.ts`) e a busca do menu (`src/components/client-nav.tsx`) mudam junto com cada fatia, para nenhum item apontar para um lugar que deixou de existir.

## 5. Riscos
- **Hábito da equipe:** quem usava "Colocar na fila da IA" passa a criar uma campanha, que tem um passo a mais. O botão novo já leva o público pronto.
- **Permissão:** hoje "Colocar na fila da IA" exige `radar`, e a campanha exige a permissão de Marketing Digital. Um perfil só com `radar` deixa de enviar em massa. Isso é intencional (R2), mas o dono confere os perfis antes da fatia 1.

## 6. Máquinas (decisões M1 a M5, aprovadas em 27/10/2026)
O dono pediu a mesma conferência para as **Máquinas**. A leitura do código, em 27/10/2026, comparou o quadro de Máquinas com Campanhas, E-mail Marketing, Configurações › Conversas, Satisfação › Pesquisas e o Radar.

**A regra proposta:** cada menu responde uma pergunta.

| Menu | Pergunta |
|---|---|
| **Radar** | Quem? |
| **Campanhas** | O que mando **uma vez**, agora ou numa data? |
| **Máquinas** | O que a Naya faz **sozinha, sempre**, quando algo acontece ou de tempo em tempo? |
| **Configurações** | Como a Naya conversa? |

### O que se repete
| # | O que se repete | Onde está hoje |
|---|---|---|
| 1 | Mandar uma mensagem **uma vez** para um público | Campanhas, pelo WhatsApp. A máquina de e-mail "para um público", com as opções "assim que eu ligar" e "em uma data", em Máquinas. |
| 2 | Montar um público com condições: um **terceiro** formulário, além dos dois da seção 1 | O formulário da máquina de e-mail (as condições do Radar, mais "cadastrados nos últimos N dias") |
| 3 | O texto da "Confirmação 24h antes" se edita em **dois lugares** | Máquinas › Confirmação 24h antes e Configurações › Conversas › Respostas automáticas |
| 4 | Dois modelos de máquina para o **mesmo motivo**, um por canal | "Feliz aniversário" (por evento, WhatsApp) e "Aniversariantes da semana" (e-mail para um público). Os passos de uma máquina por evento já podem ter e-mail. |
| 5 | Enviar um e-mail para **um** contato | Marketing Digital › E-mail Marketing › Envio individual e a ficha do contato |

Não são repetição:
- **Pesquisa de satisfação:** Satisfação › Pesquisas só leva para a máquina, sem mudar nada nela.
- **Atalho "Templates e remetente":** é um link do quadro de Máquinas para o E-mail Marketing.
- **"Cobrança recusada (EVO)":** a máquina só liga e desliga a entrada na lista, e a lista é trabalhada em Cobranças (G1).
- **"Ativos sem passagem" (H5):** a máquina manda sozinha; a lista do Radar (H1) serve para uma campanha pontual.

### Decisões (aprovadas em 27/10/2026, conforme a recomendação)
| # | Decisão | Aprovado |
|---|---|---|
| M1 | Envio de uma vez, por e-mail | **Vai para Campanhas, que ganha o canal e-mail.** As máquinas de e-mail "assim que eu ligar" e "em uma data" deixam de ser criadas em Máquinas. As que já existem continuam funcionando até terminar e aparecem como estão. A máquina de e-mail **recorrente** ("a cada N dias") continua em Máquinas, porque é automática. |
| M2 | Público da máquina de e-mail recorrente | **Escolhe uma lista, um filtro ou etiquetas do Radar**, como a campanha (R1), em vez de ter um formulário próprio. A condição "cadastrados nos últimos N dias" passa a ser uma condição do Radar, para não se perder. As máquinas que já existem continuam com os filtros que têm. |
| M3 | Texto da "Confirmação 24h antes" | **Edita só em Máquinas.** Configurações › Conversas mostra o texto sem editar, com o link "Editar em Máquinas". O "Pedido de e-mail" (decisão do dono em 28/10/2026) também passou a ser um cartão em Máquinas, com o nome "Cadastro do e-mail do contato", numa camada nova, "Primeiro atendimento" (ajuste do dono em 28/10/2026): liga e desliga, escolhe quando pedir e edita o texto ali. Ele não é uma linha de `automations`: é a configuração do cadastro do cliente, e Conversas e Atendimento só mostram, com link. |
| M4 | Modelos repetidos por canal | **Um modelo por motivo.** "Aniversariantes da semana" sai da lista de modelos de e-mail, e "Feliz aniversário" passa a sugerir um passo de e-mail opcional. As máquinas já criadas a partir do modelo antigo não mudam. O mesmo vale para "Quem sumiu" quando a máquina "Ativos sem passagem" (H5) existir: o e-mail vira um passo dela. |
| M5 | Envio de e-mail para um contato | **Só pela ficha do contato.** O cartão "Envio individual" sai do E-mail Marketing. Assim, o E-mail Marketing fica com o remetente, a logo e os templates de e-mail, ao lado dos Modelos do WhatsApp (R4). |

### O que muda no menu
- **Máquinas:** por evento (de sistema e criadas por você) e recorrentes, incluindo a recorrente de e-mail. A coluna "E-mail Marketing" do quadro passa a se chamar "Recorrentes por e-mail".
- **Marketing Digital › Campanhas:** todo envio de uma vez, pelo WhatsApp ou por e-mail.
- **Marketing Digital › E-mail Marketing:** remetente, logo e templates de e-mail.
- **Configurações › Conversas:** só o que é da conversa: pedido de e-mail, menu com números, respostas rápidas e motivos de encerramento. A confirmação aparece só para leitura.

### Fatias, depois das da seção 4
5. M3 e M5, que são só de tela (mescladas: a mensagem da confirmação passa a ser editada só na página da máquina, com o mesmo editor; o e-mail individual sai só pela ficha do contato).
6. M4 (mesclada), que muda os modelos.
7. M2 (feita no PR rascunho `feat/maquinas-m2`, com a migration 22 e o plano em `docs/PLANO_APLICACAO_M2_CONTACT_CRM_CREATED_AT.md`), com a condição nova no Radar.
8. M1 (feita no PR rascunho `feat/campanhas-email-m1`, com a migration 23 e o plano em `docs/PLANO_APLICACAO_M1_CAMPANHA_EMAIL.md`): o canal e-mail em Campanhas. É a maior, porque a campanha passa a escolher o canal e o template de e-mail e respeita o remetente e o descadastro do e-mail.

## 7. Máquinas que dependem da Agenda (decisão M6, aprovada em 27/10/2026)
O dono perguntou se as máquinas "Confirmação 24h antes" e "Lembrete 1h antes" precisam aparecer para a empresa que **não tem o módulo de Agenda**.

**Hoje, conferido em 27/10/2026:**
- **O banco já bloqueia.** O gatilho `automation_runs_module_guard` (migration `20261214000005`) cancela, com o motivo `modulo_desligado`, toda tarefa que depende da Agenda:
  - as máquinas de sistema de confirmação, lembrete, detecção de falta e follow-up "sem agendamento";
  - as máquinas criadas com gatilho de agendamento (agendamento criado, compareceu, faltou ou cancelou).

  Isso vale quando a empresa está com os módulos em vigor (`module_enforcement = on`).
- **A tela não esconde.** O quadro de Máquinas não consulta o módulo:
  - mostra a confirmação, o lembrete e o follow-up e deixa ligar, mas a máquina ligada não envia nada;
  - os modelos "Cuidado pós-atendimento", "Recuperação de falta" e "Cancelou: oferecer remarcar" e os gatilhos de agendamento também aparecem;
  - Configurações › Conversas mostra o texto da confirmação.

  O Radar já esconde as listas da Agenda (`smartListsFor`), e as Máquinas ficaram para trás.
- **Produção:** as duas empresas estão com a Agenda desligada. Uma delas está com os módulos em vigor; a outra, com `module_enforcement = off`, mostra tudo, como na captura do dono. A academia piloto também não terá Agenda.

**Resposta:** não precisa, e mostrar engana: a pessoa liga a máquina e nada acontece.

| # | Decisão | Aprovado (27/10/2026, conforme a recomendação) |
|---|---|---|
| M6 | Máquinas da Agenda na empresa sem Agenda | Com a Agenda desligada (mesma regra do Radar, `isModuleOff(…, "agenda")`), **somem**: <br>• do quadro, a "Confirmação 24h antes", o "Lembrete 1h antes" e o "Follow-up de contatos sem agendamento" (a detecção de falta já não tem cartão); <br>• da lista de modelos, "Cuidado pós-atendimento", "Recuperação de falta" e "Cancelou: oferecer remarcar"; <br>• do formulário de máquina nova, os gatilhos de agendamento; <br>• de Configurações › Conversas, o bloco da confirmação. <br>A ação de ligar **recusa**, no servidor, uma máquina que depende da Agenda, com a mensagem "Esta máquina precisa do módulo de Agenda". Uma máquina criada por você com gatilho de agendamento continua no quadro com o aviso "precisa da Agenda", sem o botão de ligar, para não sumir sem explicação. Nada é apagado nem desligado no banco: se a Agenda for ligada, tudo volta como estava. A conta "Ligadas: X de N máquinas" passa a contar só as que aparecem. |

**Ponto para depois, sem decisão agora:** sem Agenda, o follow-up "sem agendamento" não faz sentido, porque o objetivo do texto é agendar. Para a academia, o equivalente seria um **follow-up de quem ainda não virou aluno**, que para quando o EVO mostra o contrato ativo. Isso fica como ideia para depois das máquinas do EVO.

**Fatia:** entra antes das outras de Máquinas. É só de tela e de ação, sem migration, e é a que mais confunde hoje.


## 8. O que é da Agenda no Radar e nos formulários de público (decisão M7, pedida pelo dono em 27/10/2026)
O dono pediu as mesmas inativações da M6 para o que aparece no Radar. Conferido no código em 27/10/2026:

**Já escondem com a Agenda desligada:**
- Radar › Visão geral: as listas "Clientes que sumiram", "Faltaram e não remarcaram", "Pedir avaliação e indicação" e "Clientes mais frequentes" somem, e "Interessados para agendar" e "Qualificados sem agendar" mudam de texto (`smartListsFor`). A coluna "Visitas" e os campos "Sem vir há" e "Veio pelo menos" do filtro somem.
- Radar › Funil: a etapa "Agendados" some (`pipelineFor`).
- Ficha do contato: visitas, faltas e próximo horário somem.

**Ainda aparecem (M7: passam a esconder, com a mesma regra `isModuleOff(…, "agenda")`):**
| Onde | O que é da Agenda | Com a Agenda desligada |
|---|---|---|
| Radar › Modelos de mensagem | As finalidades "Confirmação", "Lembrete" e "Pós-atendimento" e as variáveis `{servico}`, `{profissional}`, `{data}`, `{hora}` e `{preco}` | Somem da lista de finalidades e das variáveis. Um modelo que já existe com essas finalidades ou variáveis (por exemplo, "Lembrete do horário") fica na tela com o aviso "precisa da Agenda", sem ser apagado, e não é oferecido para enviar nas listas do Radar. |
| Radar › Filtros salvos | Filtro com "sem vir há", "visitas" ou a etapa "Agendados" | O cartão avisa "usa condições da Agenda, que está desligada". Nada é apagado. Em produção não há filtro salvo hoje. |
| Campanha, passo 3, "Criar um público agora" | A etapa "Agendados" e os campos "Sem vir há" e "Visitas" | Somem, como no filtro do Radar. O formulário inteiro sai com a R1. |
| Máquina de e-mail, público | A etapa "Agendados", "Sem vir há" (mínimo e máximo), "Visitas" e o modelo "Quem sumiu" | Somem. O formulário próprio sai com a M2. |

Como na M6, nada é apagado nem mudado no banco, e tudo volta se a Agenda for ligada. M6 e M7 entram juntas, numa fatia só de tela e de ação, sem migration.
