# Pedido à Meta: recurso Human Agent (Instagram)

Preparado em 06/12/2026. Serve para pedir à Meta a liberação da resposta de atendente entre 24 horas e 7 dias depois da última mensagem do cliente no Instagram.

## Por que é preciso

Em 28 e 29/10/2026 o atendente respondeu pelo painel três conversas da @wl.iacode que já tinham passado de 24 horas. A Meta recusou as três com o erro 10: *"To use 'Human Agent', your use of this endpoint must be reviewed and approved by Facebook."* Isso vale até para a conta própria. Sem a aprovação, passadas as 24 horas só dá para responder quando o cliente escrever de novo.

## Onde pedir (você faz, no painel da Meta)

1. Entre em Meta for Developers e abra o app **Naya.ia** (ID 1043814582022404).
2. Vá em **App Review → Permissions and Features** (Revisão do app → Permissões e recursos).
3. Procure **Human Agent**, o recurso do Instagram, e clique em **Request advanced access**. Se ele não aparecer sozinho, peça também `instagram_business_manage_messages`. Pela documentação da Meta, o Human Agent entra junto com essa permissão. Não conferi isso no seu painel.
4. Preencha a descrição (texto abaixo), envie o vídeo e mande para revisão.

Talvez a Meta peça antes a verificação da empresa (Business Verification). Se pedir, aparece um aviso no mesmo painel.

## Texto da descrição (copiar em inglês)

> Naya.ia is a customer service platform for gyms and fitness studios. Each business connects its own Instagram professional account with Instagram Login, and incoming Direct messages appear in the Naya.ia inbox, where an AI assistant answers within the standard 24-hour window.
>
> We request the Human Agent feature only so that a human staff member of the business can answer a customer whose question could not be resolved within 24 hours, for example when a manager must confirm class schedules, plan details or a billing question. These replies are typed by a person in the inbox and sent with the human_agent tag, up to 7 days after the customer's last message.
>
> Our server enforces the rules: after 24 hours, the AI assistant and all automations stop sending, and only a message typed by a staff member in the inbox can be sent with the tag. After 7 days nothing can be sent until the customer writes again. The tag is never used for promotions, offers or automated messages.

## Vídeo (screencast)

A Meta pede um vídeo mostrando o uso completo, de preferência com a tela em inglês. A Naya só tem textos em português, então ponha legendas em inglês no vídeo, ou fale em inglês enquanto grava.

**Preparação, um dia antes:** de outra conta do Instagram, mande uma DM para a @wl.iacode. Deixe a IA responder. A gravação tem de acontecer entre 24 horas e 7 dias depois dessa DM.

**Roteiro, cerca de 2 minutos:**
1. Mostrar o login no painel da Naya (app.naya.ia.br).
   *Legenda:* "Staff member logs in to the Naya.ia inbox."
2. Abrir Configurações → Canais e mostrar o Instagram conectado (@wl.iacode).
   *Legenda:* "The business's Instagram account is connected with Instagram Login."
3. Abrir Conversas e a conversa da DM de ontem. Mostrar a mensagem do cliente com a data, e a resposta da IA dentro das 24 horas.
   *Legenda:* "The customer wrote more than 24 hours ago. The AI replied inside the standard window."
4. Mostrar o aviso amarelo de "Passaram 24 horas…" no topo da conversa.
   *Legenda:* "After 24 hours, the AI and automations are blocked. Only a human agent can reply, for up to 7 days."
5. Digitar uma resposta de atendimento (por exemplo: "Confirmei com o gerente: a aula de pilates de sábado é às 9h.") e enviar.
   *Legenda:* "A staff member types a support reply. It is sent with the human_agent tag."
6. Mostrar a resposta chegando no Instagram do cliente. Enquanto a aprovação não sai, a Meta recusa o envio e o painel mostra "não entregue". Vale mostrar isso mesmo assim e legendar.
   *Legenda:* "Without approval, Meta rejects the tagged message, which is why we request this feature."

## Credenciais para os revisores

Se o formulário pedir um acesso de teste, crie na Break Glass um usuário de equipe só para a revisão, com uma senha nova, e escreva o login e a senha **apenas no formulário da Meta**. Não coloque a senha da conta do Instagram. Depois da aprovação, apague esse usuário.

## Depois da aprovação

- Ligar `INSTAGRAM_HUMAN_AGENT_APPROVED = true` em `src/lib/channels/reply-window.ts`. Isso troca o aviso do painel para "Você ainda pode responder como atendente até…". É uma mudança de código: precisa de PR e publicação.
- Testar uma resposta entre 24 horas e 7 dias na @wl.iacode e anotar o resultado no F41 (`docs/FALTA.md`).

## Fontes

- [App Review for Instagram API](https://developers.facebook.com/docs/instagram-platform/app-review)
- [Instagram Messaging: apps for your own business](https://developers.facebook.com/documentation/business-messaging/instagram-messaging/app-review/apps-for-your-own-business)
- Exemplo de outro produto: [Chatwoot, Instagram app review](https://developers.chatwoot.com/self-hosted/instagram-app-review)
