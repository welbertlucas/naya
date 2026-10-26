# Desenho do gatilho genérico por webhook (integração com o sistema do cliente)

**Status: rascunho para decisão do dono, 26/10/2026. Nada implementado, nenhuma migration escrita, nada em produção.** Este documento propõe como a Naya pode receber um aviso de qualquer sistema que permita integração (o caso do dono: checkout não concluído e cobrança que falhou), sem precisar de um conector próprio para cada sistema. Parte do plano maior em `NAYA_CONNECT.md` (Naya Connect, hoje "Planejado — sem código"). As decisões D1 a D8 estão na seção 9.

## 1. Em palavras simples: webhook e API
- **Webhook = o sistema do cliente avisa a Naya.** É um endereço da Naya. Quando algo acontece lá (uma cobrança falhou, alguém não terminou o checkout), o sistema do cliente "bate" nesse endereço com os dados do aviso. A Naya só precisa estar ouvindo.
- **API = a Naya pergunta ou age no sistema do cliente.** A Naya chama um endereço do sistema dele para consultar (a cobrança está em aberto?) ou fazer algo (gerar um link de pagamento). Cada sistema tem a sua API, diferente de todas as outras: por isso cada um exige um conector.
- **Para o "gatilho", o certo é começar pelo webhook.** O aviso já pode trazer tudo o que a Naya precisa (quem é, o valor, o vencimento e o **link de pagamento**, que o próprio sistema do cliente gera). Assim a Naya **não precisa chamar a API dele**: nenhum conector por sistema, e quem tem um sistema que "avisa por webhook" (a maioria dos sistemas de gestão e de pagamento) já consegue integrar. A API entra depois, só se for preciso consultar ou agir.

## 2. O que muda para o cliente da Naya
Em Configurações > Integrações, o dono (ou quem tiver a permissão) cria uma **integração**, recebe um **endereço** e uma **chave secreta** (mostrada uma vez), cola no sistema dele e escolhe, para cada tipo de aviso, o **texto da mensagem** que a Naya envia. Ele vê uma lista dos avisos recebidos e o que a Naya fez com cada um, e tem um botão **"Enviar aviso de teste"**.

## 3. Como funciona (fluxo)
1. O sistema do cliente envia `POST` ao endereço da Naya com a chave e o aviso (JSON).
2. A Naya confere a assinatura, o tamanho e o formato, e responde **na hora** (antes de processar), como os webhooks dos canais já fazem.
3. Registra o aviso (com um identificador único, para não tratar o mesmo aviso duas vezes).
4. Acha o **contato** pelo telefone (ou e-mail) que veio no aviso. Se não existe contato, **não envia** (ver D3).
5. Confere as **regras de envio**: aceitou receber mensagens (não pediu SAIR), horário de silêncio, canal conectado, limite por hora.
6. Monta a mensagem com o **texto aprovado** pela empresa para aquele tipo de aviso (os dados do aviso entram como variáveis: nome, valor, vencimento, link) e envia pelo canal.
7. Se o contato responder, a conversa segue com a Naya e as regras de sempre (cobrança e valores passam para uma pessoa; ela não inventa débito nem confirma pagamento sem fonte).

## 4. O aviso (formato proposto, versão 1)
```
POST /api/integracoes/<id-da-integracao>/avisos
Cabeçalhos: X-Naya-Assinatura (assinatura do corpo com a chave), X-Naya-Data (hora do envio)
Corpo:
{
  "id": "identificador-unico-do-aviso",
  "tipo": "cobranca.falhou" | "checkout.abandonado" | "aviso.personalizado",
  "contato": { "telefone": "+5527999999999", "nome": "Carla", "email": "opcional" },
  "dados": { "valor": "129,90", "vencimento": "2026-10-30", "plano": "Mensal", "link": "https://..." }
}
```
Tipos da versão 1: **`cobranca.falhou`** (avisa da pendência e manda o link), **`checkout.abandonado`** (quem preencheu e não concluiu), **`aviso.personalizado`** (texto livre aprovado, para o resto). Novos tipos entram por configuração, não por código.

## 5. Segurança (o que mais importa neste desenho)
- **Quem pode chamar:** só quem tem a chave da integração. A chave é gerada pela Naya, guardada **criptografada** (a tabela `secrets` já aceita `owner_kind = 'integration'`) e **mostrada uma vez**. Dá para girar (trocar) a qualquer momento; a antiga para de valer.
- **Assinatura e repetição:** o corpo vem assinado (HMAC) com a data; a Naya recusa assinatura inválida e aviso com data muito antiga, e **o mesmo `id` nunca é tratado duas vezes**.
- **Isolamento:** cada integração pertence a **uma empresa** e só enxerga contatos e canais dela (a mesma regra de isolamento das demais tabelas, testada).
- **Abuso:** limite de tamanho, limite de avisos por minuto e por hora por integração, e **trava automática** se a chave vazar e disparar em massa. Todo aviso fica registrado (auditoria).
- **Links:** só `https`, e **só de domínios cadastrados** pela empresa para aquela integração (impede usar a Naya para espalhar link de golpe se a chave vazar).
- **Dados mínimos:** guarda só o que a mensagem precisa; o telefone e o nome entram na conversa como qualquer contato. A empresa é a controladora e a Naya a operadora (como na política de privacidade).

