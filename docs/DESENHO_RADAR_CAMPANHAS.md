# Desenho: Radar e Campanhas sem repetição

**Status (27/10/2026):** só documento, sem código. As decisões R1 a R6 foram aprovadas pelo dono em 27/10/2026, conforme a recomendação. O código vem em fatias, cada uma com PR em rascunho e testes.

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
1. **R2 e R3:** "Criar campanha com esta lista" no Radar; tirar "Colocar na fila da IA".
2. **R1:** o passo 3 da campanha só escolhe, com o link para criar o filtro no Radar e voltar.
3. **R4:** Modelos do WhatsApp em Marketing Digital, com o redirecionamento.
4. **R5:** Lembretes da equipe no Radar e Fila de envios em Marketing Digital, com o redirecionamento.

O menu (`src/lib/nav-areas.ts`) e a busca do menu (`src/components/client-nav.tsx`) mudam junto com cada fatia, para nenhum item apontar para um lugar que deixou de existir.

## 5. Riscos
- **Hábito da equipe:** quem usava "Colocar na fila da IA" passa a criar uma campanha, que tem um passo a mais. O botão novo já leva o público pronto.
- **Permissão:** hoje "Colocar na fila da IA" exige `radar`, e a campanha exige a permissão de Marketing Digital. Um perfil só com `radar` deixa de enviar em massa. Isso é intencional (R2), mas o dono confere os perfis antes da fatia 1.
