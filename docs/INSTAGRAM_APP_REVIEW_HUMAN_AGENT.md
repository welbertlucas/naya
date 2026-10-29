# App Review do Instagram: recurso Human Agent (texto e roteiro do vídeo)

Rascunho para o dono revisar antes de enviar. Itens entre [colchetes] precisam ser preenchidos por quem envia.

## Onde pedir
1. https://developers.facebook.com/apps/ → app da Naya.
2. **App Review → Permissions and Features**.
3. Procure **Human Agent** (e as permissões do Instagram Login que o app já usa para mensagens). Clique em **Request advanced access** e preencha o formulário abaixo.
4. Os nomes dos menus podem mudar um pouco no painel da Meta; se algo não bater, procure por "Human Agent".

Antes de enviar, confira no painel: política de privacidade publicada (URL), ícone e categoria do app, e a verificação da empresa (Business Verification), que a Meta costuma exigir para Acesso Avançado.

## Texto do pedido (inglês, colar no formulário)

**How does your app use Human Agent?**

Naya is a customer-service platform for small businesses (gyms, clinics, studios). Each business connects its own Instagram professional account through Instagram Login. Naya's AI assistant answers customers' direct messages within the standard 24-hour window. When a conversation needs a person (a question the assistant cannot answer, a complaint, a price negotiation, a billing matter), it is handed to a human attendant of that business, who answers from the Naya inbox ("Conversas").

We use the Human Agent tag only for messages that a real person at the business types and sends manually in the inbox, as a reply to a message the customer sent less than 7 days earlier. This covers cases where the business team needs more than 24 hours to reply (for example, the customer wrote on a Friday evening and the team answers on Monday).

**What we do NOT do with the tag:**
- The AI assistant, automations, campaigns and reminders never use it. After 24 hours, only a human attendant can reply, and the inbox blocks every automated send.
- We never send promotional or bulk messages with it.
- We never message a customer who has not written first, and we never use it after 7 days.
- Customers can opt out by writing "sair" (stop); opted-out contacts receive no automated messages.

**Why the standard 24-hour window is not enough:** small business teams do not work on weekends and holidays. Without Human Agent, a customer who asks about prices on Friday night would never receive the human answer that the business prepared on Monday.

**Data handling:** messages are stored per business with row-level isolation; each business only sees its own conversations. Privacy policy: [URL da política de privacidade].

## Roteiro do vídeo (screencast, 2 a 3 minutos, sem áudio ou com legenda em inglês)

Prepare antes: uma conta de teste do Instagram (cliente) e a conta profissional conectada à Naya (empresa). Uma conversa em que a última mensagem do cliente tenha **mais de 24 h** (se não houver, o painel precisa mostrar o aviso de janela).

1. **Tela do app Meta**: mostrar o app e o produto Instagram Login com as permissões usadas. (5 s)
2. **Naya → Configurações → Canais**: mostrar o Instagram conectado à conta profissional da empresa. (10 s)
3. **Cliente escreve** pelo Instagram (conta de teste): "Oi, quanto custa a mensalidade?". Mostrar a mensagem chegando em **Conversas**. (15 s)
4. **Dentro de 24 h**: a Naya (IA) responde sozinha. Mostrar a resposta no Instagram do cliente. (15 s)
5. **Conversa com mais de 24 h**: abrir uma conversa em que a última mensagem do cliente tem mais de 24 h. Mostrar que o campo de resposta avisa que só um atendente pode responder agora, e que a IA não responde. (20 s)
6. **Atendente digita e envia** uma resposta manual. Mostrar a mensagem entregue no Instagram do cliente (aqui o envio usa a tag Human Agent). (20 s)
7. **Limite de 7 dias**: abrir uma conversa com mais de 7 dias e mostrar que o envio é bloqueado com a explicação. (15 s)
8. **Opt-out**: o cliente escreve "sair" e a Naya confirma que não enviará mais mensagens automáticas. (15 s)
9. Fechar com a tela da política de privacidade. (5 s)

Legendas curtas em inglês em cada passo ("Customer writes", "AI answers within 24h", "After 24h only a human can reply", "Human Agent reply", "Blocked after 7 days").

## A cada cliente novo preciso repetir?
Não. O App Review é **do app da Naya**, não de cada cliente. Com o Acesso Avançado aprovado (e a verificação da empresa feita), cada cliente só conecta a própria conta profissional do Instagram em Canais (autorização por login). Se um dia o app mudar o que pede (novas permissões ou novos recursos), aí sim é preciso enviar nova revisão.

Observação: até a aprovação, só contas com função no app (administradores, desenvolvedores, testadores) funcionam em produção; clientes externos dependem do Acesso Avançado.