## 6. Cobrança: regras que não se negociam
Mandar mensagem de cobrança é sensível (Código de Defesa do Consumidor, art. 42: sem constrangimento, ameaça ou exposição; LGPD; regras do WhatsApp). Por isso:
- **Texto fixo, aprovado pela empresa**, em tom neutro: a Naya **não improvisa** mensagem de cobrança e não menciona terceiros.
- **Só para contato que já tem relação com a empresa** e que não pediu para parar (SAIR vale sempre).
- **Horário e frequência:** respeita silêncio e **máximo de tentativas** por aviso (por exemplo, 1 mensagem por dia por cobrança, até 3).
- **Na resposta**, quem fala em valor, desconto, negociação ou contesta passa para uma pessoa (regra L04 do onboarding).
- **WhatsApp oficial:** fora da janela de 24 horas exige modelo de mensagem aprovado pela Meta, que hoje **não existe** na Naya. No WhatsApp por QR (gateway), não há janela. Como o oficial nunca foi validado com a Meta, a versão 1 **sai pelo canal que estiver conectado e validado**, e avisa a empresa quando não puder enviar.

## 7. O que já existe e se reaproveita
- Padrão de webhook seguro (assinatura no corpo cru, resposta imediata, processamento depois, idempotência): `src/app/api/webhooks/*`.
- `secrets` com `owner_kind = 'integration'`, pronta para a chave.
- Tabela `integrations` (empresa, tipo, configuração, situação): existe e **nenhum código a usa**; serve de base.
- Motor de automações (`automations`, `automation_runs`), `deliverToChannel`, regras de silêncio, SAIR e modo teste.
- `pending_actions` (aprovar ou recusar antes de enviar), de `NAYA_CONNECT.md`: serve para o modo "aprovar antes".
O que **não** existe: o endereço de entrada, a tela de integrações, os modelos de texto por tipo de aviso e o registro dos avisos.

## 8. Entrega em fatias (cada uma: PR em rascunho, testes, plano de aplicação, rollback)
| # | Fatia | Migration | Envia mensagem? |
|---|---|---|---|
| 1 | Receber, validar e **registrar** o aviso (sem enviar nada) + botão de teste | Sim (integrações e avisos) | Não |
| 2 | Textos por tipo de aviso + **modo aprovar antes** (a empresa aprova cada mensagem no começo) | Sim | Sim, com aprovação |
| 3 | Tela de Configurações > Integrações (criar, girar chave, textos, lista de avisos) | Não ou pequena | — |
| 4 | Modo automático (depois de a empresa confiar), limites e trava | Não | Sim |
| 5 | Conector de um sistema específico (o EVO), se ainda for preciso | Sim | — |
A fatia 1 sozinha já permite **provar a integração com o sistema real do cliente** sem risco de mandar mensagem errada.

## 9. Decisões do dono (com recomendação)
| # | Decisão | Recomendação |
|---|---|---|
| D1 | Começar pelo **webhook** (o sistema avisa a Naya) e deixar a **API** (a Naya consulta o sistema) para depois? | **Sim.** |
| D2 | O aviso traz o **link de pagamento** pronto (gerado pelo sistema do cliente)? | **Sim**: a Naya não chama a API dele na versão 1. |
| D3 | Se o telefone do aviso **não é de um contato conhecido**, a Naya envia? | **Não** na versão 1 (evita mandar para quem nunca falou com a empresa); fica registrado para a empresa decidir. |
| D4 | Cobrança: texto **fixo e aprovado**, sem a IA improvisar? | **Sim.** |
| D5 | No começo, **a empresa aprova cada mensagem antes de sair** (modo aprovar antes)? | **Sim**, e passa para automático só quando ela pedir. |
| D6 | Limite de tentativas por cobrança | **1 por dia, no máximo 3**, e para quando há resposta ou pagamento. |
| D7 | Quem configura integrações? | Dono e quem ele autorizar (permissão de configurações). |
| D8 | O conector do EVO continua no plano, **depois** do webhook? | **Sim.** Se o EVO enviar webhooks, talvez nem seja preciso um conector próprio. |

## 10. Riscos e limites
- **Chave vazada:** é o maior risco; por isso assinatura, giro de chave, limites, domínios de link permitidos e trava automática.
- **Cobrança mal escrita ou em hora ruim:** por isso texto aprovado, silêncio, SAIR, limite de tentativas e o modo aprovar antes.
- **Canal:** hoje só o WhatsApp por QR (gateway) enviou em ensaio; o oficial e o Instagram não foram validados. Nada de promessa no site até o primeiro cliente real passar pela fatia 1 e 2.
- **Depende do sistema do cliente:** só funciona se ele conseguir enviar webhook com os dados do aviso. Sistema que só oferece API de consulta exige a fatia 5.
- **Não verificado:** este desenho não foi testado com o EVO nem com outro sistema real. Documentação do EVO/W12 já foi pesquisada em `NAYA_CONNECT.md`.
