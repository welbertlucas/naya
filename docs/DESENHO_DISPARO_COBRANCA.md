# Desenho da fatia 2: disparo para inadimplentes, com aprovação do dono

**Status: decisões C1 a C10 aprovadas pelo dono em 26/10/2026, todas conforme a recomendação. Parte 2a em preparo (PR próprio); nada em produção.** Continua o `docs/DESENHO_GATILHO_WEBHOOK.md` (PR #217): a fatia 1 já recebe e registra o aviso `cobranca.falhou` em produção, sem enviar nada. Este documento propõe como esses avisos viram uma **lista de disparo** que o dono revisa e aprova antes de qualquer mensagem sair. As decisões C1 a C10 estão na seção 10.

## 1. Em palavras simples
- O sistema do cliente (o ERP) avisa a Naya: "a cobrança de Carla falhou". A Naya **não calcula quem deve**; só repassa o que o sistema dele disse.
- Os avisos do dia se juntam numa **lista**. O dono abre a lista, vê quem vai receber e a mensagem exata de cada um, tira quem quiser e **aprova**. Só então a Naya envia, devagar e dentro das regras.
- Se a pessoa responder, a conversa segue com a Naya. Qualquer assunto de valor, desconto, negociação ou contestação vai para uma pessoa da equipe.

## 2. O que muda para o cliente da Naya
1. Em Configurações > Integrações > **Mensagens**, o dono escreve **uma vez** o texto da cobrança, com as variáveis `{nome}`, `{valor}`, `{vencimento}`, `{plano}` e `{link}`, e vê a prévia com um contato de exemplo. A Naya sugere um texto neutro, que ele pode mudar.
2. Em Campanhas > **Cobranças**, aparece a lista do dia: quem está nela, a mensagem já preenchida de cada um, e **quem ficou de fora e por quê** (pediu para sair, contato desconhecido, link fora dos domínios cadastrados, já recebeu cobrança recente, conversa aberta com a equipe).
3. Ele tira quem quiser e clica **"Aprovar e enviar"**. Vê o andamento (na fila, enviada, não enviada e o motivo) e pode **parar** o envio a qualquer momento.

## 3. Fluxo
1. **Aviso chega** (fatia 1, já no ar): `cobranca.falhou` é registrado com o contato achado pelo telefone ou e-mail.
2. **Entra na lista em aberto da empresa** se: contato conhecido, não pediu para sair, link válido (https e domínio cadastrado), não é teste. Senão fica registrado com o motivo e não entra.
3. **Agrupamento:** um contato aparece **uma vez** na lista, mesmo com vários avisos (vale o mais recente; a tela mostra "2 avisos").
4. **Cancelamento pelo ERP:** um aviso novo `cobranca.paga` (com o mesmo identificador de cobrança) tira o contato da lista e cancela o envio se ainda não saiu (C4).
5. **Revisão e aprovação:** o dono vê a lista e a mensagem final de cada um; ao aprovar, a lista e o texto **ficam congelados** (o que chegar depois vai para a próxima lista).
6. **Envio:** cada item vira uma tarefa no motor que já existe (`automation_runs`, um tipo novo `cobranca`). O motor já confere, **na hora de enviar**, se o contato pediu para sair, o horário de silêncio, o canal conectado, a janela do WhatsApp oficial, o modo teste e a parada das Máquinas, e tenta de novo em erro temporário.
7. **Conferências extras na hora de enviar** (próprias da cobrança): o horário de funcionamento (hoje o motor só exige isso de lembretes e confirmações; o tipo `cobranca` entra nessa regra), a lista não foi parada, o contato não recebeu cobrança nos últimos N dias (C6), não chegou `cobranca.paga`, o link continua num domínio cadastrado.
8. **Registro:** a mensagem entra na conversa como qualquer envio (`messages`), e o item da lista guarda o resultado e o motivo.
9. **Resposta:** a conversa ganha a etiqueta `cobranca` e a Naya segue a regra L04 do onboarding (não inventa débito, não confirma pagamento sem fonte, passa para uma pessoa quando falam de valor, desconto, negociação ou contestação).

## 4. Canais: o que dá para usar hoje
| Canal | Pode enviar cobrança? | Por quê |
|---|---|---|
| **WhatsApp por QR (gateway)** | **Sim, com limite baixo** | Não tem janela de 24 h nem custo por mensagem. Risco: **banimento do número** por envio em volume. Por isso envio lento, teto diário e só para quem já é contato. |
| **E-mail** | **Sim** | Já existe envio com remetente da empresa, descadastro e teto diário (E-mail Marketing e envio individual). Sem regra da Meta. Bom complemento, ou canal principal para quem não tem WhatsApp. |
| **WhatsApp oficial (Meta)** | **Não na versão 1** | Fora da janela de 24 h a Meta só aceita **modelo de mensagem aprovado** (categoria utilidade, R$ 0,035 por mensagem entregue, F45). A Naya **não tem** suporte a modelos hoje, e o canal oficial nunca foi validado. Vira a fatia 2c. |
| **Instagram** | **Não** | Fora da janela de 24 h só uma pessoa pode responder (tag `human_agent`, até 7 dias). Automação e IA não podem. Cobrança não cabe. |

## 5. Dados (proposta; nenhuma migration escrita)
- **`integration_message_texts`**: o texto aprovado por empresa e tipo de aviso (`cobranca.falhou`, `checkout.abandonado`...). Também registra quem mudou e quando. Leitura e escrita por quem tem a permissão `campanhas` (C7).
- **`dispatch_lists`**: uma lista por empresa e tipo. Situações: `aberta` → `aprovada` → `enviando` → `concluida`, ou `parada`. Guarda a **cópia do texto** no momento da aprovação, o canal, quem aprovou e quando, e as contagens. Como em `pending_actions`, um **gatilho no banco** só aceita as transições previstas e grava quem aprovou a partir da sessão (`auth.uid()`), nunca do formulário.
- **`dispatch_items`**: um contato por lista. Guarda o aviso de origem, as variáveis já preenchidas, a situação (`incluido`, `removido_pelo_dono`, `fora`, `na_fila`, `enviado`, `nao_enviado`, `cancelado`), o motivo e as ligações com a tarefa (`automation_run_id`) e a mensagem.
- **`integration_events`**: continua só de registro. Muda apenas o `check` do tipo, para aceitar `cobranca.paga`, e cada aviso passa a apontar para o item que gerou.
- **Isolamento:** todas com RLS, `client_id` e `add_tenant_keys()` (só liga aviso, contato, lista e tarefa da **mesma empresa**). Quem cria a lista e as tarefas é **só o servidor**. Pela API, o dono pode **apenas** remover itens enquanto a lista está aberta, aprovar e parar.

## 6. Mensagem: regras que não se negociam
Mandar cobrança é sensível. O CDC, art. 42, proíbe expor ao ridículo, constranger ou ameaçar. Também valem a LGPD e as regras do WhatsApp. Por isso:
- **Texto fixo, escrito ou aprovado pela empresa.** A IA **não escreve nem muda** a mensagem de cobrança. Variável vazia **não envia** (a regra `hasUnfilledVariable` já existe).
- **Tom neutro, sem ameaça** (nada de "nome sujo", "protesto", "último aviso"). Nada sobre terceiros. Sempre com o caminho para falar com a equipe. A sugestão inicial da Naya, para o dono ajustar:
  > Oi, {nome}! Aqui é da {empresa}. Não conseguimos processar o pagamento de {valor} do plano {plano}, com vencimento em {vencimento}. Se quiser, você pode pagar por este link: {link}. Se já pagou ou tiver alguma dúvida, é só responder aqui que a nossa equipe te ajuda.
- **Só para quem já é contato** da empresa e não pediu para sair. SAIR vale sempre e na hora.
- **Horário:** só dentro do horário de funcionamento e fora do silêncio (o motor já sabe adiar para o próximo horário permitido). Recomendação: segunda a sábado, em horário comercial, sem domingo e feriado (C5).
- **Frequência:** cada aprovação envia **uma** mensagem por contato, e o mesmo contato não recebe outra cobrança antes de N dias (C6). Não há nova tentativa automática: uma nova cobrança precisa de nova lista aprovada.
- **Valor e link vêm do ERP**, nunca da IA. A Naya não diz que a pessoa "deve" além do que o aviso traz e não confirma pagamento.

## 7. Limites e segurança do envio
- **Velocidade (gateway):** uma mensagem a cada 20 a 40 segundos, com intervalo variado, e **teto diário por número** (C8). Lista maior que o teto continua no dia seguinte, dentro do horário.
- **Trava automática:** se, numa lista, a proporção de "pedir para sair" ou de bloqueio passar de um limite (por exemplo 5% depois de 20 envios), o envio **para sozinho** e o dono é avisado. Protege o número e a reputação da empresa.
- **Parar:** o botão marca a lista como `parada`. As tarefas que ainda não saíram são canceladas na conferência de envio (como `triggerStillHolds` faz nas Máquinas).
- **Chave da integração vazada:** a fatia 1 já limita avisos por minuto e só aceita link de domínio cadastrado. Na fatia 2, **nada sai sem a aprovação humana**, então um aviso falso no máximo aparece na lista, onde o dono vê.
- **Auditoria:** quem aprovou, quando, com qual texto, para quem saiu, o que foi pulado e por quê.

## 8. O que já existe e se reaproveita
- O registro dos avisos, a assinatura, o limite por minuto, a regra de domínios de link e a busca do contato (fatia 1: `integration-receive.ts`, `integration-events.ts`).
- O motor `automation_runs` (reivindicação atômica, opt-out, silêncio, horário de funcionamento, janela do WhatsApp, modo teste, parada das Máquinas, nova tentativa em erro temporário, teto diário) e `deliverToChannel`.
- Variáveis e prévia de texto (`templates.ts`: `renderTemplate`, `contactVars`).
- A máquina de estados com aprovação humana gravada pelo banco (`pending_actions`).
- O e-mail com descadastro e teto (`email-individual.ts`, `email-unsubscribe.ts`, `email-quota.ts`).
- **Atenção:** o criador de campanhas grava a campanha como "na fila", mas **não achei nenhum código que processe essa fila**. A cobrança não deve depender dela, e isso vale como achado à parte.

## 9. Entrega em partes (cada uma: PR em rascunho, testes, plano de aplicação, rollback)
| # | Parte | Migration | Envia mensagem? |
|---|---|---|---|
| 2a | Texto da cobrança por empresa + **lista** montada a partir dos avisos (com quem ficou de fora e por quê) + `cobranca.paga` + tela de revisão. **Sem botão de envio.** | Sim | **Não** |
| 2b | Aprovar e enviar pelo **WhatsApp por QR e/ou e-mail**, com velocidade, teto, parada, trava automática e etiqueta na conversa | Pequena (tipo novo de tarefa) | **Sim, só depois da aprovação** |
| 2c | Modelos de mensagem da Meta (WhatsApp oficial, categoria utilidade), quando o canal oficial for validado | Sim | Sim |
A parte 2a sozinha já mostra ao dono, com dados reais do ERP, **quem receberia e o quê**, sem risco de mandar nada errado. A primeira lista real deve ser enviada para **um só contato de teste** (o dono) antes de qualquer cliente.

## 10. Decisões do dono (aprovadas em 26/10/2026, todas conforme a recomendação)
| # | Decisão | Decidido |
|---|---|---|
| C1 | Canal da versão 1 | **WhatsApp por QR**, com **e-mail** para quem não tem WhatsApp. Oficial e Instagram ficam de fora (seção 4). |
| C2 | O dono aprova **cada lista** antes de sair? | **Sim, sempre** na versão 1. Envio automático, só numa fatia futura e a pedido dele. |
| C3 | O texto pode ser mudado pela IA conforme a conversa? | **Não.** Texto fixo da empresa. A IA só conversa **depois** que a pessoa responde, com a regra L04. |
| C4 | Aceitar o aviso `cobranca.paga` para tirar o contato da lista e cancelar o envio? | **Sim.** Sem ele, quem já pagou pode receber a cobrança. Se o ERP não mandar, o dono confere a lista à mão. |
| C5 | Dias e horários de envio | Segunda a sábado, dentro do horário de funcionamento e fora do silêncio. Sem domingo e feriado. |
| C6 | Intervalo mínimo entre duas cobranças ao mesmo contato | **7 dias**, e nenhuma nova tentativa automática. |
| C7 | Quem pode editar o texto e aprovar a lista | **Só o dono** na versão 1. Depois, quem tiver a permissão `campanhas`, se ele quiser. |
| C8 | Teto diário por número no WhatsApp por QR | **100 por dia**, uma mensagem a cada 20 a 40 s. Não há número oficial para o gateway; é um valor prudente, para ajustar com a experiência. |
| C9 | Trava automática por "pedir para sair" | **Sim**: para a lista acima de 5% depois de 20 envios, e avisa o dono. |
| C10 | Quem tem conversa aberta com a equipe entra na lista? | **Não.** Fica de fora com o motivo "em atendimento", para a equipe tratar na própria conversa. |

## 11. Riscos e limites
- **Banimento do número no gateway:** é o maior risco operacional. Por isso velocidade baixa, teto, só contatos existentes, trava automática e o e-mail como alternativa. A saída definitiva é o WhatsApp oficial com modelo aprovado (2c).
- **Cobrança indevida** (quem já pagou ou dado errado do ERP): por isso a aprovação humana, o `cobranca.paga`, o intervalo de 7 dias e o texto convidando a responder "se já pagou".
- **Jurídico:** a empresa é a controladora e responde pelo conteúdo e pela base legal da cobrança; a Naya é operadora. O texto sugerido evita o que o CDC proíbe, mas **não substitui revisão de advogado** (a política de privacidade jurídica também está pendente, F46).
- **Depende do ERP:** só funciona se ele mandar `cobranca.falhou` com telefone ou e-mail, valor e link. O EVO/W12 **não foi testado**.
- **Não verificado:** nada deste desenho foi construído ou testado. Os números de velocidade e teto do gateway são prudência, não regra publicada.
