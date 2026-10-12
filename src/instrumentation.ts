// F16: deixa o estado do modo de teste nos logs QUANDO O SERVIDOR INICIA (o Next.js chama register() uma vez por instância nova), sem esperar a primeira decisão de envio.
// Só reaproveita testModeFromEnv, que já emite a linha única "modo teste: ligado|desligado (ambiente: production|outro)": só dois estados enumerados, nunca valor de variável,
// destino, id de cliente, telefone ou e-mail. Não muda decisão de envio nem comportamento de canal (testModeFromEnv só lê o ambiente) e nunca derruba a inicialização.
export async function register() {
  if (process.env.NEXT_RUNTIME !== "nodejs") return; // é no Node que as Máquinas, a IA e os webhooks decidem envios
  try {
    const { testModeFromEnv } = await import("@/lib/test-mode");
    testModeFromEnv(); // resultado descartado de propósito: aqui só importa o log de uma linha
  } catch {
    // diagnóstico é melhor esforço: falhar aqui nunca pode impedir o servidor de subir
  }
}
