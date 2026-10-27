# Pendências: integrações e disparos (anotado em 26/10/2026)

**Estado:** fatia 1 do gatilho por webhook no ar em produção (PR #219 mesclado; migration `integracoes_avisos` aplicada). Só recebe e registra avisos; nada é enviado a ninguém. Fumaça com login: com o dono. Design em `docs/DESENHO_GATILHO_WEBHOOK.md` (PR #217, rascunho, ainda não mesclado).

## 1. Cadastro de contatos por integração (novo tipo de aviso "contato atualizado")
- Hoje o aviso só procura contato existente pelo telefone; não cria nem atualiza cadastro.
- Decisões do dono: (a) campos aceitos (sugestão: nome, telefone, e-mail, nascimento; endereço só com uso real); (b) quem prevalece (sugestão: só preenche o vazio, não sobrescreve); (c) descadastrado nunca é reativado por sincronização.
- Próximo passo: escrever o desenho no formato do documento do webhook.

## 2. Fatia 2: disparo para inadimplentes (e outros avisos)
- Aviso "cobrança falhou" vira lista de disparo; o dono revisa a lista e a mensagem, aprova, e só então a Naya envia.
- A lista de devedores vem do sistema do cliente; a Naya não calcula quem deve.
- Quem pediu para sair fica fora. Mensagem respeitosa, sem ameaça, com caminho para a equipe.
- Pesa no desenho: WhatsApp em massa (janela de 24h, modelos aprovados pela Meta, limites de volume), limite por minuto, registro do que foi enviado.
- Desenho escrito em `docs/DESENHO_DISPARO_COBRANCA.md` (26/10/2026, rascunho): partes 2a (lista e revisão, sem envio), 2b (aprovar e enviar por WhatsApp por QR e e-mail) e 2c (modelos da Meta). Decisões C1 a C10 aprovadas pelo dono em 26/10/2026 (todas como recomendado); parte 2a em preparo.

## 3. Quais dados do ERP integrar (ordem de retorno)
Princípio: integrar pelo que a Naya consegue usar, não "tudo". Cada dado a mais é risco de privacidade (LGPD) e manutenção.
1. Inadimplência. 2. Cadastro básico (nome, telefone, nascimento). 3. Planos e vencimentos (renovação). 4. Frequência e abandono (reativação). 5. Checkout abandonado (tipo já existe).
- Cada item entra como tipo de aviso novo no mesmo canal.
- Conector EVO/W12 segue sem código.

## 4. Multa de contrato
- Regra: o ERP calcula, a Naya informa. A Naya não calcula multa.
- Etapa 1 (junto da fatia de planos e multas, ainda não construída): empresa cadastra a regra em texto; a Naya explica a regra sem dar valor e chama a equipe no cancelamento. Estruturado vence texto livre (T5).
- Etapa 2 (futura): ERP manda o valor já calculado por contrato; a Naya repassa com "valor sujeito a confirmação da equipe".
- Sempre: a Naya nunca promete isenção, desconto ou negociação; sem valor do ERP só explica a regra; cancelamento vai para a equipe, sem retenção; registrar o que foi dito e de onde veio o número.

## 5. Outras pendências em aberto
- Planos e multas (fatia 4 do Pacote B).
- PR #217 (desenho do webhook) para mesclar.
- Instagram (F41): validado com a Meta em 26/10/2026 na conta própria (detalhes em `docs/instagram-direct.md`). Falta: resposta humana de 24 h a 7 dias (tag `human_agent`), App Review para contas de clientes. Política de privacidade jurídica (F46) depende de dados do dono e de advogado.
- Acesso ao time na Vercel (`authorize_team_access`) para ler logs; V10 de logs da migration não foi verificado.
- Cadastrar a academia piloto (B1), aviso de privacidade no onboarding (O5), rotina de observação.
