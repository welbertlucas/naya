// Proxy do gateway (F47): inicializador MANUAL. Escuta só em 127.0.0.1. Não abre túnel, não grava arquivo, não vira serviço.
// Uso (no terminal, de propósito):
//   GATEWAY_PROXY_INSTANCES=<nome-da-instancia>[,outra] node scripts/gateway-proxy/serve.mjs
// Opcionais: GATEWAY_PROXY_PORT (padrão 8081), GATEWAY_PROXY_UPSTREAM (padrão http://127.0.0.1:8080),
//            GATEWAY_PROXY_ALLOW_CREATE=1 (libera /instance/create só para as instâncias listadas; ligue só para criar e reinicie sem ela),
//            GATEWAY_PROXY_ALLOW_WEBHOOK_SET=1 + GATEWAY_PROXY_WEBHOOK_ORIGIN=https://app.naya.ia.br (libera /webhook/set só para esse destino).
// Encerrar: Ctrl+C. Nada de segredo é lido aqui: a chave vem em cada pedido e é repassada à Evolution.
import { createGatewayProxy, parseUpstream } from "./proxy.mjs";
import { NAME } from "./rules.mjs";

const fail = (msg) => { console.error(`gateway-proxy: ${msg}`); process.exit(1); };
const env = process.env;
const instances = (env.GATEWAY_PROXY_INSTANCES ?? "").split(",").map((s) => s.trim()).filter(Boolean);
if (instances.length === 0 || !instances.every((n) => NAME.test(n))) fail("defina GATEWAY_PROXY_INSTANCES com os nomes das instâncias liberadas (separados por vírgula).");
const port = Number(env.GATEWAY_PROXY_PORT ?? 8081);
if (!Number.isInteger(port) || port < 1024 || port > 65535) fail("GATEWAY_PROXY_PORT inválida.");
let upstream;
try { upstream = parseUpstream(env.GATEWAY_PROXY_UPSTREAM ?? "http://127.0.0.1:8080"); } catch (e) { fail(e.message); }
if (upstream.port === port) fail("a porta do proxy não pode ser a da Evolution.");
const allowWebhookSet = env.GATEWAY_PROXY_ALLOW_WEBHOOK_SET === "1";
const allowCreate = env.GATEWAY_PROXY_ALLOW_CREATE === "1";

let server;
try {
  server = createGatewayProxy({ upstream, instances, allowCreate, allowWebhookSet, webhookOrigin: env.GATEWAY_PROXY_WEBHOOK_ORIGIN, log: (l) => console.log(l) });
} catch (e) { fail(e.message); }
server.listen(port, "127.0.0.1", () => console.log(`gateway-proxy: escutando em 127.0.0.1:${port} (${instances.length} instância(s); criar instância ${allowCreate ? "liberado" : "bloqueado"}; webhook/set ${allowWebhookSet ? "liberado" : "bloqueado"}). Ctrl+C para encerrar.`));
for (const sig of ["SIGINT", "SIGTERM"]) process.on(sig, () => server.close(() => process.exit(0)));
