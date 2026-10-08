---
name: novo-adaptador-canal
description: Checklist para criar ou alterar um adaptador de canal (site, WhatsApp, Instagram, Messenger) da Naya sem mexer no núcleo. Use ao implementar webhooks, envio de mensagens ou capacidades de um canal.
---

# Novo adaptador de canal

Objetivo: o canal novo funciona **sem nenhuma mudança no núcleo**. Se o núcleo parecer precisar mudar, pare e proponha um ajuste na interface do adaptador ao dono antes de codar.

Código dos canais: `src/lib/channels`; rotas em `src/app/api/webhooks` e `src/app/api/chat`. Regras da Meta: confira a documentação atual antes de codar. O Telegram foi encerrado (08/10/2026) e não deve ser reimplementado; ele só existe como canal legado, somente leitura (`isLegacyChannel` em `src/lib/channels.ts`).

## Checklist

1. **Interface**: implementar as três partes do adaptador:
   - `receber` (payload do canal → formato único);
   - `enviar` (formato único → API do canal);
   - `capacidades` (botões, áudio, limite de texto, janelas de 24h/7 dias, tipos de mídia).
2. **Roteamento**: achar o canal (`channels`) pelo id de destino (ex.: `phone_number_id`, id do bot na URL, chave pública do widget) e tirar dele o `client_id`. Nunca aceitar `client_id` vindo do payload ou do navegador.
3. **Assinatura/senha**: conferir no **corpo bruto** antes de qualquer parse. O segredo é por canal, guardado cifrado em `secrets`, nunca global nem enviado ao navegador. Inválida → 401, sem processar.
4. **Deduplicação**: gravar em `messages` com o id externo sob restrição única. Repetida → 200 e ignorar.
5. **Resposta rápida**: responder 200 logo depois de gravar; processar em `after()`. Se o processamento falhar, registrar o erro sem texto do cliente nem token e transferir para humano; a fila de reprocessamento é tarefa futura.
6. **Dados que só chegam uma vez**: guardar crus o `referral` de anúncio (WhatsApp) e os metadados de mídia. Baixar a mídia para o Storage privado da empresa (os links da Meta expiram).
7. **Identidade**: criar ou achar o contato via `contact_identities`. Nunca unificar com outro contato sem identidade verificada.
8. **Regras do canal**: janela de 24h (fora dela, só modelo aprovado da Meta), limites de caracteres e de botões. Se o canal não suportar algo, usar uma alternativa (ex.: botões viram lista numerada).
9. **Status de entrega**: atualizar o status em `messages`; falhas registradas sem texto do cliente nem token.
10. **Testes (Vitest)**: conversão de entrada e de saída, assinatura válida e inválida, mensagem duplicada, empresa errada (o canal da empresa A nunca grava na B). Nunca chamar API real do canal.

## Pronto quando
- Os testes acima passam; lint e tipos estão limpos.
- O núcleo não foi alterado (conferir o diff).
- O dono recebeu o passo a passo do que configurar no site do canal (onde clicar, o que copiar).
