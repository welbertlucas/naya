// Gera uma NAYA_SECRET nova (32 bytes em base64) para Preview/Development. Só imprime na tela; nada é gravado.
// Uso: node scripts/gerar-naya-secret.mjs   (copie o valor e cadastre com `! npx vercel env add NAYA_SECRET preview`).
// NUNCA reutilize a de produção: segredos cifrados com uma chave não abrem com a outra (de propósito).
import { randomBytes } from "node:crypto";
console.log(randomBytes(32).toString("base64"));
