# Indicador de presença no WhatsApp (digitando / gravando áudio)

Sinal visual enquanto a Naya prepara a resposta a uma mensagem recebida. Não envia mensagem e não gera nem envia áudio. Backlog: `docs/FALTA.md`, item F50.

## O que cada canal oferece
| Canal | Digitando | Gravando áudio |
|---|---|---|
| WhatsApp não oficial (gateway, Evolution/Baileys) | sim, por conversa | sim, por conversa |
| WhatsApp oficial (API da Meta) | sim, sobre a mensagem recebida | **não existe na API e não é simulado** |

- Evolution 2.3.7 (conferida no contêiner local de ensaio; a de produção ainda precisa ser conferida pelo dono): a rota de presença exige `number`, `presence` e `delay`; a chamada dura o `delay` e volta a "pausado". O núcleo renova em passos de 8 s e nunca pede mais de 45 s no total (o último passo é encurtado).
- Meta: marca a mensagem recebida como **lida** e o indicador dura até cerca de 25 s ou até a resposta sair, **sem como cancelar**.

## Como funciona a configuração
- Chave `presence` em `channels.settings` (JSON do canal). **Só `"typing"` liga.** Ausente, `"off"` ou qualquer outro valor = desligado (comportamento de sempre). Nada liga sozinho; não há migração.
- `"typing"` liga os dois estados: o núcleo mostra "gravando" no lugar de "digitando" apenas quando a resposta será voz (o cliente pediu áudio, a empresa liberou voz e a síntese está configurada no servidor) e o canal sabe mostrar isso. `"recording"` não é um valor de configuração.
- Nunca aparece com a conversa em atendimento humano, descadastro, limite por minuto ou mensagem que não é texto/áudio.

## Onde ligar pela Naya
**Configurações → Canais → card "WhatsApp API não oficial" → "Mostrar digitando/gravando antes de responder"** (interruptor Ligado/Desligado, para quem tem a permissão de configurações). O valor mostrado é o do banco; ligar grava `presence: "typing"` e desligar remove só essa chave, preservando `ai_reply` e as demais (a tela só muda depois que o servidor confirma o que gravou). Os cards da API oficial da Meta (WhatsApp) e do Instagram não têm o controle e mostram o motivo. A reconexão do canal oficial regrava o `settings` dele, mas ele não tem esta opção.

## Ligar e desligar por SQL (alternativa), SEM apagar `ai_reply` nem outras chaves
`settings` guarda outras chaves (no gateway, `ai_reply: true` é o que faz a IA responder; no oficial, `waba_id` e `verified_name`). **Nunca grave `settings` inteiro**: `UPDATE ... SET settings = '{"presence":"typing"}'` apagaria `ai_reply` e a IA pararia de responder naquele canal. Mescle a chave. Modelo para o dono rodar no SQL Editor do Supabase (a Naya não executa isto), uma linha por vez, sempre filtrando empresa e canal:

```sql
-- 1) Conferir o que existe hoje (guarde o resultado)
select id, kind, settings from public.channels where id = '<ID_DO_CANAL>' and client_id = '<ID_DA_EMPRESA>';

-- 2) Ligar: mescla a chave e preserva todas as outras
update public.channels
   set settings = coalesce(settings, '{}'::jsonb) || '{"presence":"typing"}'::jsonb
 where id = '<ID_DO_CANAL>' and client_id = '<ID_DA_EMPRESA>';

-- 3) Desligar: remove só a chave
update public.channels
   set settings = coalesce(settings, '{}'::jsonb) - 'presence'
 where id = '<ID_DO_CANAL>' and client_id = '<ID_DA_EMPRESA>';
```
Depois de cada passo, rode o 1) de novo e confira que `ai_reply` (e `waba_id`/`verified_name`, no oficial) continuam lá.

## Reconexão do canal oficial pode apagar a configuração
Reconectar o WhatsApp oficial em Configurações grava `settings` inteiro de novo (`src/app/c/[slug]/configuracoes/actions.ts`, com só `waba_id` e `verified_name`) e **remove `presence`** (e qualquer outra chave extra). Falha para o lado seguro: o indicador volta a ficar desligado. Depois de reconectar, ligue de novo com o passo 2). O gateway não regrava `settings` ao conectar.

## Limites conhecidos
- "Gravando" só é antecipado com voz liberada **e** síntese configurada (`speechConfigured`, a mesma checagem do `synthesize`). O que só se sabe depois de gerar o texto e sintetizar continua podendo resultar em texto depois de "gravando": texto acima de 1000 caracteres, teto mensal da voz e idioma sem voz. Não se antecipa essas regras para não duplicá-las.
- A cada renovação (8 s) o estado volta a "pausado" por instantes (Evolution).
- Falhas ao ativar ou apagar o indicador viram um aviso técnico mínimo no log do servidor (`presença: ...`, com tipo do canal e modo, sem telefone, id de mensagem, texto nem credenciais) e nunca interrompem a resposta.
- O modo teste não muda: o indicador é sinal visual, não mensagem.
