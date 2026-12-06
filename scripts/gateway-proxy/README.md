# Proxy do gateway (F47): demonstração real com túnel temporário

Módulo isolado, **só para o computador do dono**. Não faz parte do app (nada em `src/` o importa) e pode ser apagado sem mexer em banco ou produção.

## Para que serve
A Vercel precisa chamar a Evolution (Docker no Mac, `127.0.0.1:8080`). Um túnel temporário (`cloudflared tunnel --url`) expõe uma porta INTEIRA, sem filtro. Este proxy fica entre o túnel e a Evolution e deixa passar só o que a Naya usa.

## O que passa (e só para as instâncias listadas)
| Rota | Para que a Naya usa |
|---|---|
| `GET /instance/connectionState/<instância>` | estado da conexão (conferência a cada 5 min e antes de agir) |
| `GET /instance/fetchInstances?instanceName=<instância>` | número da sessão conectada |
| `GET /instance/connect/<instância>` | QR Code de reconexão; com `?number=<10 a 15 dígitos>`, o código de pareamento (conectar com número de telefone). Nenhum outro parâmetro passa |
| `DELETE /instance/logout/<instância>` | desconectar |
| `POST /message/sendText/<instância>` | enviar texto |
| `POST /message/sendWhatsAppAudio/<instância>` | enviar áudio |
| `POST /chat/sendPresence/<instância>` | "digitando"/"gravando" |
| `POST /chat/fetchProfilePictureUrl/<instância>` | foto do contato |
| `POST /chat/getBase64FromMediaMessage/<instância>` | baixar áudio recebido |
| `POST /instance/create` | **desligada por padrão** (só com `GATEWAY_PROXY_ALLOW_CREATE=1`; cria apenas uma instância da lista, no formato exato da Naya). Ligue só para conectar um número novo e reinicie o proxy sem ela |
| `POST /webhook/set/<instância>` | **desligada por padrão** (só com `GATEWAY_PROXY_ALLOW_WEBHOOK_SET=1`; aceita apenas o endereço da Naya) |

Tudo o mais responde 404: raiz, `/manager`, `/instance/create` (sem a liberação), listar instâncias, apagar, reiniciar, configurações, grupos, enviar mídia etc.

## Garantias
- Escuta só em `127.0.0.1`; o destino é fixo e só pode ser loopback. O cliente não escolhe host, porta nem caminho.
- O caminho e o corpo enviados à Evolution são REFEITOS a partir de campos validados (nada de campos extras).
- A autenticação continua sendo a da Evolution (cabeçalho `apikey`, repassado sozinho). O proxy não guarda nem registra chave, instância, número, texto ou endereço de quem chamou. O log mostra só `rota`, `status` e `ms`, no terminal.
- Sem repetição automática: um envio nunca é reenviado. Prazos por rota, limites de tamanho (pedido e resposta), no máximo 16 pedidos simultâneos, bloqueio temporário (429) após 10 tentativas com chave recusada em 1 minuto por origem.
- Download de áudio (`getBase64FromMediaMessage`): aceita o `audioMessage` do webhook como a Evolution o entrega (`mediaKey`/`fileSha256` como objeto de bytes), em árvore limitada (profundidade 3, 2000 nós) e refeita; o `url` precisa ser https de `whatsapp.net`/`whatsapp.com`/`fbcdn.net` (a Evolution baixa o que vier ali) e o `directPath` só caminho.
- Pedido abandonado por quem chamou aparece no log como `status=499`.
- Erro da Evolution: só o código volta (o corpo dela não). Redirecionamentos e respostas que não são JSON não são repassados.

## Uso (manual, no terminal; nada inicia sozinho)
```
GATEWAY_PROXY_INSTANCES=<nome-da-instância> node scripts/gateway-proxy/serve.mjs
```
Opcionais: `GATEWAY_PROXY_PORT` (padrão 8081), `GATEWAY_PROXY_UPSTREAM` (padrão `http://127.0.0.1:8080`).
Encerrar: Ctrl+C. O túnel (`cloudflared tunnel --url http://127.0.0.1:8081`) é uma etapa SEPARADA, com autorização própria; este módulo nunca o inicia.

## Limites conhecidos
- Quem tiver o token da instância continua podendo usar as rotas acima (enviar texto, por exemplo). A proteção é o token (48 hex) e o endereço aleatório; o proxy tira o resto da superfície.
- Endereço do túnel temporário muda a cada partida e some quando o processo para.
- O aviso Evolution → Naya (webhook) NÃO passa por aqui: a Evolution chama `app.naya.ia.br` diretamente.
